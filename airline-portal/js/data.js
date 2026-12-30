/**
 * Airline portal ↔ shared domain layer. Views call `run()` so every action executes a shared service (RBAC + audit
 * inside), persists the store, shows a toast and re-renders. All portal data goes through airlinePortalService.
 */
import { getStore } from '../../shared/store.js';
import { authenticate, noteSignIn } from '../../shared/services/staffService.js';
import { getSession, setSession } from './session.js';
import { toast } from './ui.js';

export const S = () => getStore().get();
export const save = () => getStore().save();

/** @returns {any} the signed-in airline account (re-read from the store so disabling it takes effect) */
export function user() {
  const s = getSession();
  const u = s ? S().users.find((x) => x.id === s.id) : null;
  return u && u.status !== 'Disabled' ? u : null;
}

export function login(employeeId, pin) {
  const u = authenticate(S(), employeeId, pin);
  if (!u) throw new Error('Wrong username or password.');
  if (u.role !== 'airline') throw new Error('This portal is for airline accounts (AIR-…).');
  noteSignIn(S(), u.id);
  save();
  setSession({ id: u.id, name: u.name });
  return u;
}
export const logout = () => setSession(null);

/** Run a service call: `fn(state, ctx)`; success → save + toast(okMsg); failure → error toast. Returns the result or undefined. */
export function run(fn, okMsg, after) {
  try {
    const res = fn(S(), { user: user(), now: Date.now() });
    save();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'success');
    after?.(res);
    return res;
  } catch (err) {
    // A refused upload is still kept in the history: save it.
    if (err && err.persist) save();
    toast(err.message || String(err), 'error');
    return undefined;
  }
}

export const chip = (text, color = 'grey') => `<span class="chip chip-${color}">${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
