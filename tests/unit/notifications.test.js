import { describe, it, expect } from 'vitest';
import { freshState } from './helpers.js';
import { notify, notificationsFor, markNotificationsRead } from '../../shared/services/notify.js';
import { ROLE } from '../../shared/constants.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const be = { id: 'BE-001', role: ROLE.BACKEND };
const ts = { id: 'TS-001', role: ROLE.TRANSPORT_STAFF };

function sample() {
  const s = freshState();
  notify(s, { role: ROLE.BACKEND, title: 'Mismatch queue grew' }, { now: NOW });
  notify(s, { user_id: 'TS-001', title: 'Pickup dispatched' }, { now: NOW });
  notify(s, { role: ROLE.WAREHOUSE_MANAGER, title: 'Truck arrived' }, { now: NOW });
  notify(s, { traveler_id: 'T-1', channel: 'sms', role: ROLE.BACKEND, title: 'SMS to a traveler' }, { now: NOW });
  return s;
}

describe('notificationsFor / markNotificationsRead', () => {
  it('a user gets what was sent to their role or to them by name — newest first, never an SMS', () => {
    const s = sample();
    expect(notificationsFor(s, be).map((n) => n.title)).toEqual(['Mismatch queue grew']);
    expect(notificationsFor(s, ts).map((n) => n.title)).toEqual(['Pickup dispatched']);
    notify(s, { role: ROLE.BACKEND, title: 'Newer' }, { now: NOW });
    expect(notificationsFor(s, be).map((n) => n.title)).toEqual(['Newer', 'Mismatch queue grew']);
  });

  it('nobody signed in sees nothing', () => {
    expect(notificationsFor(sample(), null)).toEqual([]);
  });

  it('marks one, or all, as read — only the caller’s own', () => {
    const s = sample();
    notify(s, { role: ROLE.BACKEND, title: 'Second' }, { now: NOW });
    const first = notificationsFor(s, be).at(-1);
    expect(markNotificationsRead(s, be, first.id)).toBe(1);
    expect(notificationsFor(s, be).filter((n) => n.unread)).toHaveLength(1);
    expect(markNotificationsRead(s, be)).toBe(1);
    expect(markNotificationsRead(s, be)).toBe(0);
    expect(notificationsFor(s, ts)[0].unread).toBe(true); // someone else's stays unread
  });
});
