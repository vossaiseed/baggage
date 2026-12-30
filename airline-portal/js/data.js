/**
 * Airline portal ↔ the data. Two ways, chosen by `getConfig().airlineServer`:
 *   empty (demo) — the shared store in this browser, as every other app;
 *   set          — the server (docs/airline-security-plan.md): this browser holds only what the server sends for this
 *                  airline, in memory, and every action is a request. The shared store is never opened.
 * Screens read `S()` and act with `act(name, args)`; both ways run the same list of actions (shared/server/airlineGateway.js).
 */
import { getConfig } from '../../shared/config.js';
import { getStore } from '../../shared/store.js';
import { authenticate } from '../../shared/services/staffService.js';
import { runCommand } from '../../shared/server/airlineGateway.js';
import { accessToken, dropSession, hasSession, signIn, signOut } from '../../shared/auth/supabaseAuth.js';
import { getSession, setSession } from './session.js';
import { toast } from './ui.js';

export const SECURE = !!getConfig().airlineServer;
const EMPTY = Object.freeze({ users: [], airlines: [], flights: [], travelers: [], bags: [], bagTags: [], airlineSubmissions: [], airlineMessages: [], notifications: [] });

/** The server's last answer. */
let view = EMPTY;
let version = null;
let turn = 0; // an action sent after a refresh was asked for makes that refresh old

export const S = () => (SECURE ? view : getStore().get());
export const save = () => { if (!SECURE) getStore().save(); };

/** @returns {any} the signed-in airline account (re-read, so disabling it takes effect) */
export function user() {
  if (SECURE) return view.users[0] || null;
  const s = getSession();
  const u = s ? S().users.find((x) => x.id === s.id) : null;
  return u && u.status !== 'Disabled' ? u : null;
}

function forget() { view = EMPTY; version = null; turn += 1; }

/** One request. Signed out by the server → back to the sign-in page. */
async function ask(body) {
  for (const renew of [false, true]) {
    const token = await accessToken({ renew });
    if (!token) break;
    let res;
    try {
      res = await fetch(getConfig().airlineServer, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), cache: 'no-store' });
    } catch { throw new Error('Cannot reach Check In. Check your connection and try again.'); }
    if (res.status === 401) continue;
    const data = await res.json().catch(() => ({ ok: false, message: 'Check In did not answer. Try again.' }));
    if (res.status === 403) { dropSession(); forget(); throw Object.assign(new Error(data.message), { signedOut: true }); }
    return data;
  }
  dropSession();
  forget();
  throw Object.assign(new Error('Sign in again.'), { signedOut: true });
}
function take(data) { if (data.view) { view = data.view; version = data.version; } }

/** Fetch what changed. @param {boolean} [full] ask again even if nothing changed (time passes: reminders) @returns {Promise<boolean>} new data? */
export async function refresh(full = false) {
  if (!SECURE || !hasSession()) return false;
  const mine = turn;
  const data = await ask({ op: 'view', since: full ? null : version });
  if (!data.ok) throw new Error(data.message);
  if (mine !== turn || data.unchanged) return false;
  take(data);
  return true;
}

export async function login(id, secret) {
  if (SECURE) {
    await signIn(id, secret);
    await refresh(true);
    return user();
  }
  const u = authenticate(S(), id, secret);
  if (!u) throw new Error('Invalid account ID or PIN.');
  if (u.role !== 'airline') throw new Error('This portal is for airline accounts (AIR-xxx).');
  setSession({ id: u.id, name: u.name });
  return u;
}
export function logout() {
  if (SECURE) { forget(); signOut(); } else setSession(null);
}
export const isAuthed = () => (SECURE ? hasSession() && !!user() : !!getSession() && !!user());

/**
 * Do one thing from the gateway's list. Success → toast(okMsg) and `after(result)`; refusal → error toast.
 * @param {string} name @param {any[]} args @param {string|((res: any) => string)|null} [okMsg] @param {(res: any) => void} [after]
 * @returns {Promise<any>} the result, or undefined when refused
 */
export async function act(name, args, okMsg, after) {
  try {
    let res;
    if (SECURE) {
      turn += 1;
      const data = await ask({ op: 'do', name, args });
      take(data);
      if (!data.ok) throw new Error(data.message);
      res = data.result;
    } else {
      try { res = runCommand(S(), user(), name, args, Date.now()); } catch (err) {
        if (err?.persist) save(); // a refused upload is still kept in the history
        throw err;
      }
      save();
    }
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'success');
    after?.(res);
    return res;
  } catch (err) {
    toast(err.message || String(err), 'error');
    if (/** @type {any} */ (err).signedOut) location.hash = '#/login';
    return undefined;
  }
}

export const chip = (text, color = 'grey') => `<span class="chip chip-${color}">${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
