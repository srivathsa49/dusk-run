"use strict";

const ACCOUNT_KEY = "dusk-run-account-v1";
const FINISHED_QUEUE_KEY = "dusk-run-finished-queue-v1";
let playerAccount = null;
try { playerAccount = JSON.parse(sessionStorage.getItem(ACCOUNT_KEY)); } catch { /* Guest mode. */ }
let finishedQueue = {};
try { finishedQueue = JSON.parse(sessionStorage.getItem(FINISHED_QUEUE_KEY)) || {}; } catch { /* Empty queue. */ }

function pendingFinishedScores() { return Object.keys(finishedQueue).length > 0; }

function storeFinishedQueue() {
  try { sessionStorage.setItem(FINISHED_QUEUE_KEY, JSON.stringify(finishedQueue)); } catch { /* Keep retrying in memory. */ }
}

function saveAccount(account) {
  playerAccount = account;
  try {
    if (account) sessionStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
    else sessionStorage.removeItem(ACCOUNT_KEY);
  } catch { /* The session can still be used in memory. */ }
}

async function accountRequest(path, body, token = playerAccount?.token) {
  const url = new URL(path, DUSK_CONFIG.leaderboardApi);
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(8000), keepalive: path === "/runs/advance" });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "Request failed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

async function beginVerifiedRun(name) {
  if (!DUSK_CONFIG.leaderboardApi || location.protocol !== "https:") return null;
  return accountRequest("/runs/start", { name });
}

class VerifiedRun {
  constructor(run) {
    this.id = run.id;
    this.ticket = run.ticket;
    this.token = playerAccount?.token || null;
    this.tick = run.tick || 0;
    this.pending = [];
    this.active = null;
    this.failed = false;
    this.retry = null;
    this.status("Ranked · server verification active");
  }
  status(message) {
    const label = document.getElementById("cloud-status");
    if (label) label.textContent = message;
  }
  saveFinished() {
    if (!this.finished) return;
    finishedQueue[this.id] = { id: this.id, ticket: this.ticket, token: this.token, tick: this.tick, pending: this.pending, chunk: this.chunk };
    storeFinishedQueue();
  }
  removeFinished() {
    delete finishedQueue[this.id];
    storeFinishedQueue();
  }
  finish() {
    if (this.failed) {
      this.status("Run saved on this device · server verification unavailable");
      return;
    }
    this.finished = true;
    this.status("Finishing run · saving verified score…");
    this.saveFinished();
    return this.flush();
  }
  push(mask) {
    if (this.failed) return;
    this.pending.push(mask);
    if (this.pending.length > 3600) {
      this.failed = true;
      clearTimeout(this.retry);
      this.status("Offline practice · cloud save remains at last verified point");
    } else if (this.pending.length >= 360) this.flush(false);
  }
  flush(force = true) {
    if (force) this.flushThrough = this.tick + this.pending.length;
    if (this.failed || this.active || !this.pending.length || this.retry) return this.active;
    this.active = (async () => {
      while (!this.failed && (this.pending.length >= 360 || (this.tick < (this.flushThrough || 0) && this.pending.length) || this.chunk)) {
        // Keep a failed or timed-out chunk identical on retry for server idempotency.
        this.chunk ??= this.pending.slice(0, 360);
        const inputs = this.chunk;
        const result = await accountRequest("/runs/advance", { id: this.id, ticket: this.ticket, tick: this.tick, inputs }, this.token);
        if (result.tick !== this.tick + inputs.length) throw new Error("Unexpected verification response.");
        this.tick = result.tick;
        this.pending.splice(0, inputs.length);
        this.chunk = null;
        if (result.status === "over") {
          this.removeFinished();
          this.status("Verified · score published");
          window.dispatchEvent(new Event("dusk-score-published"));
        } else {
          this.saveFinished();
          this.status(this.finished ? "Finishing run · saving verified score…" : `Verified cloud save · ${result.distance} m`);
        }
      }
    })().catch(error => {
      if (this.failed) return;
      if (error.status && error.status < 500 && error.status !== 429) {
        this.failed = true;
        this.removeFinished();
        this.status("Verification stopped · run remains on this device");
        window.dispatchEvent(new Event("dusk-score-published"));
      } else {
        this.status("Waiting to reconnect · cloud save pending");
        this.retry = setTimeout(() => { this.retry = null; this.flush(false); }, 4000);
      }
    }).finally(() => { this.active = null; });
    return this.active;
  }
}

function resumeFinishedScores() {
  for (const saved of Object.values(finishedQueue)) {
    if (!saved || !Array.isArray(saved.pending) || !saved.pending.length || saved.pending.length > 3600) continue;
    const run = new VerifiedRun(saved);
    run.token = saved.token || null;
    run.pending = saved.pending;
    run.chunk = saved.chunk || null;
    run.finished = true;
    run.flush();
  }
}

function initAccount(actions) {
  const dialog = document.getElementById("account-dialog");
  const button = document.getElementById("open-account");
  const form = document.getElementById("account-form");
  const signed = document.getElementById("account-signed");
  const status = document.getElementById("account-status");
  const handle = document.getElementById("account-handle");
  const name = document.getElementById("account-name");
  const code = document.getElementById("account-code");
  const access = document.getElementById("account-access");
  const generatedCode = document.getElementById("generated-code");
  let accountBusy = false;
  let pendingRegistration = null;
  function render() {
    form.hidden = !!playerAccount;
    signed.hidden = !playerAccount;
    button.textContent = playerAccount ? "My account" : "Sign in";
    document.getElementById("account-player").textContent = playerAccount?.player?.name || "";
  }
  async function submit(register) {
    if (accountBusy) return;
    accountBusy = true;
    status.textContent = "Connecting…";
    try {
      const username = handle.value.trim().toLowerCase();
      if (register && pendingRegistration?.handle !== username) {
        const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
        pendingRegistration = { handle: username, secret };
      }
      const accessCode = register ? pendingRegistration.secret : code.value.trim();
      if (register) {
        access.hidden = false;
        generatedCode.value = accessCode;
      }
      const result = await accountRequest(register ? "/account/register" : "/account/login", { handle: username, name: name.value.trim() || username.slice(0, 20), accessCode }, null);
      saveAccount({ token: result.token, player: result.player });
      code.value = "";
      render();
      if (register) {
        pendingRegistration = null;
        status.textContent = "Account created. Copy your private access code before closing this window.";
      } else {
        access.hidden = true;
        generatedCode.value = "";
        pendingRegistration = null;
        status.textContent = "Signed in. Resume your saved run or start a new one.";
      }
    } catch (error) { status.textContent = error.message; }
    finally { accountBusy = false; }
  }
  button.onclick = () => { actions.pause(); status.textContent = ""; render(); dialog.showModal(); };
  form.onsubmit = event => { event.preventDefault(); submit(false); };
  document.getElementById("create-account").onclick = () => submit(true);
  document.getElementById("copy-access").onclick = async () => {
    const field = document.getElementById("generated-code");
    try { await navigator.clipboard.writeText(field.value); status.textContent = "Private access code copied."; }
    catch { field.select(); status.textContent = "Copy the selected access code."; }
  };
  document.getElementById("resume-cloud").onclick = async () => {
    status.textContent = "Loading verified save…";
    try {
      const message = await actions.resume();
      if (message) status.textContent = message;
      else { dialog.close(); status.textContent = "Cloud run restored."; }
    } catch (error) { status.textContent = error.message; }
  };
  document.getElementById("account-logout").onclick = async () => {
    try { await accountRequest("/account/logout", {}); }
    catch (error) { if (error.status !== 401) { status.textContent = error.message; return; } }
    saveAccount(null);
    actions.signOut();
    access.hidden = true;
    document.getElementById("generated-code").value = "";
    render();
    status.textContent = "Signed out.";
  };
  dialog.addEventListener("close", () => { access.hidden = true; document.getElementById("generated-code").value = ""; });
  render();
}
