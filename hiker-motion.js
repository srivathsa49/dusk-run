"use strict";

const HIKER_SIZE = [256, 248];
const POSE_SCALE = .43;
const HIKER_POSES = [
  [150, 18, 222, 484], [658, 18, 214, 484], [1164, 20, 218, 480],
  [68, 540, 416, 368], [559, 654, 420, 337], [1185, 519, 174, 485]
];
const HIKER_ACTIONS = [
  { crop: [145, 11, 238, 533], joints: [.18, .48, .70] },
  { crop: [613, 14, 319, 414], joints: [.24, .60, .80] },
  { crop: [1064, 23, 431, 490], joints: [.19, .51, .73] },
  { crop: [49, 598, 461, 414], joints: [.22, .60, .79] },
  { crop: [538, 659, 458, 340], joints: [.28, .75, .89] },
  { crop: [1099, 555, 375, 463], joints: [.20, .50, .73] }
];

class HikerMotion {
  constructor() {
    this.frame = document.createElement("canvas");
    [this.frame.width, this.frame.height] = HIKER_SIZE;
    this.ctx = this.frame.getContext("2d");
  }

  pose(image, crop, joints = [.20, .49, .73], flip = false) {
    return { image, crop, joints, flip };
  }

  runPose(sheet, index) {
    const stride = index % 4;
    return this.pose(sheet, HIKER_POSES[[0, 1, 2, 1][stride]], undefined, stride === 3);
  }

  sample(state, sheet, actions) {
    const cycle = state.gait * 4;
    const stride = Math.floor(cycle);
    const base = this.runPose(sheet, stride);
    const action = index => imageReady(actions) ? this.pose(actions, HIKER_ACTIONS[index].crop, HIKER_ACTIONS[index].joints)
      : this.pose(sheet, HIKER_POSES[index < 3 ? 3 : 4]);
    if (state.encounterMotion === "climbing") {
      return [action(5), action(0), .28 + Math.abs(Math.sin(state.gait * Math.PI * 2)) * .51];
    }
    if (state.height > .05) {
      const tuck = easeBetween(.025, .23, state.jumpAge);
      const reach = easeBetween(-65, -283, state.verticalSpeed);
      if (state.jumpAge < .035) return [base, action(0), easeBetween(0, .035, state.jumpAge)];
      return reach > 0 ? [action(1), action(2), reach] : [action(0), action(1), tuck];
    }
    if (state.sliding) {
      return state.crouch < .56 ? [base, action(3), easeBetween(0, .56, state.crouch)]
        : [action(3), action(4), easeBetween(.56, .98, state.crouch)];
    }
    if (state.crouch > .05) {
      return state.crouch > .48 ? [action(4), action(5), easeBetween(1, .48, state.crouch)]
        : [action(5), base, easeBetween(.48, .05, state.crouch)];
    }
    if (state.impact > .10) return [base, action(5), easeBetween(.10, 1, state.impact) * .68];
    if (state.speed < 24 || state.mode === "ready") {
      const idle = this.pose(sheet, HIKER_POSES[5]);
      return [idle, base, easeBetween(6, 24, state.speed)];
    }
    return [base, this.runPose(sheet, stride + 1), cycle - stride];
  }

  rowPositions(pose) {
    const height = pose.crop[3] * POSE_SCALE;
    const top = HIKER_SIZE[1] - height - 4;
    return [0, ...pose.joints, 1].map(row => top + row * height);
  }

  paintPose(pose, rows, weight) {
    if (weight < .005) return;
    const [x, y, width, height] = pose.crop;
    const naturalRows = [0, ...pose.joints, 1];
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = weight;
    ctx.translate(HIKER_SIZE[0] * .5, 0);
    if (pose.flip) ctx.scale(-1, 1);
    for (let index = 0; index < naturalRows.length - 1; index += 1) {
      const sourceY = y + height * naturalRows[index];
      const sourceHeight = height * (naturalRows[index + 1] - naturalRows[index]);
      ctx.drawImage(pose.image, x, sourceY, width, sourceHeight, -width * POSE_SCALE * .5, rows[index],
        width * POSE_SCALE, rows[index + 1] - rows[index]);
    }
    ctx.restore();
  }

  draw(state, sheet, actions) {
    const [a, b, t] = this.sample(state, sheet, actions);
    const target = this.rowPositions(b);
    const rows = this.rowPositions(a).map((row, index) => Math.round(blendValue(row, target[index], t)));
    this.ctx.clearRect(0, 0, this.frame.width, this.frame.height);
    this.ctx.globalCompositeOperation = "source-over";
    this.paintPose(a, rows, 1 - t);
    this.ctx.globalCompositeOperation = "lighter";
    this.paintPose(b, rows, t);
    return this.frame;
  }
}
