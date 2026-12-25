/** The Ops Flights page groups: Delayed · On time · Completed · Cancelled (docs/ops-flight-groups-plan.md §2). */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag, makeFlight } from '../../shared/models.js';
import * as fl from '../../shared/services/flightService.js';
import { FLIGHT_GROUPS } from '../../shared/constants.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600e3;
const at = (h) => new Date(NOW + h * H).toISOString();

let s; let OPS;
beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  OPS = s.users.find((u) => u.id === 'OPS-001');
  // Start from a clean board: only the flights each test adds.
  s.flights = [];
  s.bags = [];
});

/** A flight with bags in the given statuses. */
function flight(id, { cutOffIn = 10, status = 'Scheduled', bags = [], ...rest } = {}) {
  s.flights.push(makeFlight({ id, code: id.replace('FLT-', '').replace('-', ' '), airline_code: 'SV', cut_off_at: at(cutOffIn), status, ...rest }));
  bags.forEach((st, i) => s.bags.push(makeBag({ id: `BAG-${id}-${i}`, flight_id: id, status: st, airline_tag_no: `06590${String(s.bags.length).padStart(5, '0')}` })));
}
const row = (id, now = NOW) => fl.listFlights(s, OPS, { now }).find((r) => r.flight.id === id);
const groupOf = (id, now) => row(id, now).group;

describe('flightGroup: one group per flight, the first rule that fits wins', () => {
  it('a cancelled flight is Cancelled, and needs Ops while bags are held', () => {
    flight('FLT-SV-1', { status: 'Cancelled', cancel_reason: 'Weather', bags: ['Held – Cancelled Flight'] });
    flight('FLT-SV-2', { status: 'Cancelled', cancel_reason: 'Weather', bags: ['Rebooked'] });
    expect(groupOf('FLT-SV-1')).toMatchObject({ group: 'cancelled', label: 'Cancelled', tone: 'stop', reason: '1 held bag(s) to rebook', needsAction: true });
    expect(groupOf('FLT-SV-2')).toMatchObject({ group: 'cancelled', reason: 'Weather', needsAction: false });
  });

  it('a closed flight is Completed (Closed); one with every bag accounted for is Completed (Ready to close)', () => {
    flight('FLT-SV-1', { status: 'Completed', cutOffIn: -5, bags: ['Loaded on Aircraft'] });
    flight('FLT-SV-2', { cutOffIn: -1, bags: ['Loaded on Aircraft', 'Returned to Traveler', 'Refused at Screening'] });
    expect(groupOf('FLT-SV-1')).toMatchObject({ group: 'completed', label: 'Closed', needsAction: false });
    expect(groupOf('FLT-SV-2')).toMatchObject({ group: 'completed', label: 'Ready to close', tone: 'done', needsAction: true });
  });

  it('a flight with no bags is On time before its cut-off and Completed (No bags) after it', () => {
    flight('FLT-SV-1', { cutOffIn: 20 });
    flight('FLT-SV-2', { cutOffIn: -0.1 });
    expect(groupOf('FLT-SV-1')).toMatchObject({ group: 'on_time', reason: 'Not started' });
    expect(groupOf('FLT-SV-2')).toMatchObject({ group: 'completed', label: 'No bags', needsAction: false });
  });

  it('a stage past its slot is Delayed (Behind); bags not at the airport by cut-off − 30 min is Delayed (Will miss cut-off)', () => {
    flight('FLT-SV-1', { cutOffIn: 3.5, bags: ['Checked-in'] }); // collection ended 30 min ago, bag not on a truck
    flight('FLT-SV-2', { cutOffIn: 0.25, bags: ['Screened'] });
    expect(groupOf('FLT-SV-1')).toMatchObject({ group: 'delayed', label: 'Behind', tone: 'warn' });
    expect(groupOf('FLT-SV-1').reason).toMatch(/Residence collection is past its 8 h slot/);
    expect(groupOf('FLT-SV-2')).toMatchObject({ group: 'delayed', label: 'Will miss cut-off', tone: 'stop' });
    expect(groupOf('FLT-SV-2').reason).toMatch(/not at the airport/);
  });

  it('red wins over amber on the same flight', () => {
    flight('FLT-SV-1', { cutOffIn: 0.25, bags: ['Checked-in'] }); // past collection, warehouse and red line
    expect(row('FLT-SV-1').alerts.map((a) => a.level)).toContain('amber');
    expect(groupOf('FLT-SV-1').label).toBe('Will miss cut-off');
  });

  it('On time names the stage the flight is in', () => {
    flight('FLT-SV-1', { cutOffIn: 10, bags: ['Tag Assigned'] });
    flight('FLT-SV-2', { cutOffIn: 3, bags: ['Received at Warehouse'] });
    flight('FLT-SV-3', { cutOffIn: 1, bags: ['In Transit to Airport'] });
    flight('FLT-SV-4', { cutOffIn: -0.5, bags: ['Received at Airport'] });
    expect(['FLT-SV-1', 'FLT-SV-2', 'FLT-SV-3', 'FLT-SV-4'].map((id) => [groupOf(id).group, groupOf(id).reason])).toEqual([
      ['on_time', 'Residence collection'], ['on_time', 'Warehouse'], ['on_time', 'Airport run'], ['on_time', 'At the airport'],
    ]);
  });

  it('bags on the road during the airport run are On time, not Behind', () => {
    flight('FLT-SV-1', { cutOffIn: 1, bags: ['In Transit to Airport'] });
    expect(row('FLT-SV-1').alerts).toEqual([]); // no false alarm while the truck drives
    expect(groupOf('FLT-SV-1')).toMatchObject({ group: 'on_time', reason: 'Airport run' });
    flight('FLT-SV-2', { cutOffIn: 1, bags: ['Screened'] }); // still at the warehouse when the drive should have started
    expect(groupOf('FLT-SV-2')).toMatchObject({ group: 'delayed', label: 'Behind' });
  });

  it('a flight that catches up moves back to On time by itself (nothing is stored)', () => {
    flight('FLT-SV-1', { cutOffIn: 3.5, bags: ['Checked-in'] });
    expect(groupOf('FLT-SV-1').group).toBe('delayed');
    s.bags[0].status = 'Received at Warehouse';
    expect(groupOf('FLT-SV-1').group).toBe('on_time');
    expect(s.flights[0].group).toBeUndefined();
  });

  it('a flight that is fine now becomes Delayed as time passes', () => {
    flight('FLT-SV-1', { cutOffIn: 5, bags: ['Checked-in'] });
    expect(groupOf('FLT-SV-1').group).toBe('on_time');
    expect(groupOf('FLT-SV-1', NOW + 2 * H).group).toBe('delayed');
  });
});

describe('groupFlights and flightGroupSummary', () => {
  beforeEach(() => {
    flight('FLT-SV-11', { cutOffIn: 8, bags: ['Tag Assigned'] }); // on time, later
    flight('FLT-SV-12', { cutOffIn: 4.5, bags: ['Tag Assigned'] }); // on time, sooner
    flight('FLT-SV-13', { cutOffIn: 3.5, bags: ['Checked-in'] }); // behind
    flight('FLT-SV-14', { cutOffIn: 0.25, bags: ['Screened'] }); // will miss
    flight('FLT-SV-15', { cutOffIn: -30, status: 'Completed', completed_at: at(-29), bags: ['Loaded on Aircraft'] });
    flight('FLT-SV-16', { cutOffIn: -2, bags: ['Loaded on Aircraft'] }); // ready to close
    flight('FLT-SV-17', { status: 'Cancelled', bags: ['Rebooked'] });
    flight('FLT-SV-18', { status: 'Cancelled', bags: ['Held – Cancelled Flight'] });
  });

  it('always returns the four groups in page order, each sorted as the plan says', () => {
    const groups = fl.groupFlights(fl.listFlights(s, OPS, { now: NOW }));
    expect(groups.map((g) => g.key)).toEqual([...FLIGHT_GROUPS]);
    expect(groups.map((g) => g.rows.map((r) => r.flight.id))).toEqual([
      ['FLT-SV-14', 'FLT-SV-13'], // will miss first, then behind
      ['FLT-SV-12', 'FLT-SV-11'], // earliest cut-off first
      ['FLT-SV-16', 'FLT-SV-15'], // ready to close before closed
      ['FLT-SV-18', 'FLT-SV-17'], // held bags to rebook first
    ]);
  });

  it('counts each group', () => {
    expect(fl.flightGroupSummary(fl.listFlights(s, OPS, { now: NOW }))).toEqual({ delayed: 2, on_time: 2, completed: 2, cancelled: 2 });
  });

  it('an empty board still has four empty groups', () => {
    s.flights = []; s.bags = [];
    expect(fl.groupFlights(fl.listFlights(s, OPS, { now: NOW })).map((g) => g.rows.length)).toEqual([0, 0, 0, 0]);
    expect(fl.flightGroupSummary([])).toEqual({ delayed: 0, on_time: 0, completed: 0, cancelled: 0 });
  });

  it('legacy bags never make a flight late or keep it from Ready to close', () => {
    s.bags.push({ ...makeBag({ id: 'BAG-OLD', flight_id: 'FLT-SV-16', status: 'Checked-in' }), legacy: true });
    expect(groupOf('FLT-SV-16').label).toBe('Ready to close');
  });
});
