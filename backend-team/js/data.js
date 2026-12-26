/**
 * Backend Team ↔ shared domain layer. Views call `run()` so every action: executes a shared service
 * (RBAC + audit inside), persists the store, shows a toast, and re-renders.
 */
import { getStore } from '../../shared/store.js';
import { authenticate } from '../../shared/services/staffService.js';
import { getSession, setSession } from './session.js';
import { toast } from './ui.js';
import { flightLabel } from '../../shared/flight.js';

export const S = () => getStore().get();
export const save = () => getStore().save();

/** @returns {any} the signed-in v7 user (re-read from the store so disabling an account takes effect) */
export function user() {
  const s = getSession();
  const u = s ? S().users.find((x) => x.id === s.id) : null;
  return u && u.status !== 'Disabled' ? u : null;
}

export function login(employeeId, pin) {
  const u = authenticate(S(), employeeId, pin);
  if (!u) throw new Error('Invalid employee ID or PIN.');
  if (u.role !== 'backend') throw new Error('This console is for Backend Team accounts (BE-xxx).');
  setSession({ id: u.id, name: u.name });
  return u;
}
export const logout = () => setSession(null);

/** Run a service call: `fn(state, ctx)`; success → save + toast(okMsg) ; failure → error toast. Returns the result or undefined. */
export function run(fn, okMsg, after) {
  try {
    const res = fn(S(), { user: user(), now: Date.now() });
    save();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'success');
    after?.(res);
    return res;
  } catch (err) {
    // A refusal that still recorded something (an alert to Ops, an attempt count) must reach the saved copy now.
    if (err && err.persist) save();
    toast(err.message || String(err), 'error');
    return undefined;
  }
}

/** Read a shared service query `fn(state, user)`; on failure toast the message. @returns the result or `fallback` */
export function read(fn, fallback = null) {
  try { return fn(S(), user()); } catch (err) { toast(err.message || String(err), 'error'); return fallback; }
}

export const chip = (text, color = 'grey') => `<span class="chip chip-${color}">${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
export const flightOptions = (sel = '') => S().flights.filter((f) => !f.legacy).map((f) => `<option value="${f.id}" ${sel === f.id ? 'selected' : ''}>${flightLabel(f)} — ${f.status}</option>`).join('');
