"use strict";

function createEncounter(index) {
  if (index < 3) return null;
  const type = ["rockfall", "goat", "climb", null][(index - 3) % 4];
  return type ? { type, at: 720, phase: "ahead", time: 0, limit: 0, steps: 0 } : null;
}

function encounterCue(event, along) {
  if (!event || event.phase === "done" || along < 190) return null;
  if (event.phase === "resume") return { icon: "▶", label: "TRAIL CLEAR · E TO RUN", active: true };
  if (event.type === "rockfall") {
    return { icon: "▲", label: event.phase === "ahead" ? "ROCKSLIDE AHEAD" : "ROCKSLIDE · WAIT HERE", active: event.phase !== "ahead" };
  }
  if (event.type === "goat") {
    const text = { ahead: "MOUNTAIN GOAT AHEAD", waiting: "GOAT BLOCKS TRAIL · E TO RETREAT", retreat: "BACKING AWAY", crossing: "LET THE GOAT PASS" };
    return { icon: "↶", label: text[event.phase], active: event.phase === "waiting" };
  }
  return { icon: "↑", label: event.phase === "waiting" ? `SCRAMBLE · E TO CLIMB (${event.steps}/3)`
    : event.phase === "climbing" ? "CLIMBING" : "ROCK SCRAMBLE AHEAD", active: event.phase === "waiting" };
}

function actOnEncounter(event, along) {
  if (!event) return;
  if (event.phase === "resume") {
    event.phase = "done";
  } else if (event.phase === "waiting" && event.type === "goat") {
    event.phase = "retreat";
    event.limit = Math.max(280, along - 255);
  } else if (event.phase === "waiting" && event.type === "climb") {
    event.phase = "climbing";
    event.steps += 1;
    event.limit = event.at + event.steps * 62;
  }
}

function updateEncounter(event, along, dt, effect) {
  if (!event || event.phase === "done" || along < 190) return null;
  const line = event.at - (event.type === "climb" ? 0 : 92);
  if (event.phase === "ahead") {
    if (along < line - .01) return { speed: 155 + (line - along) * 1.4, limit: line };
    event.phase = "waiting";
    if (event.type === "rockfall" || event.type === "goat") effect(event.type);
  }
  if (event.phase === "retreat") {
    if (along > event.limit + .01) return { speed: -188, limit: event.limit };
    event.phase = "crossing";
    event.time = 0;
  }
  if (event.phase === "climbing") {
    if (along < event.limit - .01) return { speed: 122, limit: event.limit };
    event.phase = event.steps === 3 ? "resume" : "waiting";
  }
  if ((event.phase === "waiting" && event.type === "rockfall") || event.phase === "crossing") {
    event.time += dt;
    if (event.time >= (event.type === "rockfall" ? 2.15 : 1.65)) event.phase = "resume";
  }
  return { speed: 0, limit: along };
}
