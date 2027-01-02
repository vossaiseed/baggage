/** The numbers of the Reports pages (docs/reports-page-plan.md §2): each one was wrong before. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag, makeTrip } from '../../shared/models.js';
import { opsReport, bagLedger } from '../../shared/services/reportService.js';
import { reportSummary } from '../../shared/services/transportService.js';
import { truckReport } from '../../shared/services/truckTimesService.js';

const NOW = new Date('2026-06-01T12:00:00Z').getTime();
const H = 3600e3;
const SV = 'FLT-SV-1821';
const CANCELLED = 'FLT-SV-1944';
const at = (hoursAgo) => new Date(NOW - hoursAgo * H).toISOString();

let s; let OPS;
const bag = (id, status, over = {}) => { const b = { ...makeBag({ id, flight_id: SV, traveler_id: s.travelers[0].id, status }), ...over }; s.bags.push(b); return b; };
const trip = (over) => { const t = { ...makeTrip({ status: 'Arrived', ...over }), ...over }; s.trips.push(t); return t; };
const report = (hours = 24) => opsReport(s, OPS, { now: NOW, sinceHours: hours });

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  OPS = s.users.find((u) => u.id === 'OPS-001');
});

/** Three bags: sent for 3 h ago, left the building 2.5 h ago, at the warehouse 2 h ago, at the airport 1 h ago. */
function journey() {
  const ids = ['N1', 'N2', 'N3'].map((id) => bag(id, 'In Transit to Airport').id);
  trip({ id: 'TRIP-C', type: 'Collection', bag_ids: ids, dispatched_at: at(3), departed_at: at(2.5), arrived_at: at(2) });
  trip({ id: 'TRIP-A', type: 'Airport', bag_ids: [...ids], dispatched_at: at(2), departed_at: at(1.5), arrived_at: at(1) });
  return ids;
}

describe('bags moved', () => {
  it('counts a bag once on each journey and keeps the two journeys apart', () => {
    journey();
    expect(report().transport).toMatchObject({ bagsMoved: 3, airportBagsMoved: 3 });
  });
  it('a bag reported missing did not arrive at the airport', () => {
    journey();
    s.trips.find((t) => t.id === 'TRIP-A').offload = { missing_bag_ids: ['N3'] };
    expect(report().transport.airportBagsMoved).toBe(2);
  });
});

describe('drive to the warehouse', () => {
  it('runs from leaving the last building to arriving, not from sending the truck', () => {
    journey();
    expect(report().transport.avgMinutes).toBe(30);
  });
  it('an old trip that never recorded when it left is not guessed', () => {
    trip({ id: 'TRIP-OLD', type: 'Collection', bag_ids: [], dispatched_at: at(3), departed_at: null, arrived_at: at(1) });
    expect(report().transport.avgMinutes).toBeNull();
  });
});

describe('trucks or drivers changed', () => {
  it('counts both kinds of truck, when the change was made', () => {
    journey();
    s.rerouteLogs.push({ id: 'R1', trip_id: 'TRIP-A', at: at(1.5) }, { id: 'R2', trip_id: 'TRIP-C', at: at(2.7) }, { id: 'R3', trip_id: 'TRIP-C', at: at(40) });
    expect(report().transport.reroutes).toBe(2);
    expect(report(2).transport.reroutes).toBe(1);
  });
});

describe('the period', () => {
  it('an arrival counts when it happened, also when the truck was sent before the period', () => {
    const before = report(2.2).warehouse.received;
    const ids = journey();
    for (const b of s.bags.filter((x) => ids.includes(x.id))) b.status_history = [{ to: 'Received at Warehouse', at: at(1.9) }];
    const r = report(2.2);
    expect(r.transport).toMatchObject({ tripsDispatched: 0, tripsArrived: 1, bagsMoved: 3, airportTrips: 1, airportTripsArrived: 1 });
    expect(r.warehouse.received).toBe(before + 3);
  });
  it('nothing after the end of the period counts', () => {
    journey();
    expect(opsReport(s, OPS, { now: NOW, since: NOW - 24 * H, until: NOW - 2.2 * H }).transport)
      .toMatchObject({ tripsDispatched: 1, tripsArrived: 0, bagsMoved: 0, airportTrips: 0 });
  });
  it('the trip history holds every trip that was sent or arrived in it', () => {
    journey();
    expect(reportSummary(s, { since: NOW - 2.2 * H }).trips.map((t) => t.id)).toEqual(['TRIP-A', 'TRIP-C']);
    expect(reportSummary(s, { since: NOW - 0.5 * H }).trips).toEqual([]);
    expect(reportSummary(s).trips).toHaveLength(2);
  });
  it('a truck is judged on time in the period it reached the building', () => {
    const ids = [bag('N9', 'Loaded to Collection Truck').id];
    const residence = s.residences[0].id;
    trip({ id: 'TRIP-L', type: 'Collection', status: 'En Route', bag_ids: ids, dispatched_at: at(3), stops: [{ residence_id: residence, loaded_count: 1, arrived_marked: true, arrived_at: at(1), loaded_at: at(0.9) }] });
    expect(truckReport(s, OPS, { since: NOW - 2 * H, now: NOW }).arrivals).toHaveLength(1);
    expect(truckReport(s, OPS, { since: NOW - 0.5 * H, now: NOW }).arrivals).toHaveLength(0);
  });
});

describe('still to deliver', () => {
  it('leaves a cancelled flight out, and shows its bags that are not on a rack yet apart', () => {
    const r = report();
    const live = s.bags.filter((b) => b.flight_id !== CANCELLED).length;
    expect(s.bags.filter((b) => b.flight_id === CANCELLED)).toHaveLength(8);
    expect(r.totals.bagsToDeliver).toBe(live);
    expect(r.flights.find((f) => f.flight.id === CANCELLED).toDeliver).toBe(0);
    expect(r.warehouse).toMatchObject({ held: 0, toHold: 8 });
    s.bags.find((b) => b.flight_id === CANCELLED).status = 'Held – Cancelled Flight';
    expect(report().warehouse).toMatchObject({ held: 1, toHold: 7 });
  });
  it('a rebooked bag still has to fly; returned and refused ones do not; only a loaded one is on the aircraft', () => {
    const before = report().totals.bagsToDeliver;
    bag('R1', 'Rebooked'); bag('R2', 'Returned to Traveler'); bag('R3', 'Refused at Screening'); bag('R4', 'Loaded on Aircraft');
    const r = report();
    expect(r.totals.bagsToDeliver).toBe(before + 1);
    expect(r.flights.find((f) => f.flight.id === SV).onAircraft).toBe(1);
    expect(r.flights.reduce((n, f) => n + f.toDeliver, 0)).toBe(r.totals.bagsToDeliver);
  });
});

it('the bags file holds the same bags as the page', () => {
  bag('L1', 'Checked-in', { legacy: true }); bag('L2', 'Declared', { withdrawn: true });
  expect(bagLedger(s, OPS)).toHaveLength(report().totals.bags);
});
