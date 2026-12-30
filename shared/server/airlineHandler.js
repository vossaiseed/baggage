/**
 * The airline portal's server: one address, two requests (docs/airline-security-plan.md, step 1). It runs in a Supabase
 * Edge Function (`supabase/functions/airline/index.ts`) and, in the tests, in Node.
 *   { op: 'view', since }          → this airline's part of the data, or { unchanged: true }
 *   { op: 'do', name, args }       → one action from the gateway's list, then the new view
 * Who is asking comes only from the sign-in token, checked with Supabase Auth on every request; the account is then read
 * from the database, so disabling it stops the next request.
 */
import { createStore } from '../store.js';
import { deepEqual } from '../sync/merge.js';
import { records, stateFromRows } from '../sync/supabaseSync.js';
import { airlineDocsTimeline } from '../services/airlineDocsService.js';
import { airlineView, isAirlineAccount, MAX_CSV, runCommand } from './airlineGateway.js';

const TRIES = 4;
class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

/**
 * @param {{ db: { pull: () => Promise<any>, push: (changes: any[]) => Promise<any>, latest: () => Promise<number>, staffIdOf: (token: string) => Promise<string|null> },
 *   origin?: string, now?: () => number, log?: (err: any) => void }} o
 * @returns {(req: Request) => Promise<Response>}
 */
export function createAirlineHandler({ db, origin = '*', now = Date.now, log = console.error }) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin', 'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  const answer = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers });

  /** The data as it is now, the account asking, and what each row was when read. */
  async function load(staffId) {
    const version = await db.latest(); // before the read: a change in between is seen as new next time, never missed
    const { rows } = await db.pull();
    const store = createStore({ storage: null, baseAccounts: true, demoData: false });
    const raw = stateFromRows(rows);
    const user = raw.users.find((u) => u.id === staffId);
    if (!isAirlineAccount(user)) throw new HttpError(403, 'NOT_AN_AIRLINE', 'This account is not an active airline account.');
    const state = store.adopt(structuredClone(raw));
    return {
      version, state, user: state.users.find((u) => u.id === staffId),
      /** Written by an older version of the app: only a Check In device may upgrade it. */
      older: state.__v !== raw.__v,
      before: records(structuredClone(state)), versions: new Map(rows.map((r) => [`${r.t}/${r.id}`, r.v])),
    };
  }
  /** Send only what changed since `load`, all or nothing. @returns {Promise<boolean>} false = someone saved in between */
  async function save({ state, before, versions }) {
    const after = records(state);
    const changes = [];
    for (const [k, r] of after) if (!deepEqual(r.data, before.get(k)?.data)) changes.push({ t: r.t, id: r.id, data: r.data, base: versions.get(k) ?? null });
    for (const [k, r] of before) if (!after.has(k) && versions.has(k)) changes.push({ t: r.t, id: r.id, data: null, base: versions.get(k) });
    return !changes.length || (await db.push(changes)).ok;
  }

  async function view(staffId, since) {
    if (since != null && since === await db.latest()) return { ok: true, unchanged: true, version: since };
    const data = await load(staffId);
    // The follow-up runs here too, so the airline's reminders come even when nobody at Check In is signed in.
    if (!data.older && airlineDocsTimeline(data.state, { user: data.user, now: now() }) && !(await save(data))) return view(staffId, null);
    return { ok: true, version: data.version, view: airlineView(data.state, data.user) };
  }

  async function act(staffId, name, args) {
    for (let i = 0; i < TRIES; i += 1) {
      const data = await load(staffId);
      if (data.older) throw new HttpError(503, 'UPDATING', 'Check In is being updated. Try again in a few minutes.');
      let res;
      try { res = { ok: true, result: runCommand(data.state, data.user, name, args, now()) }; } catch (err) {
        if (err?.name !== 'ServiceError' && err?.name !== 'PermissionError') throw err;
        res = { ok: false, code: err.code || 'REFUSED', message: err.message };
        if (!err.persist) return res; // nothing was changed on purpose
      }
      // Refused because the data moved: run the action again on the new data, never on the old.
      if (await save(data)) return { ...res, version: data.version, view: airlineView(data.state, data.user) };
    }
    throw new HttpError(503, 'BUSY', 'Check In is busy. Try again.');
  }

  return async (req) => {
    if (req.method === 'OPTIONS') return answer(204);
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'METHOD', 'Use POST.');
      const token = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '')?.[1];
      const staffId = token ? await db.staffIdOf(token) : null;
      if (!staffId) throw new HttpError(401, 'SIGN_IN', 'Sign in again.');
      const raw = await req.text();
      if (raw.length > MAX_CSV * 1.5) throw new HttpError(413, 'TOO_LARGE', 'The file is too large.');
      let body;
      try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'BAD_REQUEST', 'Not a valid request.'); }
      if (body?.op === 'view') return answer(200, await view(staffId, body.since ?? null));
      if (body?.op === 'do') return answer(200, await act(staffId, String(body.name), body.args));
      throw new HttpError(400, 'BAD_REQUEST', 'Not a valid request.');
    } catch (err) {
      if (err instanceof HttpError) return answer(err.status, { ok: false, code: err.code, message: err.message });
      log(err); // the reason stays in the server's log, never in the answer
      return answer(500, { ok: false, code: 'SERVER', message: 'Something went wrong at Check In. Try again.' });
    }
  };
}
