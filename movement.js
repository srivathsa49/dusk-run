"use strict";

const CORNER_RADIUS = 116;

function blendValue(a, b, t) {
  return a + (b - a) * t;
}

function easeBetween(start, end, value) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function dampValue(value, target, rate, dt) {
  return blendValue(value, target, 1 - Math.exp(-rate * dt));
}

function bendNotice(speed) {
  return Math.max(1080, speed * 2.55);
}

function trailPose(state, distance, lateral) {
  const segments = state.segments;
  let index = state.current;
  if (distance < segments[index].start && index > 0) index -= 1;
  if (distance >= segments[index].start + segments[index].length && index < segments.length - 1) index += 1;
  const segment = segments[index];
  const along = distance - segment.start;
  let angle = segment.angle;
  let x = segment.origin[0] + Math.sin(angle) * along;
  let z = segment.origin[1] + Math.cos(angle) * along;
  const before = along < CORNER_RADIUS ? segments[index - 1] : segment;
  const after = before === segment ? segments[index + 1] : segment;
  if (before && after) {
    const radius = before.cornerRadius ?? CORNER_RADIUS;
    const t = (distance - after.start + radius) / (radius * 2);
    const committed = before.index < segments[state.current].index || (before === segments[state.current] && state.armed);
    if (committed && t > 0 && t < 1) {
      const entry = Math.sin(before.angle);
      const entryZ = Math.cos(before.angle);
      const exit = Math.sin(after.angle);
      const exitZ = Math.cos(after.angle);
      x = after.origin[0] + radius * (exit * t * t - entry * (1 - t) ** 2);
      z = after.origin[1] + radius * (exitZ * t * t - entryZ * (1 - t) ** 2);
      angle = Math.atan2(blendValue(entry, exit, t), blendValue(entryZ, exitZ, t));
    }
  }
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return { x: x + cos*lateral, y: trailHeight(segment, along), z: z - sin*lateral, sin, cos, angle };
}

function viewpointBeat(state) {
  if (state.encounterMotion) return .95;
  if (state.height > .05) return 1;
  if (state.sliding || state.crouch > .44) return .9;
  const segment = state.segments[state.current];
  const along = state.progress - segment.start;
  let beat = state.impact * .55;
  for (const obstacle of segment.obstacles) {
    if (obstacle.type === "boulder" || obstacle.lane !== state.lane) continue;
    const remaining = obstacle.at - along;
    beat = Math.max(beat, easeBetween(245, 95, remaining) * easeBetween(-90, -14, remaining) * .75);
  }
  return beat;
}

class TrailCamera {
  reset() {
    this.view = null;
  }

  follow(state, dt, softMotion, touchDisplay = false) {
    const progress = state.progress;
    const lateral = state.lateral;
    const body = trailPose(state, progress, lateral);
    const close = easeBetween(2550, 6700, progress);
    const beat = close > 0 ? viewpointBeat(state) : 0;
    const eyeGoal = close * (1 - beat * .96);
    const eye = this.view ? dampValue(this.view.eye, eyeGoal, beat > .35 ? 12.5 : 3.9, dt) : eyeGoal;
    const introduction = 1 - easeBetween(25, 1900, progress);
    const distance = blendValue(223 + introduction * 129, -6, eye);
    const laneFollow = blendValue(.64, 1, eye);
    const behind = trailPose(state, progress - distance, lateral * laneFollow);
    const segment = state.segments[state.current];
    const ahead = progress + blendValue(76, 33, eye);
    const look = trailPose(state, state.armed ? ahead : Math.min(ahead, segment.start + segment.length - 1), lateral * laneFollow);
    const jumpLift = state.height * blendValue(.28, .97, eye);
    const bob = Math.cos(state.gait * Math.PI * 4) * blendValue(.96, 1.9, eye)
      * easeBetween(20, 175, state.speed) * (softMotion ? .27 : 1);
    const targetGround = blendValue(behind.y, body.y, .72 + eye * .28);
    const height = targetGround + blendValue(143 + introduction * 27, 79, eye)
      + jumpLift + bob - state.crouch * blendValue(11, 26, eye) - state.impact * blendValue(3, 6, eye);
    const remaining = segment.start + segment.length - progress;
    const outbound = state.segments[state.current + 1];
    const preview = outbound && !state.encounterMotion
      ? easeBetween(bendNotice(state.speed), 270, remaining) * easeBetween(.17, .83, eye) : 0;
    const travelBearing = Math.atan2(look.x - behind.x, look.z - behind.z);
    let bearing = travelBearing;
    if (preview > 0) {
      const exit = trailPose(state, outbound.start + 295, 0);
      const exitAngle = Math.atan2(exit.x - behind.x, exit.z - behind.z);
      const delta = Math.atan2(Math.sin(exitAngle - travelBearing), Math.cos(exitAngle - travelBearing));
      bearing += Math.max(-.68, Math.min(.68, delta)) * preview * .85;
    }
    const aheadGrade = (look.y - body.y) / 150;
    const pitch = blendValue(.233, .184, eye) - aheadGrade * .51;
    const curve = look.angle - body.angle;
    const twist = Math.max(-1, Math.min(1, curve * 2.55));
    const side = Math.max(-1, Math.min(1, state.lateralVelocity / 850));
    const roll = (twist * .088 + side * .053 + segment.turn * preview * .036) * (softMotion ? .18 : touchDisplay ? .65 : 1);
    const target = { x: behind.x, y: height, z: behind.z, yaw: bearing, pitch, roll, eye, preview };
    if (!this.view) {
      this.view = target;
      return target;
    }
    const previous = this.view;
    const followRate = blendValue(10.4, 23, eye);
    this.view = {
      x: dampValue(previous.x, target.x, followRate, dt),
      y: dampValue(previous.y, target.y, 10, dt),
      z: dampValue(previous.z, target.z, followRate, dt),
      yaw: dampValue(previous.yaw, target.yaw, 13.2, dt),
      pitch: dampValue(previous.pitch, target.pitch, 7, dt),
      roll: dampValue(previous.roll, target.roll, 7.2, dt),
      eye,
      preview: dampValue(previous.preview, preview, 5, dt)
    };
    return this.view;
  }
}

globalThis.DuskMovement = { bendNotice, dampValue, CORNER_RADIUS };
