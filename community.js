"use strict";

const SCORE_KEY = "dusk-run-runs-v2";
const LEGACY_SCORE_KEY = "dusk-run-leaderboard";
const SCORE_PAGE_SIZE = 15;
let savedInMemory = [];
let scorePage = 0;
let activeSync = null;
let deviceHistory = false;
let scoreRequest = 0;

function readRows(key) {
  try {
    const raw = localStorage.getItem(key);
    const data = raw === null ? null : JSON.parse(raw);
    return Array.isArray(data) ? data.filter(row => row && typeof row.name === "string"
      && Number.isSafeInteger(row.distance) && Number.isSafeInteger(row.coins)) : null;
  } catch {
    return null;
  }
}

function runId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, match => {
    const digit = Math.floor(Math.random() * 16);
    return (match === "x" ? digit : (digit & 3) | 8).toString(16);
  });
}

function randomTrailName() {
  const first = ["Wheezy", "Grumpy", "Soggy", "Nimble", "Sleepy", "Wobbly"];
  const last = ["Marmot", "Turnip", "Goat", "Chipmunk", "Pinecone", "Pika"];
  const pick = items => items[Math.floor(Math.random() * items.length)];
  return `${pick(first)} ${pick(last)} ${10 + Math.floor(Math.random() * 90)}`;
}

function cleanTrailName(name) {
  return name.replace(/[\p{C}<>]/gu, "").trim().slice(0, 20).replace(/[\uD800-\uDBFF]$/u, "");
}

function persistScores(rows) {
  savedInMemory = rows;
  try { localStorage.setItem(SCORE_KEY, JSON.stringify(rows)); } catch { /* Keep this session's runs in memory. */ }
}

function localScores() {
  const rows = readRows(SCORE_KEY);
  if (rows) {
    const all = new Map(savedInMemory.map(row => [row.id, row]));
    for (const row of rows) {
      if (!all.get(row.id)?.synced || row.synced) all.set(row.id, row);
    }
    return [...all.values()];
  }
  if (savedInMemory.length) return [...savedInMemory];
  const legacy = readRows(LEGACY_SCORE_KEY);
  if (!legacy?.length) return [];
  const migrated = legacy.map(row => ({
    id: runId(), name: row.name.toLowerCase() === "guest" ? randomTrailName() : cleanTrailName(row.name) || randomTrailName(),
    distance: row.distance, coins: row.coins, ended: Date.now(), synced: false
  }));
  persistScores(migrated);
  return migrated;
}

function rankScores(rows) {
  return rows.sort((a, b) => b.distance - a.distance || b.coins - a.coins || a.ended - b.ended || a.id.localeCompare(b.id));
}

async function startRankedRun() {
  if (!DUSK_CONFIG.leaderboardApi || location.protocol !== "https:") return null;
  try {
    const url = new URL(DUSK_CONFIG.leaderboardApi);
    url.pathname = url.pathname.replace(/\/$/, "") + "/start";
    const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const { ticket } = await response.json();
    return typeof ticket === "string" ? ticket : null;
  } catch {
    return null;
  }
}

function recordRun(name, distance, coins, ticket = null, pendingTicket = null) {
  const score = { id: runId(), name: cleanTrailName(name) || randomTrailName(), distance, coins, ticket, ended: Date.now(), synced: false };
  persistScores([...localScores(), score]);
  if (pendingTicket && !ticket) {
    pendingTicket.then(assigned => {
      if (!assigned) return;
      persistScores(localScores().map(row => row.id === score.id ? { ...row, ticket: assigned } : row));
      syncScores().catch(() => {});
    });
    return;
  }
  if (DUSK_CONFIG.leaderboardApi) syncScores().catch(() => {});
}

function syncScores() {
  if (!activeSync) {
    activeSync = (async () => {
      for (;;) {
        const pending = localScores().filter(row => row.ticket && !row.synced && !row.rejected).slice(0, 20);
        if (!pending.length) return;
        const response = await fetch(DUSK_CONFIG.leaderboardApi, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runs: pending }), signal: AbortSignal.timeout(6000)
        });
        if (!response.ok) throw new Error("Could not sync leaderboard");
        const { accepted } = await response.json();
        if (!Array.isArray(accepted)) throw new Error("Unexpected leaderboard response");
        const confirmed = new Set(accepted);
        const delivered = new Set(pending.map(row => row.id));
        persistScores(localScores().map(row => delivered.has(row.id)
          ? { ...row, synced: confirmed.has(row.id), rejected: !confirmed.has(row.id) } : row));
      }
    })().finally(() => { activeSync = null; });
  }
  return activeSync;
}

function gameShareUrl() {
  if (location.protocol === "https:" && !["localhost", "127.0.0.1"].includes(location.hostname)) {
    const path = new URL(location.pathname, location.origin);
    path.pathname = path.pathname.replace(/\/index\.html$/, "/");
    return path.href;
  }
  return DUSK_CONFIG.publicUrl;
}

function drawShareCode(target, url) {
  const code = qrcode(0, "M");
  code.addData(url, "Byte");
  code.make();
  const count = code.getModuleCount();
  const cell = 6;
  const margin = 4 * cell;
  target.width = target.height = (count + 8) * cell;
  const ctx = target.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, target.width, target.height);
  ctx.fillStyle = "#10202a";
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (code.isDark(row, column)) ctx.fillRect(margin + column * cell, margin + row * cell, cell, cell);
    }
  }
}

function renderScores(rows, offset, total) {
  const list = document.getElementById("leaderboard-list");
  list.start = offset + 1;
  list.replaceChildren(...rows.map(score => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const value = document.createElement("strong");
    name.textContent = score.name;
    value.textContent = `${score.distance} m · ${score.coins} coins`;
    row.append(name, value);
    return row;
  }));
  document.getElementById("leaderboard-empty").hidden = rows.length > 0;
  document.getElementById("scores-previous").disabled = offset === 0;
  document.getElementById("scores-next").disabled = offset + SCORE_PAGE_SIZE >= total;
  document.getElementById("scores-page").textContent = rows.length ? `${offset + 1}–${offset + rows.length} of ${total}` : "";
}

async function showScores() {
  const scope = document.getElementById("leaderboard-scope");
  const status = document.getElementById("leaderboard-status");
  const request = ++scoreRequest;
  const page = scorePage;
  const offset = page * SCORE_PAGE_SIZE;
  status.textContent = "";
  scope.textContent = "All finished runs on this browser.";
  const rows = rankScores(localScores());
  renderScores(rows.slice(offset, offset + SCORE_PAGE_SIZE), offset, rows.length);
  if (!DUSK_CONFIG.leaderboardApi || deviceHistory) return;
  try {
    let queued = false;
    try { await syncScores(); } catch { queued = true; }
    const url = new URL(DUSK_CONFIG.leaderboardApi);
    url.searchParams.set("offset", offset);
    const result = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!result.ok) throw new Error("Leaderboard request failed");
    const { runs, total } = await result.json();
    if (scoreRequest !== request || !Array.isArray(runs) || !Number.isInteger(total)) return;
    renderScores(runs, offset, total);
    scope.textContent = "All finished runs from the Dusk Run community.";
    if (queued) status.textContent = "Some runs from this browser are waiting to sync.";
    else if (rows.some(row => !row.ticket || row.rejected)) {
      status.textContent = "Runs started offline or before the shared board opened are saved on this browser.";
    }
  } catch {
    if (scoreRequest === request) status.textContent = "Community scores are unavailable. Showing this browser’s scores.";
  }
}

function initCommunity(onOpen) {
  const share = document.getElementById("share-dialog");
  const board = document.getElementById("leaderboard-dialog");
  const url = gameShareUrl();
  const link = document.getElementById("share-link");
  const qr = document.getElementById("share-qr");
  const shareStatus = document.getElementById("share-status");
  link.href = url;
  link.textContent = url;
  drawShareCode(qr, url);
  document.getElementById("open-share").onclick = () => { onOpen(); shareStatus.textContent = ""; share.showModal(); };
  const scopeToggle = document.getElementById("score-scope-toggle");
  scopeToggle.hidden = !DUSK_CONFIG.leaderboardApi;
  scopeToggle.onclick = () => {
    deviceHistory = !deviceHistory;
    scopeToggle.textContent = deviceHistory ? "Community board" : "My device";
    scorePage = 0;
    showScores();
  };
  document.getElementById("open-leaderboard").onclick = () => {
    onOpen();
    deviceHistory = false;
    scopeToggle.textContent = "My device";
    scorePage = 0;
    board.showModal();
    showScores();
  };
  document.getElementById("scores-previous").onclick = () => { if (scorePage > 0) scorePage -= 1; showScores(); };
  document.getElementById("scores-next").onclick = () => { scorePage += 1; showScores(); };
  document.getElementById("copy-link").onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      shareStatus.textContent = "Link copied.";
    } catch {
      shareStatus.textContent = "You can copy the link above.";
    }
  };
  document.getElementById("save-qr").onclick = () => {
    const download = document.createElement("a");
    download.href = qr.toDataURL("image/png");
    download.download = "dusk-run-qr.png";
    download.click();
  };
  if (DUSK_CONFIG.leaderboardApi) document.getElementById("leaderboard-notice").hidden = false;
}
