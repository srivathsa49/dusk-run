import { cleanup, gameApi } from './game-api.mjs';
const PAGE_SIZE = 15;
const ranking = 'ORDER BY distance DESC, coins DESC, updated ASC, id ASC';

export default {
  async scheduled(_controller, env) {
    await cleanup(env);
  },
  async fetch(request, env) {
    const headers = {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer', Vary: 'Origin'
    };
    const origin = request.headers.get('Origin') === env.GAME_ORIGIN;
    if (origin) headers['Access-Control-Allow-Origin'] = env.GAME_ORIGIN;
    const respond = (payload, status = 200) => Response.json(payload, { status, headers });
    try {
      const url = new URL(request.url);
      const route = url.pathname;
      if (route === '/health' && request.method === 'GET') return respond({ status: 'ok', version: 2 });
      if (!['/scores', '/scores/start', '/runs/start', '/runs/advance', '/account/register', '/account/login', '/account/logout', '/account/resume'].includes(route)) return respond({ error: 'Not found' }, 404);
      if (request.method === 'OPTIONS') return origin ? new Response(null, { status: 204, headers }) : respond({ error: 'Origin rejected' }, 403);
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (request.method === 'GET' && route === '/scores') {
        const raw = url.searchParams.get('offset') ?? '0';
        if (!/^\d{1,9}$/.test(raw)) return respond({ error: 'Invalid page' }, 400);
        if (!(await env.REQUEST_LIMIT.limit({ key: `read:${ip}` })).success) return respond({ error: 'Too many requests' }, 429);
        const legacy = url.searchParams.get('legacy') === '1';
        const source = legacy ? 'runs' : "verified_runs WHERE status='over'";
        const order = legacy ? 'ORDER BY distance DESC, coins DESC, created ASC, id ASC' : ranking;
        const [data, count] = await env.DB.batch([
          env.DB.prepare(`SELECT name,distance,coins FROM ${source} ${order} LIMIT ? OFFSET ?`).bind(PAGE_SIZE, Number(raw)),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM ${source}`)
        ]);
        return respond({ runs: data.results, total: count.results[0].total });
      }
      if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
      if (!origin) return respond({ error: 'Origin rejected' }, 403);
      if (route === '/scores' || route === '/scores/start') return respond({ error: 'Update the game to submit verified runs.' }, 410);
      const budget = route.startsWith('/account/') ? 'account' : 'write';
      if (!(await env.REQUEST_LIMIT.limit({ key: `${budget}:${ip}` })).success) return respond({ error: 'Too many requests' }, 429);
      return await gameApi(env, request, route, respond);
    } catch {
      return Response.json({ error: 'Service temporarily unavailable' }, { status: 503, headers: { ...headers, 'Retry-After': '60' } });
    }
  }
};
