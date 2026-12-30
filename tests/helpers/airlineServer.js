/** The airline portal's real server code over the in-memory database, with a pretend Supabase Auth. For unit and browser tests. */
import { createAirlineHandler } from '../../shared/server/airlineHandler.js';
import { createDb } from '../../shared/server/supabaseDb.js';
import { records } from '../../shared/sync/supabaseSync.js';
import { fakeSupabase } from './fakeSupabase.js';

/** @param {any} state what the database holds @param {Record<string, {password: string, staffId?: string}>} people by e-mail @param {{ now?: () => number }} [o] */
export function airlineServer(state, people, { now } = {}) {
  const db = fakeSupabase();
  db.handle('app_push', { changes: [...records(state).values()].map((r) => ({ ...r, base: null })) });
  const srv = {
    db, calls: [], beforePush: null, errors: [],
    /** Pretend Supabase: the two REST areas the code uses. */
    async supabase(url, init = {}) {
      const { pathname, searchParams } = new URL(url);
      const json = (status, body) => new Response(JSON.stringify(body), { status });
      const h = new Headers(init.headers);
      if (pathname.startsWith('/rest/v1/rpc/')) {
        if (h.get('apikey') !== 'sb_secret_test') return json(401, {});
        const fn = pathname.split('/').pop();
        srv.calls.push(fn);
        if (fn === 'app_push' && srv.beforePush) { const f = srv.beforePush; srv.beforePush = null; f(); }
        const r = db.handle(/** @type {any} */ (fn), JSON.parse(String(init.body)));
        return json(r.status, r.body);
      }
      if (pathname === '/auth/v1/user') {
        const p = Object.entries(people).find(([mail]) => h.get('authorization') === `Bearer token-${mail}`);
        return p ? json(200, { app_metadata: { staff_id: p[1].staffId }, user_metadata: { staff_id: 'ADM-001' } }) : json(401, {});
      }
      if (pathname === '/auth/v1/token') {
        const b = JSON.parse(String(init.body));
        const mail = searchParams.get('grant_type') === 'password' ? (people[b.email]?.password === b.password ? b.email : null) : String(b.refresh_token).replace('refresh-', '');
        return people[mail] ? json(200, { access_token: `token-${mail}`, refresh_token: `refresh-${mail}`, expires_in: 3600 }) : json(400, {});
      }
      return json(pathname === '/auth/v1/logout' ? 200 : 404, {});
    },
  };
  const handler = createAirlineHandler({
    db: createDb({ url: 'https://fake-supabase.test', key: 'sb_secret_test', fetch: /** @type {any} */ ((u, i) => srv.supabase(u, i)) }), now, log: (e) => srv.errors.push(e),
  });
  /** @param {string|null} mail @param {any} body */
  const ask = async (mail, body, method = 'POST') => {
    const res = await handler(new Request('https://fake-supabase.test/functions/v1/airline', { method, headers: mail ? { authorization: `Bearer token-${mail}` } : {}, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }));
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  return Object.assign(srv, { handler, ask });
}
