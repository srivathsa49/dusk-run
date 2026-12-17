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

const START_SPEED = 350;
const MAX_SPEED = 640;
const JUMP_SPEED = 352;
const GRAVITY = 930;
const MERGE_DISTANCE = 175;
const SLOPE_NOTICE = 278;
const slideInputs = new Set();
const state = { mode: "ready", segments: [], current: 0 };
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
let pendingRankedTicket = null;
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
  return `dusk-run-3d-best:${name.toLowerCase()}`;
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

function addSegment() {
  const previous = state.segments.at(-1);
  const index = previous ? previous.index + 1 : 0;
  const angle = previous ? previous.angle + previous.turn * Math.PI / 2 : 0;
  // The trail only heads north or across the mountainside, so it never doubles back.
  const turn = index === 0 ? 1 : angle > .5 ? -1 : angle < -.5 ? 1 : Math.random() < .5 ? -1 : 1;
  const length = index === 0 ? 3470 : 3050 + Math.random() * 530;
  const start = previous ? previous.start + previous.length : 0;
  const origin = previous ? pointOn(previous, previous.length) : [0, 0];
  const elevation = previous ? trailHeight(previous, previous.length) : 0;
  const encounter = createEncounter(index);
  const sections = makeSections(index, length, elevation, encounter);
  const segment = { index, angle, turn, length, start, origin, sections, obstacles: [], coins: [], encounter };
  setupTrail(segment);
  state.segments.push(segment);
}

function pointOn(segment, along, across = 0) {
  const sin = Math.sin(segment.angle);
  const cos = Math.cos(segment.angle);
  return [segment.origin[0] + along * sin + across * cos, segment.origin[1] + along * cos - across * sin];
}

function resetRun() {
  Object.assign(state, {
    segments: [], current: 0, progress: 0, distance: 0, coins: 0, speed: START_SPEED,
    elapsed: 0, height: 0, verticalSpeed: 0, slideTime: 0, sliding: false,
    armed: false, cue: "", flash: 0, turnBuffer: 0,
    lane: 0, lateral: 0, lateralVelocity: 0, slope: null, kind: "", footstep: 0,
    gait: 0, crouch: 0, impact: 0, jumpAge: 0, encounterMotion: "", reversing: false, bendCue: "",
    nextCamp: CAMP_INTERVAL, dayStart: 0, campSite: null, dawnElapsed: 0, rankedTicket: null
  });
  scene.reset();
  slideInputs.clear();
  for (let index = 0; index < 3; index += 1) addSegment();
  setScore("distance", 0);
  refreshCampDistance();
  element("coins").textContent = "0";
}

function refreshCampDistance() {
  element("camp-distance").textContent = campDistanceLabel(state.distance, state.nextCamp);
}

function reachCamp() {
  state.nextCamp = (Math.floor(state.distance / CAMP_INTERVAL) + 1) * CAMP_INTERVAL;
  state.slope = null;
  state.speed = 0;
  const { segment, along } = currentTrail();
  state.campSite = { segment: segment.index, along };
  slideInputs.clear();
  const checkpoint = JSON.stringify({ version: 1, name: runnerName, nickname: nameInput.value.trim(), run: state });
  savedCamp = loadCheckpoint(checkpoint);
  save(CHECKPOINT_KEY, checkpoint);
  refreshCampDistance();
  setMode("camp");
}

function returnToCamp() {
  if (!savedCamp) return;
  // Keep the saved route independent of later coin pickups and encounters.
  Object.assign(state, JSON.parse(JSON.stringify(savedCamp.run)));
  pendingRankedTicket = null;
  // A failed expedition already used its ranking ticket. Restoring it is a practice continuation.
  if (savedCamp.attemptEnded) state.rankedTicket = null;
  runnerName = savedCamp.name;
  nameInput.value = savedCamp.nickname ?? runnerName;
  best = bestFor(runnerName);
  displayName();
  setScore("distance", state.distance);
  element("coins").textContent = String(state.coins);
  refreshCampDistance();
  scene.reset();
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
    element("message").textContent = atCamp ? `Camp reached at ${(state.distance / 1000).toFixed(2)} km. Your run is saved on this browser.` : paused
      ? `Your run is paused at ${state.distance} m.`
      : `${state.distance} m · ${state.coins} ${state.coins === 1 ? "coin" : "coins"}. ${reason}`;
    playButton.lastElementChild.textContent = atCamp ? "Start next morning" : paused ? "Resume running" : "Run again";
    announcement.textContent = element("message").textContent;
    playButton.focus({ preventScroll: true });
    scene.draw(state);
  }
}

function play() {
  if (state.mode === "running" || state.mode === "dawn") return;
  audio.unlock();
  if (state.mode === "paused" || state.mode === "camp") {
    if (state.mode === "camp") {
      state.dawnElapsed = 0;
      stage.style.setProperty("--camp-fade", "1");
      stage.style.setProperty("--dawn-light", "0");
      stage.style.setProperty("--sun-height", "34%");
      setMode("dawn");
      audio.effect("dawn");
    } else setMode("running");
    return;
  }
  savedCamp = null;
  save(CHECKPOINT_KEY, "");
  const nickname = cleanTrailName(nameInput.value);
  runnerName = nickname || randomTrailName();
  nameInput.value = nickname;
  best = bestFor(runnerName);
  save("dusk-run-player", nickname);
  displayName();
  resetRun();
  const newRoute = state.segments;
  pendingRankedTicket = startRankedRun();
  pendingRankedTicket.then(ticket => {
    if (state.segments === newRoute && state.mode !== "over") state.rankedTicket = ticket;
  });
  setMode("running");
  audio.effect("start");
}

function togglePause() {
  if (state.mode === "paused") play();
  else if (state.mode === "running") {
    if (state.sliding) state.slideTime = Math.max(state.slideTime, .28);
    slideInputs.clear();
    setMode("paused");
  }
}

function jump() {
  if (state.mode !== "running" || state.height > 0 || state.sliding || state.encounterMotion || currentTrail().section.kind === "slope") return;
  state.height = .01;
  state.verticalSpeed = JUMP_SPEED;
  state.jumpAge = 0;
  audio.effect("jump");
}

function slide(input) {
  if (state.mode !== "running" || state.encounterMotion) return;
  slideInputs.add(input);
  state.slideTime = Math.max(state.slideTime, .64);
  const trail = currentTrail();
  if (trail.slope) state.slope = trail.slope;
  if (state.height > 0) state.verticalSpeed = Math.min(-310, state.verticalSpeed);
}

function currentTrail() {
  const segment = state.segments[state.current];
  const along = state.progress - segment.start;
  const index = sectionIndex(segment, along);
  const section = segment.sections[index];
  const next = segment.sections[index + 1];
  const remaining = section.end - along;
  const slope = section.kind === "slope" ? section : next?.kind === "slope" && remaining <= SLOPE_NOTICE ? next : null;
  const canChangeLane = section.kind === "wide" && (!next || remaining > MERGE_DISTANCE) && !state.turnBuffer;
  return { segment, along, section, next, remaining, slope, canChangeLane };
}

function steer(direction) {
  if (state.mode !== "running" || state.encounterMotion) return;
  const { segment, along, next, canChangeLane } = currentTrail();
  const remaining = segment.length - along;
  if (remaining <= bendNotice(state.speed) && (!next || !canChangeLane)
    && (direction === segment.turn || remaining < 130)) {
    state.turnBuffer = direction;
    if (remaining <= turnWindow()) acceptTurn(segment);
    return;
  }
  if (canChangeLane) {
    state.lane = Math.max(-1, Math.min(1, state.lane + direction));
  }
}

function trailAction() {
  if (state.mode !== "running") return;
  const { segment, along } = currentTrail();
  actOnEncounter(segment.encounter, along);
}

function turnWindow() {
  return Math.max(245, state.speed * .61);
}

function acceptTurn(segment) {
  if (state.armed) return;
  if (state.turnBuffer !== segment.turn) {
    finish(`Turn ${segment.turn < 0 ? "left" : "right"} at the arrow.`);
    return;
  }
  state.armed = true;
  segment.cornerRadius = Math.max(12, Math.min(CORNER_RADIUS, segment.start + segment.length - state.progress));
  audio.effect("turn");
}

function finish(reason) {
  if (state.distance > best) {
    best = state.distance;
    setScore("best", best);
    save(bestKey(runnerName), best);
  }
  recordRun(runnerName, state.distance, state.coins, state.rankedTicket, pendingRankedTicket);
  pendingRankedTicket = null;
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

function update(dt) {
  state.elapsed += dt;
  const trail = currentTrail();
  const control = updateEncounter(trail.segment.encounter, trail.along, state.speed, dt, kind => audio.effect(kind));
  if (control?.crash) {
    finish(control.crash);
    return;
  }
  const event = trail.segment.encounter;
  state.encounterMotion = control && event.phase !== "ahead" ? event.phase : "";
  state.reversing = state.encounterMotion === "retreat";
  const downhill = trail.section.kind === "slope";
  if (trail.slope && slideInputs.size > 0) state.slope = trail.slope;
  const normalSpeed = Math.min(MAX_SPEED, START_SPEED + state.progress * .0065);
  const targetSpeed = downhill ? (state.slope === trail.section && state.height === 0 ? 247 : 0)
    : trail.slope ? Math.min(normalSpeed, 212 + trail.remaining * .79)
      : Math.min(normalSpeed, trail.section.kind === "ledge" ? 282 : trail.section.kind === "single" ? 365 : Infinity);
  const allowedSpeed = control ? Math.min(Math.abs(control.speed), targetSpeed) : targetSpeed;
  state.speed += (allowedSpeed - state.speed) * Math.min(1, dt * 6.5);
  const previousProgress = state.progress;
  const next = previousProgress + state.speed * dt * (state.reversing ? -1 : 1);
  const blockedSlope = trail.slope && (state.slope !== trail.slope || state.height > 0);
  state.progress = blockedSlope ? Math.min(next, Math.max(state.progress, trail.segment.start + trail.slope.start)) : next;
  if (control) {
    const limit = trail.segment.start + control.limit;
    state.progress = state.reversing ? Math.max(state.progress, limit) : Math.min(state.progress, limit);
    if (control.speed === 0 && !control.braking) state.speed = 0;
  }
  if (blockedSlope && downhill) state.speed = 0;
  if (!trail.canChangeLane || state.encounterMotion === "climbing") state.lane = 0;
  const lateralTarget = state.lane * LANE_GAP;
  const error = state.lateral - lateralTarget;
  const curve = state.lateralVelocity + 24 * error;
  const decay = Math.exp(-24 * dt);
  state.lateral = lateralTarget + (error + curve * dt) * decay;
  state.lateralVelocity = (state.lateralVelocity - 24 * curve * dt) * decay;
  state.flash = Math.max(0, state.flash - dt);
  const distance = Math.max(state.distance, Math.floor(state.progress / 52));
  if (distance !== state.distance) {
    setScore("distance", distance);
    state.distance = distance;
    refreshCampDistance();
  }
  if (state.height > 0) {
    state.jumpAge += dt;
    state.verticalSpeed -= GRAVITY * dt;
    state.height = Math.max(0, state.height + state.verticalSpeed * dt);
    if (state.height === 0) {
      state.impact = Math.min(1, -state.verticalSpeed / 345);
      state.verticalSpeed = 0;
      state.gait = Math.round(state.gait * 2) * .5;
    }
  }
  const sliding = state.height === 0 && (state.slideTime > 0 || slideInputs.size > 0 || (downhill && state.slope === trail.section));
  if (sliding && !state.sliding) audio.effect("slide");
  state.sliding = sliding;
  if (state.height === 0) state.slideTime = Math.max(0, state.slideTime - dt);
  state.crouch = dampValue(state.crouch, sliding ? 1 : 0, sliding ? 14 : 9, dt);
  state.impact *= Math.exp(-13 * dt);
  if (state.height === 0) {
    if (sliding) {
      state.footstep -= dt;
      if (state.footstep <= 0 && state.speed > 40) {
        state.footstep = .14;
        audio.effect("grit");
      }
    } else {
      const planting = Math.floor(state.gait * 2);
      state.gait += Math.abs(state.progress - previousProgress) / 188 * (state.reversing ? .84 : 1);
      if (Math.floor(state.gait * 2) !== planting) audio.effect("step");
    }
  }

  let segment = state.segments[state.current];
  const end = segment.start + segment.length;
  if (state.turnBuffer && !state.armed && end - state.progress <= turnWindow()) acceptTurn(segment);
  if (state.mode !== "running") return;
  if (state.progress >= end) {
    if (!state.armed) {
      state.progress = end;
      finish(`Missed the ${segment.turn < 0 ? "left" : "right"} turn.`);
      return;
    }
    state.current += 1;
    if (state.current > 1) {
      state.segments.shift();
      state.current -= 1;
    }
    addSegment();
    segment = state.segments[state.current];
    state.armed = false;
    state.turnBuffer = 0;
  }
  const along = state.progress - segment.start;
  for (const obstacle of segment.obstacles) {
    if (Math.abs(along - obstacle.at) > 28 || Math.abs(state.lateral - obstacle.lane * LANE_GAP) > 43) continue;
    if (obstacle.type === "boulder") {
      finish("Change lanes to get around boulders.");
      return;
    }
    if (obstacle.type === "log" && state.height < 35) {
      finish("Jump over fallen logs.");
      return;
    }
    if (obstacle.type === "branch" && !state.sliding) {
      finish("Slide under low branches.");
      return;
    }
  }
  for (const coin of segment.coins) {
    const reach = state.sliding ? 37 : 78;
    if (coin.taken || Math.abs(along - coin.at) > 28 || Math.abs(state.lateral - coin.lane * LANE_GAP) > 33
      || coin.height < state.height - 9 || coin.height > state.height + reach) continue;
    coin.taken = true;
    state.coins += 1;
    state.flash = .18;
    element("coins").textContent = String(state.coins);
    audio.effect("coin");
  }
  const here = currentTrail();
  const clear = here.section.kind === "wide" && here.remaining > 315 && along > 140
    && (!segment.encounter || segment.encounter.phase === "done" || along > segment.encounter.at + 410)
    && segment.obstacles.every(item => Math.abs(item.at - along) > 225);
  if (state.distance >= state.nextCamp && clear && !state.height && !state.sliding && !state.armed && !state.turnBuffer) {
    reachCamp();
    return;
  }
  updatePrompt(here);
}

function frame(now) {
  if (lastFrame && state.mode === "running") {
    const elapsed = (now - lastFrame) / 1000;
    scene.sampleFrame(elapsed);
    let remaining = Math.min(elapsed, .08);
    const cameraStep = remaining;
    while (remaining > 0 && state.mode === "running") {
      const step = Math.min(remaining, 1 / 120);
      update(step);
      remaining -= step;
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
