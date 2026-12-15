const PAGE_SIZE = 15;
const MAX_SCORE = 2147483647;
const ranking = "ORDER BY distance DESC, coins DESC, created ASC, id ASC";

async function readScores(request) {
  if (!request.body || !request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return null;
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
      if (typeof row?.id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(row.id)
        || !name || name.length > 20 || /[\p{C}<>]/u.test(name)
        || !Number.isSafeInteger(row.distance) || row.distance < 0 || row.distance > MAX_SCORE
        || !Number.isSafeInteger(row.coins) || row.coins < 0 || row.coins > MAX_SCORE) return null;
      rows.push({ id: row.id.toLowerCase(), name, distance: row.distance, coins: row.coins });
    }
    return rows;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export default {
  async fetch(request, env) {
    const headers = {
      "Access-Control-Allow-Origin": env.GAME_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
      Vary: "Origin"
    };
    const respond = (payload, status = 200) => Response.json(payload, { status, headers });
    if (new URL(request.url).pathname !== "/scores") return respond({ error: "Not found" }, 404);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method === "GET") {
      const raw = new URL(request.url).searchParams.get("offset") ?? "0";
      if (!/^\d{1,9}$/.test(raw)) return respond({ error: "Invalid page" }, 400);
      const [data, count] = await env.DB.batch([
        env.DB.prepare(`SELECT id, name, distance, coins FROM runs ${ranking} LIMIT ? OFFSET ?`).bind(PAGE_SIZE, Number(raw)),
        env.DB.prepare("SELECT COUNT(*) AS total FROM runs")
      ]);
      return respond({ runs: data.results, total: count.results[0].total });
    }
    if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (request.headers.get("Origin") !== env.GAME_ORIGIN) return respond({ error: "Origin rejected" }, 403);
    const scores = await readScores(request);
    if (!scores) return respond({ error: "Invalid runs" }, 400);
    const received = Date.now();
    await env.DB.batch(scores.map(score => env.DB.prepare(`INSERT INTO runs (id, name, distance, coins, created) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`).bind(score.id, score.name, score.distance, score.coins, received)));
    return respond({ saved: true });
  }
};
