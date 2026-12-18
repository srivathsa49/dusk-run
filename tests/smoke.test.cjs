const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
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

test("shared leaderboard pages all runs and retries keep one copy", async () => {
  const { default: worker } = await import("../leaderboard/worker.mjs");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(fs.readFileSync(path.join(__dirname, "../leaderboard/schema.sql"), "utf8"));
    const env = {
      GAME_ORIGIN: "https://srivathsa49.github.io",
      REQUEST_LIMIT: { limit: async () => ({ success: true }) },
      DB: {
        prepare: query => ({ query, args: [], bind(...args) {
          return { query, args, run: async () => db.prepare(query).run(...args) };
        } }),
        batch: async statements => statements.map(({ query, args }) => {
          const statement = db.prepare(query);
          return query.startsWith("SELECT") ? { results: statement.all(...args) } : statement.run(...args);
        })
      }
    };
    const endpoint = "https://leaderboard.example/scores";
    const runs = Array.from({ length: 17 }, (_, index) => ({
      id: `f0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      ticket: `b0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name: "Wobbly Marmot 34", distance: index * 7, coins: index
    }));
    const start = await worker.fetch(new Request(endpoint + "/start", { method: "POST", headers: { Origin: env.GAME_ORIGIN }, body: "" }), env);
    assert.equal(start.status, 201);
    assert.match((await start.json()).ticket, /^[0-9a-f-]{36}$/);
    const forceStart = db.prepare("INSERT INTO run_starts VALUES (?, ?)");
    for (const run of runs) forceStart.run(run.ticket, Date.now() - 16000);
    const submit = (scores = runs, origin = env.GAME_ORIGIN) => new Request(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ runs: scores })
    });
    assert.equal((await worker.fetch(submit(runs, "https://example.com"), env)).status, 403);
    assert.equal((await (await worker.fetch(submit(), env)).json()).accepted.length, 17);
    assert.equal((await (await worker.fetch(submit(), env)).json()).accepted.length, 17);
    assert.deepEqual((await (await worker.fetch(submit([{...runs[0], distance: 15000}]), env)).json()).accepted, []);
    const tooRecent = (await (await worker.fetch(new Request(endpoint + "/start", {
      method: "POST", headers: { Origin: env.GAME_ORIGIN }
    }), env)).json()).ticket;
    assert.deepEqual((await (await worker.fetch(submit([{...runs[0], ticket: tooRecent, distance: 600}]), env)).json()).accepted, []);
    assert.equal((await worker.fetch(submit(), { ...env, REQUEST_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
    assert.equal((await worker.fetch(new Request(endpoint), { ...env, REQUEST_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
    assert.equal((await worker.fetch(new Request(endpoint, { method: "OPTIONS", headers: { Origin: "https://example.com" } }), env)).status, 403);
    const preflight = await worker.fetch(new Request(endpoint, { method: "OPTIONS", headers: { Origin: env.GAME_ORIGIN } }), env);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), env.GAME_ORIGIN);
    const unavailable = await worker.fetch(new Request(endpoint), { ...env, DB: { batch: async () => { throw new Error("private database error"); }, prepare: env.DB.prepare } });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: "Service temporarily unavailable" });
    const health = await worker.fetch(new Request("https://leaderboard.example/health"), env);
    assert.deepEqual(await health.json(), { status: "ok", version: 1 });
    const first = await (await worker.fetch(new Request(endpoint), env)).json();
    const second = await (await worker.fetch(new Request(endpoint + "?offset=15"), env)).json();
    assert.equal(first.total, 17);
    assert.equal(first.runs[0].distance, 112);
    assert.equal(first.runs[0].id, undefined);
    assert.equal(first.runs.length, 15);
    assert.equal(second.runs.length, 2);
    assert.equal(second.runs[1].distance, 0);
  } finally {
    db.close();
  }
});
