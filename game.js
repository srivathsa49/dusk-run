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

const START_SPEED = 350;
const MAX_SPEED = 640;
const JUMP_SPEED = 352;
const GRAVITY = 930;
const MERGE_DISTANCE = 175;
const SLOPE_NOTICE = 278;
const slideInputs = new Set();
const state = { mode: "ready", segments: [], current: 0 };
let lastFrame = 0;
let runnerName = readSaved("dusk-run-player") || "";
let best = bestFor(runnerName);
let audioEnabled = readSaved("dusk-run-sound") !== "off";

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
    gait: 0, crouch: 0, impact: 0, jumpAge: 0, encounterMotion: "", reversing: false, bendCue: ""
  });
  scene.reset();
  slideInputs.clear();
  for (let index = 0; index < 3; index += 1) addSegment();
  setScore("distance", 0);
  element("coins").textContent = "0";
}

function setMode(mode, reason = "") {
  state.mode = mode;
  stage.dataset.mode = mode;
  overlay.hidden = mode === "running";
  pauseButton.disabled = mode === "ready" || mode === "over";
  const paused = mode === "paused";
  pauseButton.setAttribute("aria-label", paused ? "Resume game" : "Pause game");
  pauseButton.title = paused ? "Resume (Esc)" : "Pause (Esc)";
  pauseButton.firstElementChild.textContent = paused ? "▶" : "Ⅱ";
  element("name-field").hidden = paused;
  audio.setRunning(mode === "running");
  if (mode === "running") {
    state.cue = "";
    state.bendCue = "";
    canvas.focus({ preventScroll: true });
    announcement.textContent = "Running";
    return;
  }
  prompt.hidden = true;
  element("bend-preview").hidden = true;
  if (paused || mode === "over") {
    element("eyebrow").lastChild.nodeValue = paused ? " RUN PAUSED" : " RUN COMPLETE";
    element("game-title").innerHTML = paused ? "CATCH YOUR<br><em>BREATH.</em>" : "THE TRAIL<br><em>WENT DARK.</em>";
    element("message").textContent = paused
      ? `Your run is paused at ${state.distance} m.`
      : `${state.distance} m · ${state.coins} ${state.coins === 1 ? "coin" : "coins"}. ${reason}`;
    playButton.lastElementChild.textContent = paused ? "Resume running" : "Run again";
    announcement.textContent = element("message").textContent;
    playButton.focus({ preventScroll: true });
    scene.draw(state);
  }
}

function play() {
  if (state.mode === "running") return;
  audio.unlock();
  if (state.mode === "paused") {
    setMode("running");
    return;
  }
  runnerName = nameInput.value.trim();
  nameInput.value = runnerName;
  best = bestFor(runnerName);
  save("dusk-run-player", runnerName);
  displayName();
  resetRun();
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
  recordRun(runnerName, state.distance, state.coins);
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
  const event = encounterCue(segment.encounter, along);
  if (event) {
    cue = event.label;
    arrow = event.icon;
    active = event.active;
  } else if (slope) {
    cue = state.slope === slope ? "SLIDING DOWN" : "STEEP SLOPE · SLIDE";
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
  element("turn-arrow").textContent = arrow;
  element("turn-label").textContent = cue;
  announcement.textContent = cue;
}

function update(dt) {
  state.elapsed += dt;
  const trail = currentTrail();
  const control = updateEncounter(trail.segment.encounter, trail.along, dt, kind => audio.effect(kind));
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
    if (control.speed === 0) state.speed = 0;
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
  updatePrompt(currentTrail());
}

function frame(now) {
  if (lastFrame && state.mode === "running") {
    let remaining = Math.min((now - lastFrame) / 1000, .08);
    const cameraStep = remaining;
    while (remaining > 0 && state.mode === "running") {
      const step = Math.min(remaining, 1 / 120);
      update(step);
      remaining -= step;
    }
    audio.tick();
    scene.draw(state, cameraStep);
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
    if (event.button !== 0) return;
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
pauseButton.addEventListener("click", togglePause);
bindAction("jump", jump);
bindAction("slide", slide, input => slideInputs.delete(input));
bindAction("turn-left", () => steer(-1));
bindAction("turn-right", () => steer(1));
bindAction("trail-action", trailAction);
soundButton.setAttribute("aria-pressed", String(audioEnabled));
audio.setEnabled(audioEnabled);
soundButton.addEventListener("click", () => {
  audioEnabled = !audioEnabled;
  audio.setEnabled(audioEnabled);
  if (audioEnabled) audio.unlock();
  soundButton.setAttribute("aria-pressed", String(audioEnabled));
  save("dusk-run-sound", audioEnabled ? "on" : "off");
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state.mode === "running") togglePause();
});

nameInput.value = runnerName;
displayName();
resetRun();
new ResizeObserver(() => scene.draw(state)).observe(element("stage"));
scene.draw(state);
initCommunity(() => {
  if (state.mode === "running") togglePause();
});
requestAnimationFrame(frame);
