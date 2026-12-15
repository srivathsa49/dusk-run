const ranking = "ORDER BY distance DESC, coins DESC, name COLLATE NOCASE ASC LIMIT 10";

async function readScore(request) {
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
      if (length > 1024) {
        await reader.cancel();
        return null;
      }
      json += decoder.decode(value, { stream: true });
    }
    const row = JSON.parse(json + decoder.decode());
    const name = typeof row?.name === "string" ? row.name.trim() : "";
    if (!/^[\p{L}\p{N} _.-]{1,20}$/u.test(name) || name.toLowerCase() === "guest"
      || !Number.isSafeInteger(row.distance) || row.distance < 1 || row.distance > 100000
      || !Number.isSafeInteger(row.coins) || row.coins < 0 || row.coins > row.distance * 4) return null;
    return { name, distance: row.distance, coins: row.coins };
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
      const data = await env.DB.prepare(`SELECT name, distance, coins FROM scores ${ranking}`).all();
      return respond(data.results);
    }
    if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (request.headers.get("Origin") !== env.GAME_ORIGIN) return respond({ error: "Origin rejected" }, 403);
    const score = await readScore(request);
    if (!score) return respond({ error: "Invalid score" }, 400);
    await env.DB.prepare(`INSERT INTO scores (handle, name, distance, coins) VALUES (?, ?, ?, ?)
      ON CONFLICT(handle) DO UPDATE SET name = excluded.name, distance = excluded.distance, coins = excluded.coins
      WHERE excluded.distance > scores.distance OR (excluded.distance = scores.distance AND excluded.coins > scores.coins)`)
      .bind(score.name.toLowerCase(), score.name, score.distance, score.coins).run();
    return respond({ saved: true });
  }
};
