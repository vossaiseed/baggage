/**
 * The airline's pre-printed boarding passes and bag tags reach Backend 48 h before the cut-off
 * (shared/services/airlineDocsService.js). Ops and System Admin are told when they arrive, and warned once when not.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import * as docs from '../../shared/services/airlineDocsService.js';
import { PermissionError } from '../../shared/rbac.js';
import { users } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600_000;
let s; let BE;
const ctx = (user, now = NOW) => ({ user, now });
const told = (title) => s.notifications.filter((n) => title.test(n.title));

/** A seeded flight with travelers, its cut-off set `hours` from NOW and confirmed. */
function flightIn(hours) {
  const f = s.flights.find((x) => x.status !== 'Cancelled' && s.travelers.some((t) => t.flight_id === x.id && !t.legacy));
  f.cut_off_at = new Date(NOW + hours * H).toISOString();
  f.cut_off_provisional = false;
  return f;
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  BE = s.users.find((u) => u.id === 'BE-001');
});

describe('what the airline must hand over', () => {
  it('is due 48 h before the cut-off: a boarding pass per traveler who has one, a tag per tagged bag', () => {
    const f = flightIn(72);
    const row = docs.docsBoard(s, BE, NOW).find((r) => r.flight.id === f.id);
    expect(row.dueAt).toBe(new Date(NOW + 24 * H).toISOString());
    expect(row.status).toBe('due');
    expect(row.minutesLeft).toBe(24 * 60);
    const travelers = s.travelers.filter((t) => t.flight_id === f.id && !t.legacy && !t.data_rejected);
    expect(row.expected.boardingPasses).toBe(travelers.filter((t) => t.airline?.boarding_pass_no || t.boarding_pass_no).length);
    expect(row.expected.boardingPasses).toBeGreaterThan(0);
  });
  it('is overdue once the 48 h mark has passed with nothing received', () => {
    const f = flightIn(30);
    expect(docs.docsBoard(s, BE, NOW).find((r) => r.flight.id === f.id).status).toBe('overdue');
  });
  it('is read by Backend, Ops and System Admin, and written by Backend only', () => {
    const f = flightIn(72);
    for (const u of [users.ops, users.admin]) expect(() => docs.docsBoard(s, u, NOW)).not.toThrow();
    expect(() => docs.docsBoard(s, users.checkin, NOW)).toThrow(PermissionError);
    for (const u of [users.ops, users.admin, users.checkin]) {
      expect(() => docs.receiveAirlineDocs(s, f.id, { boardingPasses: 1, tags: 1 }, ctx(u))).toThrow(PermissionError);
    }
  });
});

describe('Backend records what arrived', () => {
  it('the counts are typed, never assumed', () => {
    const f = flightIn(72);
    expect(() => docs.receiveAirlineDocs(s, f.id, { boardingPasses: '', tags: 2 }, ctx(BE))).toThrowError(/how many boarding passes/);
    expect(() => docs.receiveAirlineDocs(s, f.id, { boardingPasses: 2, tags: -1 }, ctx(BE))).toThrowError(/whole number/);
    expect(f.airline_docs).toBeUndefined();
  });
  it('on time and complete: Ops and System Admin are told at once', () => {
    const f = flightIn(72);
    const exp = docs.expectedDocs(s, f.id);
    const row = docs.receiveAirlineDocs(s, f.id, { boardingPasses: exp.boardingPasses, tags: exp.tags }, ctx(BE));
    expect(row.status).toBe('received');
    expect(f.airline_docs).toMatchObject({ late: false, received_by: 'BE-001', boarding_passes: exp.boardingPasses, tags: exp.tags });
    const n = told(/Airline documents received/);
    expect(n).toHaveLength(1);
    expect(n[0].roles).toEqual(['ops_manager', 'system_admin']);
    expect(n[0].severity).toBe('info');
  });
  it('short: says what is still to come; recording the rest later keeps the first time', () => {
    const f = flightIn(72);
    const exp = docs.expectedDocs(s, f.id);
    const first = docs.receiveAirlineDocs(s, f.id, { boardingPasses: exp.boardingPasses - 1, tags: exp.tags }, ctx(BE));
    expect(first.status).toBe('short');
    expect(told(/Airline documents short/)[0].body).toMatch(/still to come/);
    const firstAt = f.airline_docs.first_received_at;
    const again = docs.receiveAirlineDocs(s, f.id, { boardingPasses: exp.boardingPasses, tags: exp.tags }, ctx(BE, NOW + H));
    expect(again.status).toBe('received');
    expect(f.airline_docs.first_received_at).toBe(firstAt);
  });
  it('late: recorded as late and the alert is a warning', () => {
    const f = flightIn(20);
    const exp = docs.expectedDocs(s, f.id);
    expect(docs.receiveAirlineDocs(s, f.id, { boardingPasses: exp.boardingPasses, tags: exp.tags }, ctx(BE)).status).toBe('received_late');
    expect(told(/Airline documents received/)[0]).toMatchObject({ severity: 'warning' });
    expect(told(/Airline documents received/)[0].body).toMatch(/after the 48 h deadline/);
  });
});

describe('the 48-hour warning', () => {
  it('warns Ops and System Admin once per cut-off, and not before the deadline', () => {
    const f = flightIn(50);
    const others = s.flights.filter((x) => x.id !== f.id);
    for (const o of others) o.cut_off_at = new Date(NOW + 200 * H).toISOString();
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
    expect(docs.warnMissingAirlineDocs(s, ctx(users.ops, NOW + 3 * H))).toBe(1);
    expect(docs.warnMissingAirlineDocs(s, ctx(users.admin, NOW + 4 * H))).toBe(0); // already warned for this cut-off
    const n = told(/No airline documents yet/);
    expect(n).toHaveLength(1);
    expect(n[0].roles).toEqual(['ops_manager', 'system_admin']);
    // Ops moves the cut-off: a new deadline, a new warning once it passes
    f.cut_off_at = new Date(NOW + 40 * H).toISOString();
    expect(docs.warnMissingAirlineDocs(s, ctx(BE, NOW + 4 * H))).toBe(1);
  });
  it('never warns for documents already received, a cancelled flight or a provisional cut-off', () => {
    const f = flightIn(10);
    for (const o of s.flights.filter((x) => x.id !== f.id)) o.cut_off_at = new Date(NOW + 200 * H).toISOString();
    f.cut_off_provisional = true;
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
    f.cut_off_provisional = false;
    f.status = 'Cancelled';
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
    f.status = 'Scheduled';
    docs.receiveAirlineDocs(s, f.id, { boardingPasses: 1, tags: 1 }, ctx(BE));
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
  });
  it('is refused to roles that do not read the airline documents', () => {
    expect(() => docs.warnMissingAirlineDocs(s, ctx(users.checkin))).toThrow(PermissionError);
  });
});
