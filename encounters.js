"use strict";

const ENCOUNTER_NOTICE = 105;
const CLIMB_NOTICE = 190;
const HAZARD_SPEED = 285;
const MIN_REACTION = 2.1;
const CLIMB_STEPS = 4;
const CLIMB_STRIDE = 82;

function createEncounter(index) {
  if (index < 3) return null;
  const type = ["rockfall", "goat", "climb", null][(index - 3) % 4];
  return type ? { type, at: type === "climb" ? 720 : 910, phase: "ahead", time: 0, age: 0, limit: 0, steps: 0, warned: false } : null;
}

function encounterCue(event, along) {
  if (!event || event.phase === "done" || (event.phase === "ahead" && !event.warned)) return null;
  if (event.phase === "resume") return { icon: "▶", label: "TRAIL CLEAR · E TO RUN", active: true };
  if (event.type === "rockfall") {
    return { icon: "⚠", label: event.phase === "ahead" || event.phase === "braking" ? "ROCKSLIDE · E TO BRAKE" : "WAIT FOR THE ROCKS", active: true };
  }
  if (event.type === "goat") {
    const text = { ahead: "GOAT AHEAD · E TO BRAKE", braking: "SLOW DOWN", waiting: "E TO RETREAT", retreat: "BACKING AWAY", crossing: "LET THE GOAT PASS" };
    return { icon: "⚠", label: text[event.phase], active: event.phase !== "crossing" };
  }
  return { icon: "↑", label: event.phase === "waiting" ? `E TO CLIMB (${event.steps}/${CLIMB_STEPS})`
    : event.phase === "climbing" ? "CLIMBING" : "ROCK SCRAMBLE AHEAD", active: event.phase === "waiting" };
}

function encounterActionLabel(event) {
  if (!event || !event.warned) return "";
  if (event.phase === "resume") return "Keep running";
  if (event.phase === "ahead" && event.type !== "climb") return "Brake";
  if (event.phase === "waiting" && event.type === "goat") return "Back away";
  if (event.phase === "waiting" && event.type === "climb") return "Climb";
  return "";
}

function actOnEncounter(event, along) {
  if (!event) return;
  if (event.phase === "resume") {
    event.phase = "done";
  } else if (event.phase === "ahead" && event.type !== "climb" && event.warned && along >= ENCOUNTER_NOTICE) {
    event.phase = "braking";
  } else if (event.phase === "waiting" && event.type === "goat") {
    event.phase = "retreat";
    event.limit = Math.max(42, along - 255);
  } else if (event.phase === "waiting" && event.type === "climb") {
    event.phase = "climbing";
    event.steps += 1;
    event.limit = event.at + event.steps * CLIMB_STRIDE;
  }
}

function updateEncounter(event, along, speed, dt, effect) {
  if (!event || event.phase === "done") return null;
  const dangerous = event.type !== "climb";
  const line = event.at - (dangerous ? 76 : 0);
  if (event.phase === "ahead" && along < (dangerous ? ENCOUNTER_NOTICE : CLIMB_NOTICE)) {
    return dangerous ? { speed: HAZARD_SPEED, limit: line - 1 } : null;
  }
  event.age += dt;
  if (!event.warned) {
    event.warned = true;
    if (dangerous) effect(event.type);
  }
  if (dangerous && (event.phase === "ahead" || event.phase === "braking") && along >= line && event.age >= MIN_REACTION) {
    return { crash: event.type === "rockfall" ? "Caught in the rockslide." : "The goat charged." };
  }
  if (event.phase === "ahead") {
    if (dangerous) return { speed: HAZARD_SPEED, limit: event.age < MIN_REACTION ? line - 1 : Infinity };
    if (along < line - .01) return { speed: 155 + (line - along) * 1.4, limit: line };
    event.phase = "waiting";
  }
  if (event.phase === "braking") {
    if (speed > 16) return { speed: 0, limit: event.age < MIN_REACTION ? line - 1 : Infinity, braking: true };
    event.phase = "waiting";
    event.time = 0;
  }
  if (event.phase === "retreat") {
    if (along > event.limit + .01) return { speed: -188, limit: event.limit };
    event.phase = "crossing";
    event.time = 0;
  }
  if (event.phase === "climbing") {
    if (along < event.limit - .01) return { speed: 122, limit: event.limit };
    event.phase = event.steps === CLIMB_STEPS ? "resume" : "waiting";
  }
  if ((event.phase === "waiting" && event.type === "rockfall") || event.phase === "crossing") {
    event.time += dt;
    if (event.time >= (event.type === "rockfall" ? 2.15 : 1.65)) event.phase = "resume";
  }
  return { speed: 0, limit: along };
}

globalThis.DuskEncounters = { createEncounter, updateEncounter, actOnEncounter, CLIMB_STEPS, CLIMB_STRIDE };
