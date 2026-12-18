const PAGE_SIZE = 15;
const MAX_SCORE = 2147483647;
const TICKET_LIFETIME = 30 * 86400000;
const MAX_METERS_PER_SECOND = 13;
const ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ranking = "ORDER BY distance DESC, coins DESC, created ASC, id ASC";

async function hasBody(request) {
  if (!request.body) return false;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return false;
      if (value.byteLength) {
        await reader.cancel();
        return true;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function readScores(request) {
  if (!request.body || !/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let json = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 12 * 1024) {
        await reader.cancel();
        return null;
      }
      json += decoder.decode(value, { stream: true });
    }
    const payload = JSON.parse(json + decoder.decode());
    if (!Array.isArray(payload?.runs) || !payload.runs.length || payload.runs.length > 20) return null;
    const rows = [];
    for (const row of payload.runs) {
      const name = typeof row?.name === "string" ? row.name.trim() : "";
      if (typeof row?.id !== "string" || !ID_PATTERN.test(row.id)
        || typeof row.ticket !== "string" || !ID_PATTERN.test(row.ticket)
        || !name || name.length > 20 || /[\p{C}<>]/u.test(name)
        || !Number.isSafeInteger(row.distance) || row.distance < 0 || row.distance > MAX_SCORE
        || !Number.isSafeInteger(row.coins) || row.coins < 0 || row.coins > MAX_SCORE) return null;
      rows.push({ id: row.id, ticket: row.ticket, name, distance: row.distance, coins: row.coins });
    }
    return rows;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export default {
  async scheduled(_controller, env) {
    await env.DB.prepare("DELETE FROM run_starts WHERE started < ?").bind(Date.now() - TICKET_LIFETIME).run();
  },

  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch {
      return Response.json({ error: "Service temporarily unavailable" }, {
        status: 503,
        headers: { ...responseHeaders(request, env), "Retry-After": "60" }
      });
    }
  }
};

function responseHeaders(request, env) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    Vary: "Origin"
  };
  if (request.headers.get("Origin") === env.GAME_ORIGIN) {
    headers["Access-Control-Allow-Origin"] = env.GAME_ORIGIN;
  }
  return headers;
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const route = url.pathname;
  const headers = responseHeaders(request, env);
  const respond = (payload, status = 200) => Response.json(payload, { status, headers });
  if (route === "/health" && request.method === "GET") return respond({ status: "ok", version: 1 });
  if (route !== "/scores" && route !== "/scores/start") return respond({ error: "Not found" }, 404);
  if (request.method === "OPTIONS") {
    if (request.headers.get("Origin") !== env.GAME_ORIGIN) return respond({ error: "Origin rejected" }, 403);
    return new Response(null, { status: 204, headers });
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (request.method === "GET") {
    if (route !== "/scores") return respond({ error: "Method not allowed" }, 405);
    const raw = url.searchParams.get("offset") ?? "0";
    if (!/^\d{1,9}$/.test(raw)) return respond({ error: "Invalid page" }, 400);
    const limit = await env.REQUEST_LIMIT.limit({ key: `read:${ip}` });
    if (!limit.success) return respond({ error: "Too many requests" }, 429);
    const [data, count] = await env.DB.batch([
      env.DB.prepare(`SELECT name, distance, coins FROM runs ${ranking} LIMIT ? OFFSET ?`).bind(PAGE_SIZE, Number(raw)),
      env.DB.prepare("SELECT COUNT(*) AS total FROM runs")
    ]);
    return respond({ runs: data.results, total: count.results[0].total });
  }
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (request.headers.get("Origin") !== env.GAME_ORIGIN) return respond({ error: "Origin rejected" }, 403);
  // Use a single budget for run creation and submission from the same client.
  const limit = await env.REQUEST_LIMIT.limit({ key: `write:${ip}` });
  if (!limit.success) return respond({ error: "Too many requests" }, 429);
  if (route === "/scores/start") {
    if (await hasBody(request)) return respond({ error: "Unexpected request body" }, 400);
    const ticket = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO run_starts (id, started) VALUES (?, ?)").bind(ticket, Date.now()).run();
    return respond({ ticket }, 201);
  }
  const scores = await readScores(request);
  if (!scores) return respond({ error: "Invalid runs" }, 400);
  const received = Date.now();
  const writes = scores.map(score => env.DB.prepare(`INSERT INTO runs (id, name, distance, coins, created)
    SELECT id, ?, ?, ?, ? FROM run_starts
    WHERE id = ? AND started >= ? AND started <= ?
    ON CONFLICT(id) DO NOTHING`).bind(score.name, score.distance, score.coins, received, score.ticket,
    received - TICKET_LIFETIME, received - Math.max(0, Math.floor((score.distance - 20) * 1000 / MAX_METERS_PER_SECOND))));
  const lookup = env.DB.prepare(`SELECT id, name, distance, coins FROM runs WHERE id IN (${scores.map(() => "?").join(",")})`)
    .bind(...scores.map(score => score.ticket));
  const safe = scores.map((score, index) => ({ score, statement: writes[index] }))
    .filter(({ score }) => score.coins <= score.distance * 3 + 12);
  const result = await env.DB.batch([...safe.map(row => row.statement), lookup]);
  const saved = new Map(result.at(-1).results.map(row => [row.id, row]));
  const accepted = scores.filter(score => {
    const row = saved.get(score.ticket);
    return row?.name === score.name && row.distance === score.distance && row.coins === score.coins;
  }).map(score => score.id);
  return respond({ accepted });
}
