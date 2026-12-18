"use strict";

// The browser and Worker run this same deterministic simulation. Only its input
// bitmask crosses the network; the Worker independently calculates the score.
(function (root) {
  const { makeSections, setupTrail, sectionIndex, trailHeight, LANE_GAP } = root.DuskTrail;
  const { createEncounter, updateEncounter, actOnEncounter } = root.DuskEncounters;
  const { bendNotice, dampValue, CORNER_RADIUS } = root.DuskMovement;
  const START_SPEED = 350, MAX_SPEED = 640, JUMP_SPEED = 352, GRAVITY = 930;
  const MERGE_DISTANCE = 175, SLOPE_NOTICE = 278, CAMP_INTERVAL = 10000;
  const STEP = 1 / 120;
  const INPUT = Object.freeze({ JUMP: 1, SLIDE: 2, LEFT: 4, RIGHT: 8, ACTION: 16, HOLD: 32, RESUME: 64 });

  function create(seed, effect = () => {}) {
    const state = {};
    let held = false;
    function random() {
      // A server-issued seed makes the route deterministic across devices.
      state.seed = (Math.imul(state.seed, 1664525) + 1013904223) >>> 0;
      return state.seed / 4294967296;
    }
    function finish(reason) { state.status = "over"; state.reason = reason; }
    function reachCamp() {
      state.nextCamp = (Math.floor(state.distance / CAMP_INTERVAL) + 1) * CAMP_INTERVAL;
      state.slope = null;
      state.speed = 0;
      const { segment, along } = currentTrail();
      state.campSite = { segment: segment.index, along };
      state.status = "camp";
      held = false;
    }
    function addSegment() {
      const previous = state.segments.at(-1);
      const index = previous ? previous.index + 1 : 0;
      const angle = previous ? previous.angle + previous.turn * Math.PI / 2 : 0;
      // The trail only heads north or across the mountainside, so it never doubles back.
      const turn = index === 0 ? 1 : angle > .5 ? -1 : angle < -.5 ? 1 : random() < .5 ? -1 : 1;
      const length = index === 0 ? 3470 : 3050 + random() * 530;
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

    function resetRun(seed) {
      Object.assign(state, {
        engineVersion: 1, seed: seed >>> 0, tick: 0, status: "running", segments: [], current: 0, progress: 0, distance: 0, coins: 0, speed: START_SPEED,
        elapsed: 0, height: 0, verticalSpeed: 0, slideTime: 0, sliding: false,
        armed: false, cue: "", flash: 0, turnBuffer: 0,
        lane: 0, lateral: 0, lateralVelocity: 0, slope: null, kind: "", footstep: 0,
        gait: 0, crouch: 0, impact: 0, jumpAge: 0, encounterMotion: "", reversing: false, bendCue: "",
        nextCamp: CAMP_INTERVAL, dayStart: 0, campSite: null, dawnElapsed: 0
      });
      held = false;
      for (let index = 0; index < 3; index += 1) addSegment();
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
      if (state.status !== "running" || state.encounterMotion) return;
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
      if (state.status !== "running") return;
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
      effect("turn");
    }

    function jump() {
      if (state.status !== "running" || state.height > 0 || state.sliding || state.encounterMotion || currentTrail().section.kind === "slope") return;
      state.height = .01;
      state.verticalSpeed = JUMP_SPEED;
      state.jumpAge = 0;
      effect("jump");
    }

    function slide() {
      if (state.status !== "running" || state.encounterMotion) return;
      state.slideTime = Math.max(state.slideTime, .64);
      const trail = currentTrail();
      if (trail.slope) state.slope = trail.slope;
      if (state.height > 0) state.verticalSpeed = Math.min(-310, state.verticalSpeed);
    }

    function update(dt) {
      state.elapsed += dt;
      const trail = currentTrail();
      const control = updateEncounter(trail.segment.encounter, trail.along, state.speed, dt, kind => effect(kind));
      if (control?.crash) {
        finish(control.crash);
        return;
      }
      const event = trail.segment.encounter;
      state.encounterMotion = control && event.phase !== "ahead" ? event.phase : "";
      state.reversing = state.encounterMotion === "retreat";
      const downhill = trail.section.kind === "slope";
      if (trail.slope && held) state.slope = trail.slope;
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
      state.distance = distance;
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
      const sliding = state.height === 0 && (state.slideTime > 0 || held || (downhill && state.slope === trail.section));
      if (sliding && !state.sliding) effect("slide");
      state.sliding = sliding;
      if (state.height === 0) state.slideTime = Math.max(0, state.slideTime - dt);
      state.crouch = dampValue(state.crouch, sliding ? 1 : 0, sliding ? 14 : 9, dt);
      state.impact *= Math.exp(-13 * dt);
      if (state.height === 0) {
        if (sliding) {
          state.footstep -= dt;
          if (state.footstep <= 0 && state.speed > 40) {
            state.footstep = .14;
            effect("grit");
          }
        } else {
          const planting = Math.floor(state.gait * 2);
          state.gait += Math.abs(state.progress - previousProgress) / 188 * (state.reversing ? .84 : 1);
          if (Math.floor(state.gait * 2) !== planting) effect("step");
        }
      }
      let segment = state.segments[state.current];
      const end = segment.start + segment.length;
      if (state.turnBuffer && !state.armed && end - state.progress <= turnWindow()) acceptTurn(segment);
      if (state.status !== "running") return;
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
        state.slope = null;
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
        effect("coin");
      }
      const here = currentTrail();
      const clear = here.section.kind === "wide" && here.remaining > 315 && along > 140
        && (!segment.encounter || segment.encounter.phase === "done" || along > segment.encounter.at + 410)
        && segment.obstacles.every(item => Math.abs(item.at - along) > 225);
      if (state.distance >= state.nextCamp && clear && !state.height && !state.sliding && !state.armed && !state.turnBuffer) {
        reachCamp();
        return;
      }

    }

    function step(mask) {
      if (state.status === "over") return false;
      if (state.status === "camp") {
        if (!(mask & INPUT.RESUME)) return false;
        state.status = "running";
        state.dayStart = state.progress;
      }
      held = Boolean(mask & INPUT.HOLD);
      if (mask & INPUT.JUMP) jump();
      if (mask & INPUT.SLIDE) slide();
      if (mask & INPUT.LEFT) steer(-1);
      if (mask & INPUT.RIGHT) steer(1);
      if (mask & INPUT.ACTION) trailAction();
      state.tick += 1;
      if (state.status === "running") update(STEP);
      return true;
    }
    function restore(snapshot) {
      if (snapshot.engineVersion && snapshot.engineVersion !== 1) throw new Error("Unsupported run version");
      Object.assign(state, snapshot);
      if (state.slope) {
        const slope = state.slope;
        state.slope = state.segments[state.current].sections.find(section => section.kind === slope.kind && section.start === slope.start && section.end === slope.end) || null;
      }
      held = false;
    }
    resetRun(seed);
    return { state, step, restore, currentTrail, turnWindow };
  }
  root.DuskEngine = Object.freeze({ create, INPUT, STEP });
})(globalThis);
