const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createTestDatabase } = require("../scripts/worker-test-db.cjs");
const vm = require("node:vm");
const qrCode = require("../vendor/qrcode.js");

const context = vm.createContext({});
for (const name of ["trail", "encounters", "checkpoints", "movement", "config", "community", "touch-controls"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", `${name}.js`), "utf8"), context);
}
const evaluate = script => vm.runInContext(script, context);

test("the touch hazard button offers only actions that are ready", () => {
  const labels = evaluate(`(() => {
    const event = createEncounter(4);
    const labels = [encounterActionLabel(event)];
    event.warned = true;
    labels.push(encounterActionLabel(event));
    actOnEncounter(event, 200);
    labels.push(encounterActionLabel(event));
    updateEncounter(event, 270, 0, .01, () => {});
    labels.push(encounterActionLabel(event));
    actOnEncounter(event, 270);
    labels.push(encounterActionLabel(event));
    event.phase = "resume";
    labels.push(encounterActionLabel(event));
    return labels;
  })()`);
  assert.deepEqual(Array.from(labels), ["", "Brake", "", "Back away", "", "Keep running"]);
});

test("local music follows run state and advances a playlist without sending files", () => {
  const revoked = [];
  class FakeAudio {
    handlers = {};
    paused = true;
    addEventListener(type, handler) { this.handlers[type] = handler; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute() { this.src = ""; }
  }
  const harness = vm.createContext({
    Audio: FakeAudio,
    URL: { createObjectURL: file => `blob:${file.name}`, revokeObjectURL: url => revoked.push(url) }
  });
  const local = vm.runInContext(fs.readFileSync(path.join(__dirname, "../audio.js"), "utf8") + "\nnew LocalSoundtrack({})", harness);
  local.setFiles([{name:"first.mp3"}, {name:"second.mp3"}]);
  assert.equal(local.player.src, "blob:first.mp3");
  assert.equal(local.player.paused, true);
  local.setRunning(true);
  local.player.handlers.ended();
  assert.equal(local.player.src, "blob:second.mp3");
  assert.equal(local.player.paused, false);
  assert.deepEqual(revoked, ["blob:first.mp3"]);
  local.setRunning(false);
  assert.equal(local.player.paused, true);
});

test("touch swipes fire once, short taps fire separately, and cancellation releases slides", () => {
  const handlers = {};
  const canvas = { addEventListener: (name, action) => { handlers[name] = action; }, setPointerCapture() {} };
  const actions = [];
  const perform = Object.fromEntries(["left", "right", "jump", "slide", "tap"].map(key => [key, () => actions.push(key)]));
  let running = false;
  const bind = evaluate("bindTrailSwipes");
  const reset = bind(canvas, () => running, perform, key => actions.push(key));
  let timeStamp = 0;
  const touch = (name, x, y, id = 1, type = "touch") => handlers[name]({
    pointerId: id, clientX: x, clientY: y, pointerType: type, isPrimary: id === 1, timeStamp: timeStamp += 50
  });
  touch("pointerdown", 50, 50);
  touch("pointerup", 100, 50);
  assert.deepEqual(actions, []);
  running = true;
  touch("pointerdown", 50, 50);
  touch("pointermove", 80, 80);
  touch("pointermove", 100, 50, 2);
  assert.deepEqual(actions, []);
  touch("pointermove", 50, 84);
  touch("pointermove", 50, 115);
  touch("pointercancel", 50, 115);
  touch("lostpointercapture", 50, 115);
  assert.deepEqual(actions, ["slide", "trail-swipe"]);
  touch("pointerdown", 60, 60);
  touch("pointerup", 28, 62);
  assert.deepEqual(actions.slice(-2), ["left", "trail-swipe"]);
  touch("pointerdown", 60, 60);
  reset();
  touch("pointerup", 61, 25);
  assert.ok(!actions.includes("jump"));
  touch("pointerdown", 60, 60);
  touch("pointerup", 62, 59);
  assert.deepEqual(actions.slice(-2), ["tap", "trail-swipe"]);
});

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
    const warning = updateEncounter(lethal, 150, 430, .1, () => {});
    const grace = updateEncounter(lethal, 834, 430, 1, () => {}).crash;
    const crash = updateEncounter(lethal, 834, 430, 1.1, () => {}).crash;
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
    return { warning, grace, crash, brake, wait, rockReady, retreat, goatReady, location, climbReady: climb.phase,
      elevationGain: trailHeight(trail, location) - trailHeight(trail, climb.at), sounds: sounds.join(",") };
  })()`);
  assert.equal(summary.wait.speed, 0);
  assert.equal(summary.warning.speed, 285);
  assert.equal(summary.grace, undefined);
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

test("leaderboard preserves repeated names and assigns anonymous aliases", () => {
  const storage = new Map();
  context.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  evaluate('recordRun("Hiker", 100, 10); recordRun("hiker", 90, 35); recordRun("Hiker", 100, 15); recordRun("Scout", 150, 5); recordRun("", 5, 0);');
  const ranked = JSON.parse(evaluate("JSON.stringify(rankScores(localScores()))"));
  assert.deepEqual(ranked.slice(0,4).map(row => [row.name, row.distance, row.coins]), [["Scout", 150, 5], ["Hiker", 100, 15], ["Hiker", 100, 10], ["hiker", 90, 35]]);
  assert.match(ranked[4].name, /^[A-Za-z]+ [A-Za-z]+ \d{2}$/);
  assert.equal(new Set(ranked.map(row => row.id)).size, 5);
  const code = qrCode(0, "M");
  const url = evaluate("DUSK_CONFIG.publicUrl");
  code.addData(url, "Byte");
  code.make();
  assert.match(url, /^https:\/\/[^/]+\/dusk-run\/$/);
  assert.ok(code.getModuleCount() >= 29);
  assert.equal(code.isDark(0, 0), true);
});

test("shared simulation survives lane changes, jumps, slopes and turns across saved chunks", () => {
  const browser = vm.createContext({});
  for (const name of ["encounters", "trail", "movement", "runner-engine"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", `${name}.js`), "utf8"), browser);
  }
  const { create, INPUT } = vm.runInContext("DuskEngine", browser);
  const original = create(12345);
  let restored = create(12345);
  let steered = false, jumped = false, turned = false;
  for (let tick = 0; tick < 2000 && original.state.segments[original.state.current].index === 0; tick++) {
    const { along, segment } = original.currentTrail();
    let mask = 0;
    if (!steered && along >= 380) { mask |= INPUT.LEFT; steered = true; }
    if (!jumped && along >= 1230) { mask |= INPUT.JUMP; jumped = true; }
    if (along >= 2050 && along < 2650) mask |= INPUT.HOLD;
    if (!turned && segment.length - along < 600) { mask |= INPUT.RIGHT; turned = true; }
    assert.equal(original.step(mask), true);
    assert.equal(restored.step(mask), true);
    if (tick % 120 === 0) {
      const snapshot = JSON.parse(JSON.stringify(restored.state));
      restored = create(0);
      restored.restore(snapshot);
    }
    assert.equal(restored.state.distance, original.state.distance);
    assert.equal(restored.state.coins, original.state.coins);
    assert.equal(restored.state.status, original.state.status);
  }
  assert.equal(original.state.status, "running");
  assert.equal(original.state.segments[original.state.current].index, 1);
  assert.ok(original.state.coins > 0);
});

test("verified score replay, account login, and cross-device save", async () => {
  const { default: worker } = await import("../leaderboard/worker.mjs");
  const { db, env } = createTestDatabase();
  try {
    const api = "https://leaderboard.example";
    const post = (route, body, token = null, origin = env.GAME_ORIGIN) => worker.fetch(new Request(api + route, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body)
    }), env);
    const accessCode = randomBytes(32).toString("hex");
    const registration = { handle: "hiker_1", name: "Hiker", accessCode };
    const register = await post("/account/register", registration);
    assert.equal(register.status, 201);
    const account = await register.json();
    assert.notEqual(db.prepare("SELECT access_hash FROM players").get().access_hash, accessCode);
    assert.equal((await post("/account/register", registration)).status, 200);
    assert.equal((await post("/account/register", { ...registration, accessCode: randomBytes(32).toString("hex") })).status, 409);
    assert.equal((await post("/account/login", { handle: "hiker_1", accessCode: "0".repeat(64) })).status, 401);
    const login = await (await post("/account/login", { handle: "hiker_1", accessCode })).json();
    assert.notEqual(login.token, account.token);
    const stranger = await (await post("/account/register", { handle: "other_player", name: "Other", accessCode: randomBytes(32).toString("hex") })).json();
    const start = await (await post("/runs/start", { name: "Ignored" }, account.token)).json();
    assert.equal(start.name, "Hiker");
    const { create } = globalThis.DuskEngine;
    const engine = create(start.seed);
    const firstInputs = Array(120).fill(0);
    firstInputs.forEach(mask => engine.step(mask));
    const chunk = { id: start.id, tick: 0, inputs: firstInputs, distance: 999999, coins: 999999 };
    assert.equal((await post("/runs/advance", chunk)).status, 403);
    assert.equal((await post("/runs/advance", chunk, stranger.token)).status, 403);
    assert.equal((await (await post("/account/resume", {}, stranger.token)).json()).run, null);
    assert.equal((await post("/runs/advance", { ...chunk, inputs: [128] }, account.token)).status, 400);
    const advanced = await (await post("/runs/advance", chunk, account.token)).json();
    assert.equal(advanced.distance, engine.state.distance);
    assert.equal(advanced.coins, engine.state.coins);
    assert.deepEqual(await (await post("/runs/advance", chunk, account.token)).json(), advanced);
    assert.equal((await post("/runs/advance", { ...chunk, inputs: [1] }, account.token)).status, 409);
    const saved = await (await post("/account/resume", {}, login.token)).json();
    assert.equal(saved.run.tick, 120);
    assert.equal(saved.run.state.distance, engine.state.distance);
    const restored = create(0);
    restored.restore(saved.run.state);
    db.prepare("UPDATE verified_runs SET started=? WHERE id=?").run(Date.now()-60000, start.id);
    const finishInputs = [];
    while (engine.state.status === "running") { engine.step(0); restored.step(0); finishInputs.push(0); }
    assert.equal(restored.state.distance, engine.state.distance);
    assert.equal(restored.state.coins, engine.state.coins);
    assert.equal(engine.state.status, "over");
    const finish = await (await post("/runs/advance", { id: start.id, tick: 120, inputs: finishInputs }, login.token)).json();
    assert.equal(finish.status, "over");
    assert.equal(finish.distance, engine.state.distance);
    assert.equal(finish.coins, engine.state.coins);
    assert.equal((await post("/runs/advance", { id: start.id, tick: finish.tick, inputs: [0] }, login.token)).status, 409);
    assert.equal((await (await post("/account/resume", {}, login.token)).json()).run, null);
    assert.equal((await post("/scores", { runs: [{ distance: 999999, coins: 999999 }] })).status, 410);
    db.prepare("INSERT INTO runs VALUES (?,?,?,?,?)").run("historical", "Historic", 9999, 999, 1);
    const board = await (await worker.fetch(new Request(api + "/scores"), env)).json();
    assert.equal(board.total, 1);
    assert.deepEqual(board.runs, [{ name: "Hiker", distance: finish.distance, coins: finish.coins }]);
    const historical = await (await worker.fetch(new Request(api + "/scores?legacy=1"), env)).json();
    assert.equal(historical.runs[0].name, "Historic");
    assert.equal((await post("/account/logout", {}, login.token)).status, 200);
    assert.equal((await post("/account/resume", {}, login.token)).status, 401);
    const firstSave = await (await post("/runs/start", { name: "Ignored" }, account.token)).json();
    const newSave = await (await post("/runs/start", { name: "Ignored" }, account.token)).json();
    assert.equal((await post("/runs/advance", { id: firstSave.id, tick: 0, inputs: [0] }, account.token)).status, 409);
    assert.equal((await (await post("/account/resume", {}, account.token)).json()).run.id, newSave.id);
    const campState = create(newSave.seed).state;
    campState.status = "camp";
    campState.speed = 0;
    campState.coins = 8;
    db.prepare("UPDATE verified_runs SET state=?, status='camp', coins=8 WHERE id=?").run(JSON.stringify(campState), newSave.id);
    assert.equal((await post("/runs/advance", { id: newSave.id, tick: 0, inputs: [0] }, account.token)).status, 400);
    const resumedCamp = await (await post("/runs/advance", { id: newSave.id, tick: 0, inputs: [64] }, account.token)).json();
    assert.equal(resumedCamp.status, "running");
    assert.equal(resumedCamp.coins, 8);
    assert.equal((await post("/runs/start", { name: "Wrong origin" }, null, "https://example.com")).status, 403);
    const guest = await (await post("/runs/start", { name: "Guest" })).json();
    assert.equal((await post("/runs/advance", { id: guest.id, tick: 0, inputs: [0], ticket: "0".repeat(64) })).status, 403);
    assert.equal((await post("/runs/advance", { id: guest.id, tick: 0, inputs: [0], ticket: guest.ticket })).status, 200);
    const guestEngine = create(guest.seed);
    guestEngine.step(0);
    const guestInputs = [];
    while (guestEngine.state.status === "running") { guestEngine.step(0); guestInputs.push(0); }
    db.prepare("UPDATE verified_runs SET started=? WHERE id=?").run(Date.now() - 60000, guest.id);
    const guestFinish = await post("/runs/advance", { id: guest.id, tick: 1, inputs: guestInputs, ticket: guest.ticket });
    assert.equal(guestFinish.status, 200);
    const shared = await (await worker.fetch(new Request(api + "/scores"), env)).json();
    assert.equal(shared.total, 2);
    assert.deepEqual(new Set(shared.runs.map(row => row.name)), new Set(["Hiker", "Guest"]));
    const denied = { ...env, REQUEST_LIMIT: { limit: async () => ({ success: false }) } };
    assert.equal((await worker.fetch(new Request(api + "/scores"), denied)).status, 429);
    const preflight = await worker.fetch(new Request(api + "/runs/advance", { method: "OPTIONS", headers: { Origin: env.GAME_ORIGIN } }), env);
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
    assert.equal((await worker.fetch(new Request(api + "/scores", { method: "OPTIONS", headers: { Origin: "https://example.com" } }), env)).status, 403);
    const health = await worker.fetch(new Request(api + "/health"), env);
    assert.deepEqual(await health.json(), { status: "ok", version: 2 });
    const unavailable = await worker.fetch(new Request(api + "/scores"), { ...env, DB: { batch: async () => { throw new Error("private database error"); }, prepare: env.DB.prepare } });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: "Service temporarily unavailable" });
  } finally { db.close(); }
});
