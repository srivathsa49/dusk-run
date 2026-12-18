"use strict";

const element = id => document.getElementById(id);
const stage = element("stage");
const canvas = element("scene");
const overlay = element("overlay");
const playButton = element("play");
const pauseButton = element("pause");
const soundButton = element("sound");
const nameInput = element("player-name");
const prompt = element("turn-prompt");
const announcement = element("announcement");
const scene = new DuskScene(canvas);
const audio = new DuskAudio();
const audioDialog = element("audio-dialog");
const musicMode = element("music-mode");
const localMusic = new LocalSoundtrack(element("music-status"));
const hazardAction = element("hazard-action");

const slideInputs = new Set();
let engine = DuskEngine.create(0, kind => audio.effect(kind));
let state = engine.state;
state.mode = "ready";
const INPUT = DuskEngine.INPUT;
let queuedInput = 0;
let frameRemainder = 0;
let verifiedRun = null;
let startingRun = false;
const cancelSwipe = bindTrailSwipes(canvas, () => state.mode === "running", {
  left: () => steer(-1), right: () => steer(1), jump,
  slide: input => {
    if (encounterActionLabel(currentTrail().segment.encounter) === "Back away") trailAction();
    else slide(input);
  },
  tap: () => {
    if (encounterActionLabel(currentTrail().segment.encounter) === "Brake") trailAction();
  }
}, input => slideInputs.delete(input));
let lastFrame = 0;
let runnerName = readSaved("dusk-run-player") || "";
let best = bestFor(runnerName);
let audioEnabled = readSaved("dusk-run-sound") !== "off";
let savedCamp = loadCheckpoint(readSaved(CHECKPOINT_KEY));

function readSaved(key) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

function save(key, value) {
  try { localStorage.setItem(key, value); }
  catch { /* Gameplay remains available without local storage. */ }
}

function bestKey(name) {
  return `dusk-run-3d-best-v2:${name.toLowerCase()}`;
}

function bestFor(name) {
  return Math.max(0, parseInt(readSaved(bestKey(name)), 10) || 0);
}

function setScore(id, score) {
  element(id).firstChild.nodeValue = `${String(score).padStart(4, "0")} `;
}

function displayName() {
  element("runner-name").textContent = runnerName || "Guest";
  setScore("best", best);
}

function attachEngine(seed, snapshot) {
  const mode = state.mode;
  engine = DuskEngine.create(seed, kind => audio.effect(kind));
  if (snapshot) engine.restore(snapshot);
  state = engine.state;
  state.mode = mode;
  queuedInput = 0;
  frameRemainder = 0;
  scene.reset();
  slideInputs.clear();
  setScore("distance", state.distance);
  refreshCampDistance();
  element("coins").textContent = String(state.coins);
}

function resetRun(seed = crypto.getRandomValues(new Uint32Array(1))[0]) {
  attachEngine(seed);
}

function refreshCampDistance() {
  element("camp-distance").textContent = campDistanceLabel(state.distance, state.nextCamp);
}

function reachCamp() {
  slideInputs.clear();
  const checkpoint = JSON.stringify({ version: 1, name: runnerName, nickname: nameInput.value.trim(), run: state });
  savedCamp = loadCheckpoint(checkpoint);
  save(CHECKPOINT_KEY, checkpoint);
  verifiedRun?.flush();
  refreshCampDistance();
  setMode("camp");
}

function returnToCamp() {
  if (!savedCamp) return;
  // A device-only camp remains playable as practice. Server saves are resumed from the account screen.
  verifiedRun = null;
  element("cloud-status").textContent = "Local camp · device-only practice";
  const snapshot = JSON.parse(JSON.stringify(savedCamp.run));
  snapshot.status = "camp";
  snapshot.tick ??= 0;
  snapshot.seed ??= crypto.getRandomValues(new Uint32Array(1))[0];
  attachEngine(snapshot.seed, snapshot);
  runnerName = savedCamp.name;
  nameInput.value = savedCamp.nickname ?? runnerName;
  best = bestFor(runnerName);
  displayName();
  setMode("camp");
}

function setMode(mode, reason = "") {
  if (mode !== "running") {
    cancelSwipe();
    hazardAction.hidden = true;
  }
  state.mode = mode;
  stage.dataset.mode = mode;
  overlay.hidden = mode === "running" || mode === "dawn";
  pauseButton.disabled = mode !== "running" && mode !== "paused";
  const paused = mode === "paused";
  const atCamp = mode === "camp";
  pauseButton.setAttribute("aria-label", paused ? "Resume game" : "Pause game");
  pauseButton.title = paused ? "Resume (Esc)" : "Pause (Esc)";
  pauseButton.firstElementChild.textContent = paused ? "▶" : "Ⅱ";
  element("name-field").hidden = paused || atCamp;
  const campChoice = element("camp-choice");
  campChoice.hidden = !(atCamp || (mode === "over" && savedCamp));
  campChoice.textContent = atCamp ? "Start a new run" : "Return to last camp";
  audio.setRunning(mode === "running");
  localMusic.setRunning(mode === "running" && musicMode.value === "local");
  if (mode === "running") {
    state.cue = "";
    state.bendCue = "";
    canvas.focus({ preventScroll: true });
    announcement.textContent = "Running";
    return;
  }
  if (mode === "dawn") {
    announcement.textContent = "Sunrise at camp.";
  }
  prompt.hidden = true;
  element("bend-preview").hidden = true;
  if (paused || atCamp || mode === "over") {
    element("eyebrow").lastChild.nodeValue = atCamp ? " CHECKPOINT SAVED" : paused ? " RUN PAUSED" : " RUN COMPLETE";
    element("game-title").innerHTML = atCamp ? "REST<br><em>UNTIL DAWN.</em>" : paused ? "CATCH YOUR<br><em>BREATH.</em>" : "THE TRAIL<br><em>WENT DARK.</em>";
    element("message").textContent = atCamp ? `Camp reached at ${(state.distance / 1000).toFixed(2)} km. Your run is saved on this browser. Signed-in runners can also resume their verified cloud save.` : paused
      ? `Your run is paused at ${state.distance} m.`
      : `${state.distance} m · ${state.coins} ${state.coins === 1 ? "coin" : "coins"}. ${reason}`;
    playButton.lastElementChild.textContent = atCamp ? "Start next morning" : paused ? "Resume running" : "Run again";
    announcement.textContent = element("message").textContent;
    playButton.focus({ preventScroll: true });
    scene.draw(state);
  }
}

async function play() {
  if (state.mode === "running" || state.mode === "dawn" || startingRun) return;
  audio.unlock();
  if (state.mode === "paused" || state.mode === "camp") {
    if (state.mode === "camp") {
      state.dawnElapsed = 0;
      queuedInput |= INPUT.RESUME;
      stage.style.setProperty("--camp-fade", "1");
      stage.style.setProperty("--dawn-light", "0");
      stage.style.setProperty("--sun-height", "34%");
      setMode("dawn");
      audio.effect("dawn");
    } else setMode("running");
    return;
  }
  startingRun = true;
  playButton.disabled = true;
  element("cloud-status").textContent = "Connecting to the ranked server…";
  savedCamp = null;
  save(CHECKPOINT_KEY, "");
  const nickname = cleanTrailName(nameInput.value);
  runnerName = nickname || randomTrailName();
  nameInput.value = nickname;
  save("dusk-run-player", nickname);
  verifiedRun?.flush();
  verifiedRun = null;
  try {
    const run = await beginVerifiedRun(runnerName);
    if (run) {
      runnerName = run.name;
      verifiedRun = new VerifiedRun(run);
      resetRun(run.seed);
    } else { resetRun(); element("cloud-status").textContent = "Device-only practice"; }
  } catch { resetRun(); element("cloud-status").textContent = "Offline practice · server connection unavailable"; }
  best = bestFor(runnerName);
  displayName();
  startingRun = false;
  playButton.disabled = false;
  setMode("running");
  audio.effect("start");
}

function togglePause() {
  if (state.mode === "paused") play();
  else if (state.mode === "running") {
    slideInputs.clear();
    verifiedRun?.flush();
    setMode("paused");
  }
}

function jump() {
  if (state.mode === "running") queuedInput |= INPUT.JUMP;
}

function slide(input) {
  if (state.mode !== "running" || state.encounterMotion) return;
  slideInputs.add(input);
  queuedInput |= INPUT.SLIDE;
}

function currentTrail() { return engine.currentTrail(); }
function turnWindow() { return engine.turnWindow(); }
function steer(direction) {
  if (state.mode === "running") queuedInput |= direction < 0 ? INPUT.LEFT : INPUT.RIGHT;
}
function trailAction() {
  if (state.mode === "running") queuedInput |= INPUT.ACTION;
}

function finish(reason) {
  if (state.distance > best) {
    best = state.distance;
    setScore("best", best);
    save(bestKey(runnerName), best);
  }
  recordRun(runnerName, state.distance, state.coins);
  verifiedRun?.finish();
  if (savedCamp) {
    savedCamp.attemptEnded = true;
    save(CHECKPOINT_KEY, JSON.stringify(savedCamp));
  }
  slideInputs.clear();
  setMode("over", reason);
  audio.effect("crash");
}

function updatePrompt(trail) {
  const { segment, along, section, next, slope, canChangeLane } = trail;
  const remaining = segment.length - along;
  let cue = "";
  let arrow = "";
  let active = false;
  if (state.kind !== section.kind) {
    state.kind = section.kind;
    element("trail-label").textContent = TRAIL[section.kind].label;
  }
  const queued = state.armed || state.turnBuffer === segment.turn;
  const bend = element("bend-preview");
  const showBend = remaining <= bendNotice(state.speed);
  bend.hidden = !showBend;
  if (showBend) {
    const side = segment.turn < 0 ? "LEFT" : "RIGHT";
    const title = queued ? `${side} TURN SET` : remaining <= turnWindow() ? `TURN ${side} NOW` : `${side} TURN AHEAD`;
    bend.dataset.active = String(queued || remaining <= turnWindow());
    bend.dataset.side = side.toLowerCase();
    if (state.bendCue !== title) {
      state.bendCue = title;
      element("bend-title").textContent = title;
      element("bend-arrow").textContent = segment.turn < 0 ? "←" : "→";
      announcement.textContent = title;
    }
    const detail = queued ? "READY" : `${Math.max(0, Math.ceil(remaining / 52))} m TO BEND`;
    const distance = element("bend-distance");
    if (distance.textContent !== detail) distance.textContent = detail;
  } else state.bendCue = "";
  const event = segment.encounter;
  const warning = encounterCue(event, along);
  const action = encounterActionLabel(event);
  hazardAction.hidden = !action;
  if (action && hazardAction.textContent !== action) hazardAction.textContent = action;
  if (warning) {
    if (event.tutorial === undefined) {
      const key = `dusk-run-lesson:${event.type}`;
      event.tutorial = readSaved(key) !== "seen";
      if (event.tutorial) save(key, "seen");
    }
    cue = event.tutorial ? warning.label : `sign-${warning.icon}`;
    arrow = warning.icon;
    active = warning.active;
  } else if (slope) {
    if (slope.tutorial === undefined) {
      slope.tutorial = readSaved("dusk-run-lesson:slope") !== "seen";
      if (slope.tutorial) save("dusk-run-lesson:slope", "seen");
    }
    cue = slope.tutorial ? (state.slope === slope ? "SLIDING DOWN" : "STEEP SLOPE · SLIDE") : "sign-↓";
    arrow = "↓";
    active = state.slope !== slope;
  } else if (next && section.kind === "wide" && !canChangeLane && next.kind !== "wide") {
    cue = next.kind === "ledge" ? "NARROW LEDGE AHEAD" : "SINGLE TRACK AHEAD";
    arrow = "↦";
  }
  if (state.cue === cue) return;
  state.cue = cue;
  prompt.hidden = !cue;
  if (!cue) return;
  prompt.dataset.active = String(active);
  prompt.dataset.sign = String(cue.startsWith("sign-"));
  element("turn-arrow").textContent = arrow;
  element("turn-label").textContent = cue.startsWith("sign-") ? "" : cue;
  const signNames = { "▶": "Trail clear", "↑": "Climb ahead", "↓": "Steep slope" };
  announcement.textContent = cue.startsWith("sign-") ? (signNames[arrow] || "Danger ahead") : cue;
}

function update() {
  const mask = queuedInput | (slideInputs.size ? INPUT.HOLD : 0);
  queuedInput = 0;
  if (!engine.step(mask)) return;
  verifiedRun?.push(mask);
  setScore("distance", state.distance);
  refreshCampDistance();
  element("coins").textContent = String(state.coins);
  if (state.status === "over") finish(state.reason);
  else if (state.status === "camp") reachCamp();
  else updatePrompt(currentTrail());
}

function frame(now) {
  if (lastFrame && state.mode === "running") {
    const elapsed = (now - lastFrame) / 1000;
    scene.sampleFrame(elapsed);
    const cameraStep = Math.min(elapsed, .08);
    frameRemainder += cameraStep;
    while (frameRemainder >= DuskEngine.STEP && state.mode === "running") {
      update();
      frameRemainder -= DuskEngine.STEP;
    }
    audio.tick(state.speed, state.kind);
    scene.draw(state, cameraStep);
  } else if (lastFrame && state.mode === "dawn" && !document.querySelector("dialog[open]")) {
    state.dawnElapsed += Math.min((now - lastFrame) / 1000, .10);
    const rise = easeBetween(.18, 3.15, state.dawnElapsed);
    stage.style.setProperty("--sun-height", `${34 - rise * 16}%`);
    stage.style.setProperty("--dawn-light", String(rise));
    if (state.dawnElapsed >= 2.9 && state.dayStart !== state.progress) {
      state.dayStart = state.progress;
      scene.reset();
      scene.draw(state);
    }
    stage.style.setProperty("--camp-fade", String(1 - easeBetween(3.2, 4.6, state.dawnElapsed)));
    if (state.dawnElapsed >= 4.6) setMode("running");
  }
  lastFrame = now;
  requestAnimationFrame(frame);
}

const keys = {
  ArrowUp: jump, Space: jump, KeyW: jump,
  ArrowDown: slide, KeyS: slide,
  ArrowLeft: () => steer(-1), KeyA: () => steer(-1),
  ArrowRight: () => steer(1), KeyD: () => steer(1), KeyE: trailAction
};
window.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (document.querySelector("dialog[open]")) return;
  if (event.code === "Escape") {
    if (!event.repeat) togglePause();
    return;
  }
  if (event.target instanceof HTMLInputElement || (event.code === "Space" && event.target instanceof HTMLButtonElement)) return;
  const action = keys[event.code];
  if (!action) return;
  if (state.mode === "running" || event.code === "Space") event.preventDefault();
  if (event.repeat) return;
  if (state.mode === "running") action(event.code);
  else if (event.code === "Space") play();
});
window.addEventListener("keyup", event => slideInputs.delete(event.code));
window.addEventListener("blur", () => slideInputs.clear());

function bindAction(id, action, release) {
  const button = element(id);
  button.addEventListener("pointerdown", event => {
    if (event.button !== 0 || state.mode !== "running") return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    button.classList.add("active");
    action(event.pointerId);
  });
  function end(event) {
    button.classList.remove("active");
    if (release) release(event.pointerId);
  }
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.addEventListener("lostpointercapture", end);
  button.addEventListener("click", event => {
    if (event.detail === 0) {
      action("button");
      if (release) release("button");
    }
  });
}

element("run-form").addEventListener("submit", event => {
  event.preventDefault();
  play();
});
element("camp-choice").addEventListener("click", () => {
  if (state.mode === "camp") {
    state.mode = "ready";
    play();
  } else returnToCamp();
});
pauseButton.addEventListener("click", togglePause);
bindAction("jump", jump);
bindAction("slide", slide, input => slideInputs.delete(input));
bindAction("turn-left", () => steer(-1));
bindAction("turn-right", () => steer(1));
bindAction("trail-action", trailAction);
hazardAction.addEventListener("click", () => {
  trailAction();
  hazardAction.hidden = true;
  canvas.focus({ preventScroll: true });
});
const effectsOption = element("audio-effects");
effectsOption.checked = audioEnabled;
audio.setEnabled(audioEnabled);
soundButton.addEventListener("click", () => {
  if (state.mode === "running") togglePause();
  audioDialog.showModal();
});
effectsOption.addEventListener("change", () => {
  audioEnabled = effectsOption.checked;
  audio.setEnabled(audioEnabled);
  save("dusk-run-sound", audioEnabled ? "on" : "off");
});
musicMode.value = readSaved("dusk-run-music") === "off" ? "off" : "built-in";
audio.setSoundtrack(musicMode.value);
function updateSoundtrack() {
  audio.setSoundtrack(musicMode.value);
  if (musicMode.value !== "local") save("dusk-run-music", musicMode.value);
}
musicMode.addEventListener("change", updateSoundtrack);
element("local-music").addEventListener("change", event => {
  localMusic.setFiles(event.target.files);
  const localOption = musicMode.querySelector('option[value="local"]');
  localOption.disabled = !localMusic.files.length;
  musicMode.value = localOption.disabled ? "built-in" : "local";
  updateSoundtrack();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state.mode === "running") togglePause();
});

nameInput.value = runnerName;
displayName();
resetRun();
if (savedCamp) returnToCamp();
new ResizeObserver(() => scene.draw(state)).observe(element("stage"));
scene.draw(state);
initCommunity(() => {
  if (state.mode === "running") togglePause();
});
requestAnimationFrame(frame);
resumeFinishedScores();

initAccount({
  pause: () => { if (state.mode === "running") togglePause(); },
  signOut() {
    if (verifiedRun?.token) {
      verifiedRun.failed = true;
      verifiedRun = null;
      element("cloud-status").textContent = "Signed out · device-only practice";
    }
  },
  async resume() {
    if (startingRun) return "Wait for the run to start.";
    await verifiedRun?.flush();
    const result = await accountRequest("/account/resume", {});
    if (!result.run) return "No active cloud run yet. Start a new run while signed in.";
    if (verifiedRun) {
      verifiedRun.failed = true;
      clearTimeout(verifiedRun.retry);
    }
    const run = result.run;
    verifiedRun = new VerifiedRun(run);
    attachEngine(run.state.seed, run.state);
    savedCamp = null;
    save(CHECKPOINT_KEY, "");
    runnerName = run.name;
    nameInput.value = runnerName;
    best = bestFor(runnerName);
    displayName();
    if (state.status === "camp") reachCamp();
    else setMode("paused");
    return null;
  }
});
