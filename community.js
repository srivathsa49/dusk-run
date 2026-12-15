"use strict";

const SCORE_KEY = "dusk-run-leaderboard";
let currentScore = null;

function localScores() {
  try {
    const data = JSON.parse(localStorage.getItem(SCORE_KEY) || "[]");
    return Array.isArray(data) ? data.filter(row => row && typeof row.name === "string"
      && Number.isSafeInteger(row.distance) && Number.isSafeInteger(row.coins)) : [];
  } catch {
    return [];
  }
}

function rankScores(rows) {
  return rows.sort((a, b) => b.distance - a.distance || b.coins - a.coins || a.name.localeCompare(b.name));
}

function recordRun(name, distance, coins) {
  currentScore = { name: name || "Guest", distance, coins };
  const rows = localScores();
  const index = rows.findIndex(row => row.name.toLowerCase() === currentScore.name.toLowerCase());
  if (index < 0) rows.push(currentScore);
  else if (rankScores([rows[index], currentScore])[0] === currentScore) rows[index] = currentScore;
  try { localStorage.setItem(SCORE_KEY, JSON.stringify(rankScores(rows).slice(0, 50))); }
  catch { /* The completed run still appears in this session. */ }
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

function renderScores(rows) {
  const list = document.getElementById("leaderboard-list");
  list.replaceChildren(...rows.slice(0, 10).map(score => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const value = document.createElement("strong");
    name.textContent = score.name;
    value.textContent = `${score.distance} m · ${score.coins} coins`;
    row.append(name, value);
    return row;
  }));
  document.getElementById("leaderboard-empty").hidden = rows.length > 0;
}

async function showScores() {
  const scope = document.getElementById("leaderboard-scope");
  const status = document.getElementById("leaderboard-status");
  const publish = document.getElementById("publish-score");
  publish.hidden = !DUSK_CONFIG.leaderboardApi || !currentScore || currentScore.name === "Guest";
  status.textContent = "";
  scope.textContent = "Best run per name on this browser.";
  const rows = localScores();
  renderScores(rows.length ? rankScores(rows) : currentScore ? [currentScore] : []);
  if (!DUSK_CONFIG.leaderboardApi) return;
  try {
    const result = await fetch(DUSK_CONFIG.leaderboardApi, { signal: AbortSignal.timeout(5000) });
    if (!result.ok) throw new Error("Leaderboard request failed");
    const scores = await result.json();
    renderScores(scores);
    scope.textContent = "Community scores. Only runs you post appear here.";
  } catch {
    status.textContent = "Community scores are unavailable. Showing this browser’s scores.";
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
  document.getElementById("open-leaderboard").onclick = () => { onOpen(); board.showModal(); showScores(); };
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
  const publish = document.getElementById("publish-score");
  publish.onclick = async () => {
    const status = document.getElementById("leaderboard-status");
    publish.disabled = true;
    try {
      const response = await fetch(DUSK_CONFIG.leaderboardApi, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(currentScore), signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw new Error("Score request failed");
      await showScores();
      status.textContent = "Score posted.";
    } catch {
      status.textContent = "Could not post the run. Your score is saved on this browser.";
    } finally {
      publish.disabled = false;
    }
  };
}
