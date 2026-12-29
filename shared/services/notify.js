import { audit, nextCounter, nowIso } from './audit.js';

/**
 * Role- or user-targeted in-app notification (also how simulated SMS/e-mail are recorded).
 * @param {object} state
 * `airline_code` narrows a message sent to the role `airline` to that airline's accounts (one with none reaches no airline).
 * @param {{ role?: string, role_list?: string[], user_id?: string, traveler_id?: string, airline_code?: string|null, title: string, body?: string, link?: string|null, severity?: 'info'|'warning'|'critical', channel?: 'in-app'|'sms' }} n
 * @param {{ now?: any }} [ctx]
 */
export function notify(state, n, ctx = {}) {
  const row = {
    id: `NTF-${String(nextCounter(state, 'notification')).padStart(6, '0')}`,
    at: nowIso(ctx), roles: n.role_list || (n.role ? [n.role] : []), user_id: n.user_id ?? null, traveler_id: n.traveler_id ?? null,
    ...(n.airline_code ? { airline_code: n.airline_code } : {}),
    title: n.title, body: n.body || '', link: n.link ?? null, severity: n.severity || 'info', channel: n.channel || 'in-app', unread: true,
  };
  state.notifications.push(row);
  return row;
}

/**
 * In-app notifications addressed to this user: sent to their role, or to them by name. Newest first.
 * (SMS rows go to travelers, never to staff, so they never match.)
 * @param {object} state @param {{ id?: string, role?: string, airline_code?: string|null }|null|undefined} user
 * @returns {object[]}
 */
export function notificationsFor(state, user) {
  /** An airline account reads a role message only when it names its own airline. */
  const toMyAirline = (n, u) => u.role !== 'airline' || (!!n.airline_code && n.airline_code === u.airline_code);
  if (!user) return [];
  return state.notifications
    .filter((n) => n.channel !== 'sms' && (n.user_id === user.id || (user.role && n.roles?.includes(user.role) && toMyAirline(n, user))))
    // By time, not by position: a message that is added to (Transport's "Pickup verified") comes back to the top.
    .slice().reverse().sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** Marks one notification (or `'all'`) of this user's as read. @returns {number} how many changed */
export function markNotificationsRead(state, user, id = 'all') {
  let changed = 0;
  for (const n of notificationsFor(state, user)) {
    if ((id === 'all' || n.id === id) && n.unread) { n.unread = false; changed += 1; }
  }
  return changed;
}

export { audit };
