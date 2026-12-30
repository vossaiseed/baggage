/**
 * Sign-in with Supabase Auth over its REST API: no library. The session is kept for this tab only (`sessionStorage`),
 * so closing the tab signs out. Used by the airline portal when `getConfig().airlineServer` is set.
 */
import { getConfig } from '../config.js';

const KEY = 'checkin_auth';
const conf = () => { const { url, publishableKey } = getConfig().supabase; return { base: `${url.replace(/\/+$/, '')}/auth/v1`, key: publishableKey }; };
const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (s) => { try { if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } };

async function grant(type, body) {
  const { base, key } = conf();
  const res = await fetch(`${base}/token?grant_type=${type}`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error('refused'), { status: res.status });
  write({ access: data.access_token, refresh: data.refresh_token, until: Date.now() + (data.expires_in || 3600) * 1000 });
}

export const hasSession = () => !!read();
export const dropSession = () => write(null);

export async function signIn(email, password) {
  try { await grant('password', { email, password }); } catch (err) {
    if (err.status === 429) throw new Error('Too many tries. Wait a few minutes.');
    if (err.status >= 400 && err.status < 500) throw new Error('Wrong e-mail or password.'); // never says which
    throw new Error('Cannot reach the sign-in service. Try again.');
  }
}

let renewing = null;
/** A valid access token, renewed a minute before it ends. `null` = sign in again. */
export async function accessToken({ renew = false } = {}) {
  const s = read();
  if (!s) return null;
  if (!renew && s.until - Date.now() > 60_000) return s.access;
  // One renewal at a time: a refresh token works once.
  renewing ||= grant('refresh_token', { refresh_token: s.refresh }).finally(() => { renewing = null; });
  try { await renewing; } catch (err) {
    if (err.status >= 400 && err.status < 500 && err.status !== 429) { write(null); return null; }
    throw new Error('Cannot reach the sign-in service. Try again.');
  }
  return read()?.access || null;
}

/** Ends the session on the server too; signed out here whatever it answers. */
export async function signOut() {
  const s = read();
  write(null);
  if (!s) return;
  const { base, key } = conf();
  try { await fetch(`${base}/logout?scope=local`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${s.access}` } }); } catch { /* offline: the token ends by itself */ }
}
