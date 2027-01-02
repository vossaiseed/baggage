/** The Ops Reports page: now · one period · its flights (docs/reports-page-plan.md Phase 2). */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import { opsOverview, reportPeriod, scanLedger } from '../../shared/services/reportService.js';
import { countWords, reportHtml } from '../../shared/ui/reportsPrint.js';
import { PermissionError } from '../../shared/rbac.js';

const NOW = new Date('2026-06-01T12:00:00Z').getTime(); // 15:00 in Riyadh
const H = 3600e3;
const SV = 'FLT-SV-1821';
const iso = (hoursAgo) => new Date(NOW - hoursAgo * H).toISOString();
let s; let OPS;
const view = (period) => opsOverview(s, OPS, { period, now: NOW });
const bag = (id, status, at, over = {}) => s.bags.push({ ...makeBag({ id, flight_id: SV, traveler_id: s.travelers[0].id, status }), status_history: [{ to: status, at }], ...over });
const step = (v, label) => v.done.steps.find((x) => x.label === label).n;

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  OPS = s.users.find((u) => u.id === 'OPS-001');
});

it('the periods are Riyadh days', () => {
  const day = (p) => [new Date(p.since).toISOString(), new Date(p.until).toISOString()];
  expect(day(reportPeriod('today', NOW))).toEqual(['2026-05-31T21:00:00.000Z', '2026-06-01T12:00:00.000Z']);
  expect(day(reportPeriod('yesterday', NOW))).toEqual(['2026-05-30T21:00:00.000Z', '2026-05-31T20:59:59.999Z']);
  expect(day(reportPeriod('week', NOW))[0]).toBe('2026-05-25T21:00:00.000Z');
  // 23:30 UTC is already the next day in Riyadh
  expect(new Date(reportPeriod('today', Date.parse('2026-06-01T23:30:00Z')).since).toISOString()).toBe('2026-06-01T21:00:00.000Z');
});

describe('the period', () => {
  beforeEach(() => {
    bag('T1', 'Loaded on Aircraft', iso(1)); bag('Y1', 'Loaded on Aircraft', iso(20)); bag('W1', 'Loaded on Aircraft', iso(72)); bag('O1', 'Loaded on Aircraft', iso(400));
    s.collectionAssignments[0].absent_at = iso(20);
    s.exceptions.push({ id: 'E1', type: 'Count Mismatch', severity: 'High', status: 'Open', time: iso(72) });
  });
  it('changes what was done, and nothing of "right now"', () => {
    const all = ['today', 'yesterday', 'week', 'all'].map(view);
    expect(all.map((v) => step(v, 'On the aircraft'))).toEqual([1, 1, 3, 4]);
    for (const v of all) expect(v.now).toEqual(all[0].now);
    expect(all[0].done.problems.map((x) => x.label)).not.toContain('traveler(s) absent');
    expect(all[1].done.problems).toContainEqual(expect.objectContaining({ label: 'traveler(s) absent', n: 1 }));
    expect(all[2].done.problems).toContainEqual(expect.objectContaining({ label: 'problem(s) reported', n: 1 }));
    expect(all[0].now.openProblems).toBe(1);
  });
  it('lists the flights with a cut-off in it or a bag that moved in it, unfinished ones first', () => {
    const f = s.flights.find((x) => x.id === SV);
    f.cut_off_at = iso(-30); // tomorrow
    expect(view('today').flights.map((x) => x.flight.id)).toContain(SV); // T1 moved today
    s.bags = s.bags.filter((b) => b.id !== 'T1');
    for (const b of s.bags.filter((x) => x.flight_id === SV && !['Y1', 'W1', 'O1'].includes(x.id))) b.status_history = [];
    expect(view('today').flights.map((x) => x.flight.id)).not.toContain(SV);
    f.cut_off_at = iso(-5); // later today
    expect(view('today').flights.map((x) => x.flight.id)).toContain(SV);
    const order = view('all').flights.map((x) => x.flight.status === 'Cancelled');
    expect(order.at(-1)).toBe(true);
    expect(view('all').flights).toHaveLength(5);
  });
});

describe('right now', () => {
  it('the places add up to the bags still to deliver, a rebooked bag on its rack included', () => {
    bag('R1', 'Rebooked', iso(1)); bag('A1', 'Loaded on Aircraft', iso(1)); bag('L1', 'Screened', iso(1), { legacy: true });
    const { now } = view('today');
    expect(now.where.reduce((n, l) => n + l.count, 0)).toBe(now.bagsToDeliver);
    expect(now.where).toContainEqual({ key: 'not_travelling', label: 'Rebooked, waiting in holding', count: 1 });
    expect(view('all').flights.reduce((n, f) => n + f.toDeliver, 0)).toBe(now.bagsToDeliver);
  });
  it('a missing bag counts until it turns up', () => {
    bag('M1', 'In Transit to Airport', iso(1));
    s.trips.push({ id: 'TX', type: 'Airport', status: 'Arrived', bag_ids: ['M1'], dispatched_at: iso(3), departed_at: iso(2), arrived_at: iso(1), offload: { missing_bag_ids: ['M1'] } });
    expect(view('today').now.bagsMissing).toBe(1);
    expect(view('today').done.times.find((t) => t.label === 'Drive to the airport').minutes).toBe(60);
    s.bags.find((b) => b.id === 'M1').status = 'Received at Airport';
    expect(view('today').now.bagsMissing).toBe(0);
  });
});

it('an empty database gives an empty page, not an error; only report readers may open it', () => {
  Object.assign(s, { bags: [], flights: [], trips: [], collectionAssignments: [], exceptions: [], scanEvents: [] });
  const v = view('today');
  expect(v.now).toMatchObject({ flightsToWatch: 0, bagsToDeliver: 0, where: [], also: [] });
  expect(v.done.problems).toEqual([]);
  expect(v.done.trucks.percent).toBeNull();
  expect(() => opsOverview(s, s.users.find((u) => u.id === 'CHK-001'))).toThrow(PermissionError);
});

it('the printed report says the same numbers, and prints names as text', () => {
  const v = view('all');
  const html = reportHtml(v, 'Everything on record', NOW);
  expect(html).toContain(`<b class="">${v.now.bagsToDeliver}</b>bags still to deliver`);
  expect(html).toContain('Flights of this period (5)');
  s.flights.find((f) => f.id === SV).code = '<img src=x>';
  expect(reportHtml(view('all'), '', NOW)).not.toContain('<img src=x>');
  Object.assign(s, { bags: [], flights: [], exceptions: [] });
  expect(reportHtml(view('today'), '', NOW)).toContain('No problems in this period.');
  expect([0, 1, 2].map((n) => countWords(n, 'bag(s) missing'))).toEqual(['bags missing', 'bag missing', 'bags missing']);
});

it('the scans file stops at the end of the period', () => {
  s.scanEvents = [{ id: 'S1', at: iso(1) }, { id: 'S2', at: iso(20) }];
  expect(scanLedger(s, OPS, reportPeriod('yesterday', NOW)).map((x) => x.id)).toEqual(['S2']);
});
