import '../encounters.js';
import '../trail.js';
import '../movement.js';
import '../runner-engine.js';

const { create, INPUT } = globalThis.DuskEngine;
const MAX_CHUNK = 360;
const DAY = 86400000;
const SESSION_LIFETIME = DAY;
const GUEST_LIFETIME = 30 * DAY;
const SECRET = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9-]{36}$/;
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 20 && !/[\p{C}<>]/u.test(name) && name === name.trim();
const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
async function hash(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}
const query = (env, sql, ...args) => env.DB.prepare(sql).bind(...args);
const first = async (env, sql, ...args) => (await env.DB.batch([query(env, sql, ...args)]))[0].results[0] || null;
const changes = result => result.meta?.changes ?? result.changes;

async function readJson(request) {
  if (!request.body || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) { await reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
    const data = JSON.parse(text + decoder.decode());
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
  finally { reader.releaseLock(); }
}

async function session(env, request) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return null;
  const digest = await hash(token);
  const player = await first(env, 'SELECT p.id, p.name, p.handle FROM player_sessions s JOIN players p ON p.id=s.player_id WHERE s.token_hash=? AND s.expires>?', digest, Date.now());
  return player && { ...player, digest };
}

async function issueSession(env, player) {
  const token = randomSecret();
  await query(env, 'INSERT INTO player_sessions (token_hash, player_id, expires) VALUES (?, ?, ?)', await hash(token), player.id, Date.now() + SESSION_LIFETIME).run();
  return { token, player: { name: player.name, handle: player.handle } };
}

function summary(row) {
  return { id: row.id, tick: row.tick, status: row.status, distance: row.distance, coins: row.coins };
}

async function account(env, request, route, data, respond) {
  if (route === '/account/register') {
    const name = data.name;
    const handle = typeof data.handle === 'string' ? data.handle.toLowerCase() : '';
    if (!validName(name) || !/^[a-z0-9_]{3,24}$/.test(handle) || typeof data.accessCode !== 'string' || !SECRET.test(data.accessCode)) return respond({ error: 'Use a valid username, runner name and generated access code.' }, 400);
    const digest = await hash(data.accessCode);
    const player = { id: crypto.randomUUID(), name, handle };
    const result = await query(env, 'INSERT INTO players (id,handle,name,access_hash,created) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', player.id, handle, name, digest, Date.now()).run();
    // A retry after a lost response can recover the same account using the same code.
    if (!changes(result)) {
      const existing = await first(env, 'SELECT id,name,handle FROM players WHERE handle=? AND access_hash=?', handle, digest);
      if (!existing) return respond({ error: 'Username unavailable.' }, 409);
      return respond(await issueSession(env, existing));
    }
    return respond(await issueSession(env, player), 201);
  }
  if (route === '/account/login') {
    const handle = typeof data.handle === 'string' ? data.handle.toLowerCase() : '';
    if (!/^[a-z0-9_]{3,24}$/.test(handle) || typeof data.accessCode !== 'string' || !SECRET.test(data.accessCode)) return respond({ error: 'Invalid username or access code.' }, 401);
    const player = await first(env, 'SELECT id,name,handle FROM players WHERE handle=? AND access_hash=?', handle, await hash(data.accessCode));
    if (!player) return respond({ error: 'Invalid username or access code.' }, 401);
    return respond(await issueSession(env, player));
  }
  const player = await session(env, request);
  if (!player) return respond({ error: 'Sign in again.' }, 401);
  if (route === '/account/logout') {
    await query(env, 'DELETE FROM player_sessions WHERE token_hash=?', player.digest).run();
    return respond({ ok: true });
  }
  if (route === '/account/resume') {
    const row = await first(env, "SELECT id,tick,status,distance,coins,state,name FROM verified_runs WHERE player_id=? AND status IN ('running','camp') ORDER BY updated DESC LIMIT 1", player.id);
    return respond({ player: { name: player.name, handle: player.handle }, run: row ? { ...summary(row), name: row.name, state: JSON.parse(row.state) } : null });
  }
  return respond({ error: 'Not found' }, 404);
}

async function startRun(env, request, data, respond) {
  const player = await session(env, request);
  if (request.headers.has('Authorization') && !player) return respond({ error: 'Sign in again.' }, 401);
  const name = player?.name || data.name;
  if (!validName(name)) return respond({ error: 'Invalid runner name.' }, 400);
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const ticket = randomSecret();
  const id = crypto.randomUUID();
  const now = Date.now();
  const state = create(seed).state;
  const insert = query(env, 'INSERT INTO verified_runs (id,ticket_hash,player_id,name,tick,state,status,started,updated) VALUES (?,?,?,?,0,?,?,?,?)', id, await hash(ticket), player?.id ?? null, name, JSON.stringify(state), 'running', now, now);
  if (player) {
    await env.DB.batch([
      query(env, "UPDATE verified_runs SET status='abandoned', updated=? WHERE player_id=? AND status IN ('running','camp')", now, player.id), insert
    ]);
  } else await insert.run();
  return respond({ id, ticket, seed, name }, 201);
}

async function advanceRun(env, request, data, respond) {
  const { id, tick, inputs } = data;
  if (typeof id !== 'string' || !ID.test(id) || !Number.isSafeInteger(tick) || tick < 0 || !Array.isArray(inputs) || inputs.length < 1 || inputs.length > MAX_CHUNK || inputs.some(mask => !Number.isInteger(mask) || mask < 0 || mask > 127)) return respond({ error: 'Invalid input chunk.' }, 400);
  const row = await first(env, 'SELECT * FROM verified_runs WHERE id=?', id);
  if (!row) return respond({ error: 'Run unavailable.' }, 404);
  if (row.player_id) {
    const player = await session(env, request);
    if (player?.id !== row.player_id) return respond({ error: 'Run unavailable.' }, 403);
  } else if (typeof data.ticket !== 'string' || !SECRET.test(data.ticket) || await hash(data.ticket) !== row.ticket_hash) return respond({ error: 'Run unavailable.' }, 403);
  const chunkHash = await hash(JSON.stringify([tick, inputs]));
  if (row.status !== 'abandoned' && row.tick === tick + inputs.length && row.last_chunk === chunkHash) return respond(summary(row));
  if (row.tick !== tick || !['running', 'camp'].includes(row.status)) return respond({ error: 'Run already advanced. Resume the latest save.' }, 409);
  // The server allows brief scheduling jitter but never accepts a run faster than real time.
  if (tick + inputs.length > Math.floor((Date.now() - row.started) * .12) + 120) return respond({ error: 'Run advanced too quickly.' }, 409);
  const engine = create(0);
  const saved = JSON.parse(row.state);
  if (saved.engineVersion !== 1) return respond({ error: 'This run uses an unsupported game version.' }, 409);
  engine.restore(saved);
  for (const mask of inputs) {
    if ((mask & INPUT.RESUME) && engine.state.status !== 'camp') return respond({ error: 'Invalid camp transition.' }, 400);
    if (!engine.step(mask)) return respond({ error: 'Input after run ended or camp reached.' }, 400);
  }
  const state = engine.state;
  const result = await query(env, "UPDATE verified_runs SET tick=?,state=?,status=?,distance=?,coins=?,updated=?,last_chunk=? WHERE id=? AND tick=? AND status IN ('running','camp')", state.tick, JSON.stringify(state), state.status, state.distance, state.coins, Date.now(), chunkHash, id, tick).run();
  if (!changes(result)) return respond({ error: 'Run already advanced. Resume the latest save.' }, 409);
  return respond(summary({ ...state, id }));
}

export async function gameApi(env, request, route, respond) {
  const data = await readJson(request);
  if (!data) return respond({ error: 'Invalid JSON request.' }, 400);
  if (route.startsWith('/account/')) return account(env, request, route, data, respond);
  if (route === '/runs/start') return startRun(env, request, data, respond);
  if (route === '/runs/advance') return advanceRun(env, request, data, respond);
  return respond({ error: 'Not found' }, 404);
}

export async function cleanup(env) {
  await env.DB.batch([
    query(env, 'DELETE FROM player_sessions WHERE expires<?', Date.now()),
    query(env, 'DELETE FROM run_starts WHERE started<?', Date.now() - GUEST_LIFETIME),
    query(env, "DELETE FROM verified_runs WHERE status IN ('running','camp') AND player_id IS NULL AND updated<?", Date.now() - GUEST_LIFETIME),
    query(env, "DELETE FROM verified_runs WHERE status='abandoned' AND updated<?", Date.now() - GUEST_LIFETIME)
  ]);
}
