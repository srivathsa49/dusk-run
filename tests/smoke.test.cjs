const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const qrCode = require("../vendor/qrcode.js");

const context = vm.createContext({});
for (const name of ["trail", "encounters", "checkpoints", "movement", "config", "community"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", `${name}.js`), "utf8"), context);
}
const evaluate = script => vm.runInContext(script, context);

test("first-person camera looks toward either exit before the turn is queued", () => {
  for (const turn of [-1, 1]) {
    const sample = evaluate(`(() => {
      const before = { index: 3, start: 10000, length: 3300, origin: [0, 0], angle: 0, turn: ${turn}, obstacles: [] };
      before.sections = makeSections(before.index, before.length, 0);
      const after = { index: 4, start: 13300, length: 3300, origin: [0, 3300], angle: before.turn * Math.PI / 2, obstacles: [] };
      after.sections = makeSections(after.index, after.length, trailHeight(before, before.length));
      const player = { segments: [before, after], current: 0, progress: 12950, lateral: 0, speed: 425,
        height: 0, crouch: 0, gait: 0, impact: 0, lateralVelocity: 0, lane: 0, armed: false };
      const camera = new TrailCamera();
      return { ...camera.follow(player, 1/60, false), notice: bendNotice(player.speed) };
    })()`);
    assert.equal(Math.sign(sample.yaw), turn);
    assert.ok(Math.abs(sample.yaw) >= .2 && Math.abs(sample.yaw) <= .7);
    assert.ok(sample.notice >= 1080 && sample.eye > .95);
  }
});

test("late events stop, retreat, and climb without crossing their control limits", () => {
  const summary = evaluate(`(() => {
    const rock = createEncounter(3);
    const sounds = [];
    const lethal = createEncounter(3);
    const crash = updateEncounter(lethal, 650, 430, .1, () => {}).crash;
    updateEncounter(rock, 260, 430, .1, kind => sounds.push(kind));
    actOnEncounter(rock, 310);
    const brake = updateEncounter(rock, 310, 430, .1, () => {});
    const wait = updateEncounter(rock, 370, 0, .1, () => {});
    updateEncounter(rock, 370, 2, 2.2, () => {});
    const rockReady = rock.phase;
    actOnEncounter(rock, 370);
    const goat = createEncounter(4);
    updateEncounter(goat, 260, 420, .1, kind => sounds.push(kind));
    actOnEncounter(goat, 380);
    updateEncounter(goat, 440, 0, .1, () => {});
    actOnEncounter(goat, 440);
    const retreat = updateEncounter(goat, 440, 0, .1, () => {});
    updateEncounter(goat, retreat.limit, 0, 1.7, () => {});
    const goatReady = goat.phase;
    actOnEncounter(goat, retreat.limit);
    const climb = createEncounter(5);
    let location = climb.at;
    updateEncounter(climb, location, 0, .1, () => {});
    for (let step = 0; step < CLIMB_STEPS; step++) {
      actOnEncounter(climb, location);
      location = updateEncounter(climb, location, 0, .1, () => {}).limit;
      updateEncounter(climb, location, 0, .1, () => {});
    }
    const trail = { sections: makeSections(5, 3200, 0, climb) };
    return { crash, brake, wait, rockReady, retreat, goatReady, location, climbReady: climb.phase,
      elevationGain: trailHeight(trail, location) - trailHeight(trail, climb.at), sounds: sounds.join(",") };
  })()`);
  assert.equal(summary.wait.speed, 0);
  assert.equal(summary.brake.braking, true);
  assert.match(summary.crash, /rockslide/);
  assert.equal(summary.rockReady, "resume");
  assert.equal(summary.retreat.speed, -188);
  assert.equal(summary.retreat.limit, 185);
  assert.equal(summary.goatReady, "resume");
  assert.equal(summary.location, 1048);
  assert.equal(summary.climbReady, "resume");
  assert.ok(summary.elevationGain > 200);
  assert.equal(summary.sounds, "rockfall,goat");
});

test("ten-kilometer camp labels, overnight lighting, and stored routes", () => {
  assert.equal(evaluate("campDistanceLabel(0, CAMP_INTERVAL)"), "10.00 km");
  assert.equal(evaluate("campDistanceLabel(9703, CAMP_INTERVAL)"), "297 m");
  assert.equal(evaluate("campDistanceLabel(10000, CAMP_INTERVAL)"), "CLEARING AHEAD");
  assert.ok(evaluate("trailNight(510000, 0) > trailNight(70000, 0)"));
  assert.ok(evaluate("trailNight(520200, 520200) < trailNight(0, 0)"));
  assert.equal(evaluate('loadCheckpoint("{broken")'), null);
  assert.equal(evaluate(`loadCheckpoint(JSON.stringify({ version: 1, name: "Hiker", run: {
    current: 0, progress: 520520, distance: 10010, nextCamp: 20000, segments: [{ sections: [{ kind: "wide" }] }]
  } })).run.nextCamp`), 20000);
});

test("leaderboard keeps the strongest result per name and QR encodes the public URL", () => {
  const storage = new Map();
  context.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  evaluate('recordRun("Hiker", 100, 10); recordRun("hiker", 90, 35); recordRun("Hiker", 100, 15); recordRun("Scout", 150, 5);');
  const ranked = JSON.parse(evaluate("JSON.stringify(localScores())"));
  assert.deepEqual(ranked.map(row => [row.name, row.distance, row.coins]), [["Scout", 150, 5], ["Hiker", 100, 15]]);
  const code = qrCode(0, "M");
  const url = evaluate("DUSK_CONFIG.publicUrl");
  code.addData(url, "Byte");
  code.make();
  assert.match(url, /^https:\/\/[^/]+\/dusk-run\/$/);
  assert.ok(code.getModuleCount() >= 29);
  assert.equal(code.isDark(0, 0), true);
});
