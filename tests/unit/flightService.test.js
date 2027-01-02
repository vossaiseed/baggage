import { docsReceived } from './helpers.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createStore as emptyStore } from '../../shared/store.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import { importAirlineFile, importNusukFile, matchStatus } from '../../shared/services/backendService.js';
import { createStore } from '../../shared/store.js';
import { seedDeparture, SAMPLE_TAG_FILES } from '../../shared/seed/departure.js';
import * as be from '../../shared/services/backendService.js';
import * as tags from '../../shared/services/tagService.js';
import * as ck from '../../shared/services/checkinService.js';
import { airportLabel, destinationOf } from '../../shared/airports.js';
import * as fl from '../../shared/services/flightService.js';
import * as wh from '../../shared/services/warehouseService.js';
import { retagRebooked } from '../../shared/services/bagService.js';
import { raiseException } from '../../shared/services/exceptionService.js';
import { PermissionError } from '../../shared/rbac.js';
import { ServiceError } from '../../shared/services/errors.js';
import { SIDE_STATUSES } from '../../shared/constants.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600e3;
const SV = 'FLT-SV-1821';     // cut-off NOW + 6 h
const CANCELLED = 'FLT-SV-1944'; // seeded Cancelled, 8 bags already at the warehouse
const PK = 'FLT-PK-760';      // cut-off NOW + 20 h

let s; let BE; let CHK1; let WM; let OPS;
const ctx = (user, now = NOW) => ({ user, now });
const trav = (nid) => s.travelers.find((t) => t.nusuk_id === nid);
const asg = (nid) => s.collectionAssignments.find((a) => a.traveler_id === trav(nid).id);
const csv = (id) => SAMPLE_TAG_FILES.find((f) => f.id === id).csv;
const flight = (id) => s.flights.find((f) => f.id === id);
const row = (rows, id) => rows.find((r) => r.flight.id === id);

function prepare(code, file) {
  for (const r of be.dataRows(s)) if (r.flight === code && r.match.status === 'matched' && !r.traveler.data_verified) be.matchAndVerify(s, r.traveler.id, ctx(BE));
  tags.importTagBatch(s, { csv: csv(file) }, ctx(BE));
  tags.assignTags(s, code, ctx(BE));
  tags.releaseTags(s, code, ctx(BE));
}

/** Residence check-in → bags "Checked-in" and handed to Transport. */
function fullCheckin(nid, user = CHK1) {
  const a = asg(nid);
  const t = trav(nid);
  ck.startRoute(s, a.id, {}, ctx(user));
  ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, ctx(user));
  ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, ctx(user)); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, ctx(user));
  const bags = ck.activeBags(s, a);
  ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 20])), ctx(user));
  for (const b of bags) {
    if (b.airline_tag_no) ck.scanTag(s, a.id, b.id, { value: b.airline_tag_no, method: 'HANDHELD', symbology: 'ITF' }, ctx(user));
  }
  ck.completeCheckin(s, a.id, ctx(user));
  ck.handToTransport(s, a.id, ctx(user));
  return a;
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  docsReceived(s, NOW); // the documents rule has its own tests (airlineDocsTimeline.test.js)
  BE = s.users.find((u) => u.id === 'BE-001');
  CHK1 = s.users.find((u) => u.id === 'CHK-001');
  WM = s.users.find((u) => u.id === 'WM-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
});

describe('flight board', () => {
  it('lists live flights by cut-off with their bag groups, cancelled/closed last', () => {
    const rows = fl.listFlights(s, OPS, { now: NOW });
    const ids = rows.map((r) => r.flight.id);
    expect(ids[0]).toBe(SV);                       // earliest cut-off
    expect(ids.indexOf(CANCELLED)).toBe(ids.length - 1); // cancelled sinks to the bottom
    expect(row(rows, SV).priorityRank).toBe(1);
    expect(row(rows, CANCELLED).counts.total).toBe(8);
    expect(row(rows, CANCELLED).counts.toMove).toBe(8); // at the warehouse, not yet held
    expect(row(rows, SV).window.cutOff).toBe(flight(SV).cut_off_at);
  });

  it('the 24 h forecast ranks by cut-off and reports the worst alert level', () => {
    const board = fl.forecastBoard(s, OPS, { now: NOW });
    expect(board.map((r) => r.flight.id)).not.toContain(CANCELLED); // cancelled flights are not forecast
    expect(board[0].flight.id).toBe(SV);
    expect(board[0].level).toBe('green'); // 6 h to go, nothing is late yet
    // 30 minutes before the cut-off, bags that are not at the airport turn the row red
    const late = fl.forecastBoard(s, OPS, { now: NOW + 5.75 * H });
    expect(row(late, SV).level).toBe('red');
  });

  it('flightDetail lists the bags with their travelers, newest status first', () => {
    const d = fl.flightDetail(s, CANCELLED, OPS, { now: NOW });
    expect(d.bags).toHaveLength(8);
    expect(d.bags.every((b) => b.traveler)).toBe(true);
    expect(d.counts.byStatus['Received at Warehouse']).toBe(8);
  });

  it('leaves pre-v7 (legacy) bags out of every count — they can never move through the v7 line', () => {
    s.bags.push({ id: 'BAG-OLD-1', traveler_id: 'TRV-OLD', flight_id: SV, status: 'Checked-in', legacy: true, status_history: [] });
    const before = row(fl.listFlights(s, OPS, { now: NOW }), SV).counts.total;
    expect(before).toBe(s.bags.filter((b) => b.flight_id === SV && !b.legacy).length);
    expect(fl.flightDetail(s, SV, OPS, { now: NOW }).bags.map((b) => b.bag.id)).not.toContain('BAG-OLD-1');
    // and it must never block a closure
    expect(fl.closureChecklist(s, SV, OPS, { now: NOW }).outstanding.map((o) => o.bag.id)).not.toContain('BAG-OLD-1');
  });

  it('only a role with flight:read may see the board', () => {
    expect(() => fl.listFlights(s, trav('2000000001'), { now: NOW })).toThrow(PermissionError);
  });
});

describe('createFlight', () => {
  it('creates a "New" flight with a 12 h window', () => {
    const { flight: f } = fl.createFlight(s, { code: 'sv 7777', airline_code: 'sv', route: 'JED → KUL', cut_off_at: NOW + 18 * H }, ctx(OPS));
    expect(f.id).toBe('FLT-SV-7777-20260602');
    expect(f.code).toBe('SV 7777');
    expect(f.status).toBe('New');
    expect(new Date(f.window_start_at).getTime()).toBe(new Date(f.cut_off_at).getTime() - 12 * H);
    expect(s.notifications.some((n) => n.title.includes('New flight SV 7777'))).toBe(true);
  });

  it('refuses a bad code, an unknown airline, a duplicate and a cut-off in the past', () => {
    expect(() => fl.createFlight(s, { code: 'nope', airline_code: 'SV', cut_off_at: NOW + H }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => fl.createFlight(s, { code: 'ZZ 100', airline_code: 'ZZ', cut_off_at: NOW + H }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'NO_AIRLINE' }));
    expect(() => fl.createFlight(s, { code: 'SV 1821', airline_code: 'SV', cut_off_at: NOW + H }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'DUPLICATE' }));
    expect(() => fl.createFlight(s, { code: 'SV 7778', airline_code: 'SV', cut_off_at: NOW - H }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => fl.createFlight(s, { code: 'SV 7779', airline_code: 'SV', cut_off_at: NOW + H }, ctx(CHK1))).toThrow(PermissionError);
  });
});

describe('updateFlight', () => {
  it('moving the cut-off re-derives the window; nothing booked has a time to go stale', () => {
    const res = fl.updateFlight(s, SV, { cut_off_at: NOW + 20 * H }, ctx(OPS));
    expect(new Date(res.flight.window_start_at).getTime()).toBe(NOW + 8 * H);
    expect(res.collectionsPastWindow).toBe(0);
  });
  it('a cut-off pulled so close that collection has closed tells Check-in and Ops', () => {
    const res = fl.updateFlight(s, SV, { cut_off_at: NOW + 3 * H }, ctx(OPS));
    expect(res.collectionsPastWindow).toBeGreaterThan(0);
    expect(s.notifications.some((n) => /past the collection window/.test(n.title) && n.roles.includes('checkin'))).toBe(true);
  });

  it('refuses a cancelled or closed flight, and a cut-off in the past', () => {
    expect(() => fl.updateFlight(s, CANCELLED, { route: 'JED → DAC' }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'FLIGHT_CLOSED' }));
    expect(() => fl.updateFlight(s, SV, { cut_off_at: NOW - H }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
  });
});

describe('cancelFlight', () => {
  it('calls off the collections that have not happened and leaves the bags where they are', () => {
    const a = asg('2000000001');
    const bagsBefore = s.bags.filter((b) => b.flight_id === SV).map((b) => b.status);

    const res = fl.cancelFlight(s, SV, { reason: 'Airline cancelled the departure.' }, ctx(OPS));

    expect(flight(SV).status).toBe('Cancelled');
    expect(flight(SV).cancel_reason).toBe('Airline cancelled the departure.');
    expect(flight(SV).cancelled_at).toBeTruthy();
    expect(res.assignmentsCancelled).toContain(a.id);
    expect(s.collectionAssignments.find((x) => x.id === a.id).status).toBe('Cancelled');
    expect(s.bags.filter((b) => b.flight_id === SV).map((b) => b.status)).toEqual(bagsBefore); // no bag moved
    expect(res.bagsToHold).toHaveLength(0); // nothing was checked in yet
  });

  it('hands the bags already in the line to the warehouse holding queue', () => {
    prepare('SV 1821', 'sv');
    const a = fullCheckin('2000000001');
    const res = fl.cancelFlight(s, SV, { reason: 'Technical failure on the aircraft.' }, ctx(OPS));
    expect(res.bagsToHold).toHaveLength(2);
    expect(res.assignmentsCancelled).not.toContain(a.id); // already collected — nothing to call off
    expect(res.warehouses).toContain('WH-MAKKAH');
    // (the 8 bags of the seeded cancelled flight are in this queue too)
    const held = wh.holdingQueue(s, WM).toHold.map((b) => b.id);
    expect(held).toEqual(expect.arrayContaining(res.bagsToHold));
  });

  it('tells every operational role and every affected traveler (in-app + SMS)', () => {
    const before = s.notifications.length;
    const res = fl.cancelFlight(s, SV, { reason: 'Operational cancellation.' }, ctx(OPS));
    const added = s.notifications.slice(before);
    const roleFanout = added.find((n) => (n.roles || []).includes('warehouse_manager'));
    expect(roleFanout.severity).toBe('critical');
    expect(roleFanout.roles).toEqual(expect.arrayContaining(['backend', 'checkin', 'transport_manager', 'warehouse_manager', 'airport_coordinator', 'window_monitor', 'ops_manager']));
    expect(res.travelersNotified).toBeGreaterThan(0);
    const t = s.travelers.find((x) => x.flight_id === SV);
    expect(added.some((n) => n.traveler_id === t.id && n.channel === 'in-app')).toBe(true);
    expect(added.some((n) => n.traveler_id === t.id && n.channel === 'sms')).toBe(true);
  });

  it('needs a reason, refuses a second cancellation and refuses a closed flight', () => {
    expect(() => fl.cancelFlight(s, SV, { reason: '' }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'REASON_REQUIRED' }));
    expect(() => fl.cancelFlight(s, CANCELLED, { reason: 'Again please' }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'ALREADY_CANCELLED' }));
    expect(() => fl.cancelFlight(s, SV, { reason: 'Not my job' }, ctx(WM))).toThrow(PermissionError);
  });

  it('a cancelled flight cannot be booked and drops out of the forecast', () => {
    fl.cancelFlight(s, PK, { reason: 'Airline withdrew the flight.' }, ctx(OPS));
    expect(fl.forecastBoard(s, OPS, { now: NOW }).map((r) => r.flight.id)).not.toContain(PK);
  });
});

describe('rebookBags', () => {
  /** The seeded cancelled flight, racked by the Warehouse Manager. */
  function heldBags() {
    const ids = s.bags.filter((b) => b.flight_id === CANCELLED).map((b) => b.id);
    wh.holdBags(s, ids, { rack: 'R1' }, ctx(WM));
    return ids;
  }

  it('moves held bags to a new flight, requires a re-tag and takes the traveler with them', () => {
    const ids = heldBags();
    const t = s.bags.find((b) => b.id === ids[0]).traveler_id;
    const theirs = s.bags.filter((b) => b.traveler_id === t).map((b) => b.id);
    const res = fl.rebookBags(s, { bagIds: theirs, newFlightId: PK }, ctx(OPS));
    expect(res.rebooked.sort()).toEqual([...theirs].sort());
    expect(res.travelersMoved).toContain(t);
    expect(s.travelers.find((x) => x.id === t).flight_id).toBe(PK);
    for (const id of theirs) {
      const b = s.bags.find((x) => x.id === id);
      expect(b.status).toBe(SIDE_STATUSES.REBOOKED);
      expect(b.retag_required).toBe(true);
      expect(b.flight_id).toBe(PK);
    }
    expect(s.notifications.some((n) => (n.roles || []).includes('backend') && /rebooked/i.test(n.title))).toBe(true);
  });

  it('records where a whole cancelled flight went, once no held bag is left', () => {
    const ids = heldBags();
    expect(flight(CANCELLED).rebooked_to_flight_id).toBeFalsy();
    fl.rebookBags(s, { bagIds: ids.slice(0, 2), newFlightId: PK }, ctx(OPS));
    expect(flight(CANCELLED).rebooked_to_flight_id).toBeFalsy(); // 6 still held
    fl.rebookBags(s, { bagIds: ids.slice(2), newFlightId: PK }, ctx(OPS));
    expect(flight(CANCELLED).rebooked_to_flight_id).toBe(PK);
  });

  it('skips a bag that is not held, and refuses a cancelled target or an empty selection', () => {
    const ids = heldBags();
    const other = s.bags.find((b) => b.flight_id === SV).id;
    const res = fl.rebookBags(s, { bagIds: [ids[0], other], newFlightId: PK }, ctx(OPS));
    expect(res.rebooked).toEqual([ids[0]]);
    expect(res.skipped[0]).toMatchObject({ bag_id: other });
    expect(() => fl.rebookBags(s, { bagIds: [ids[1]], newFlightId: CANCELLED }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'FLIGHT_CANCELLED' }));
    expect(() => fl.rebookBags(s, { bagIds: [], newFlightId: PK }, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'NOTHING_SELECTED' }));
    expect(() => fl.rebookBags(s, { bagIds: [ids[2]], newFlightId: PK }, ctx(WM))).toThrow(PermissionError);
  });

  it('the new flight cannot close while a rebooked bag waits for its tag, and the forecast counts the bag', () => {
    const ids = heldBags();
    fl.rebookBags(s, { bagIds: [ids[0]], newFlightId: PK }, ctx(OPS));
    for (const b of s.bags) if (b.flight_id === PK && b.id !== ids[0]) b.status = 'Loaded on Aircraft';
    const list = fl.closureChecklist(s, PK, OPS, { now: NOW });
    expect(list.canClose).toBe(false);
    expect(list.outstanding.map((x) => x.bag.id)).toEqual([ids[0]]);
    expect(fl.listFlights(s, OPS, { now: NOW }).find((r) => r.flight.id === PK).group.label).not.toBe('Ready to close');
    expect(fl.forecastBoard(s, OPS, { now: NOW }).find((r) => r.flight.id === PK).bagsToMove).toBe(1);
    // At cut-off it is late for the airport, and nobody is told to collect it at a residence.
    const cut = new Date(flight(PK).cut_off_at).getTime();
    expect(fl.closureChecklist(s, PK, OPS, { now: cut }).alerts.map((a) => a.stage)).toEqual(['warehouse', 'airport']);
  });

  it('a second cancelled flight: the rebooked bag goes back to holding and can be rebooked again', () => {
    const ids = heldBags();
    const from = s.bags.find((b) => b.id === ids[0]).held_from_status;
    fl.rebookBags(s, { bagIds: ids.slice(0, 2), newFlightId: PK }, ctx(OPS));
    retagRebooked(s, ids[1], { airlineTagNo: '2140030098' }, ctx(BE));
    fl.cancelFlight(s, PK, { reason: 'Withdrawn too.' }, ctx(OPS));
    const q = wh.holdingQueue(s, WM);
    expect(q.toHold.map((b) => b.id)).toEqual(expect.arrayContaining(ids.slice(0, 2)));
    expect([...q.awaitingRetag, ...q.readyToRelease]).toEqual([]);
    expect(wh.holdBags(s, ids.slice(0, 2), { rack: 'R2' }, ctx(WM)).held).toBe(2);
    expect(s.bags.find((b) => b.id === ids[0])).toMatchObject({ status: SIDE_STATUSES.HELD, held_from_status: from });
    expect(fl.rebookBags(s, { bagIds: ids.slice(0, 2), newFlightId: SV }, ctx(OPS)).rebooked).toHaveLength(2);
  });

  it('a rebooked bag re-enters the line once Backend re-tags it', () => {
    const ids = heldBags();
    fl.rebookBags(s, { bagIds: [ids[0]], newFlightId: PK }, ctx(OPS));
    retagRebooked(s, ids[0], { airlineTagNo: '2140030099' }, ctx(BE));
    expect(s.bags.find((b) => b.id === ids[0]).status).toBe('Tag Assigned');
    expect(wh.holdingQueue(s, WM).readyToRelease.map((b) => b.id)).toContain(ids[0]);
  });
});

describe('rebooked bags get a NEW tag from Backend (issueRebookTags)', () => {
  it('lists the bag for Backend, then re-tags it with a new airline tag for the new flight', () => {
    const ids = s.bags.filter((b) => b.flight_id === CANCELLED).map((b) => b.id);
    wh.holdBags(s, ids, { rack: 'R1' }, ctx(WM));
    const bag = s.bags.find((b) => b.id === ids[0]);
    const oldAirline = bag.airline_tag_no;
    fl.rebookBags(s, { bagIds: [bag.id], newFlightId: PK }, ctx(OPS));
    const queue = tags.rebookedAwaitingTag(s);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ bags: [expect.objectContaining({ id: bag.id })] });
    expect(queue[0].flight.id).toBe(PK);
    expect(queue[0].fromFlight.id).toBe(CANCELLED);

    const r = tags.issueRebookTags(s, bag.traveler_id, ctx(BE));
    expect(r.issued).toBe(1);
    expect(bag.status).toBe('Tag Assigned');
    expect(bag.airline_tag_no).toMatch(/^214\d{7}$/); // PK's BTIC code
    expect(bag.airline_tag_no).not.toBe(oldAirline);
    expect(bag.previous_tags.at(-1)).toMatchObject({ airline_tag_no: oldAirline });
    expect(s.bagTags.filter((t) => t.bag_id === bag.id && t.status === 'Void').length).toBeGreaterThan(0);
    expect(tags.rebookedAwaitingTag(s)).toHaveLength(0);
    expect(wh.holdingQueue(s, WM).readyToRelease.map((b) => b.id)).toContain(bag.id);
    expect(s.notifications.some((n) => /re-tagged/.test(n.title))).toBe(true);
  });

  it('refuses a traveler with nothing to re-tag, and a role without tag permission', () => {
    expect(() => tags.issueRebookTags(s, s.travelers[0].id, ctx(BE))).toThrowError(expect.objectContaining({ code: 'NOTHING_TO_TAG' }));
    expect(() => tags.issueRebookTags(s, s.travelers[0].id, ctx(WM))).toThrow(PermissionError);
  });
});

describe('closure', () => {
  it('blocks while bags are unaccounted for and names what is missing', () => {
    const c = fl.closureChecklist(s, CANCELLED, OPS, { now: NOW });
    expect(c.canClose).toBe(false);
    expect(c.outstanding).toHaveLength(8);
    expect(c.blockers.join(' ')).toMatch(/8 bag\(s\) are not accounted for/);
    expect(() => fl.closeFlight(s, CANCELLED, {}, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'NOT_CLOSEABLE' }));
  });

  it('closes a flight whose bags are all accounted for, and refuses a second closure', () => {
    const ids = s.bags.filter((b) => b.flight_id === CANCELLED).map((b) => b.id);
    wh.holdBags(s, ids, { rack: 'R1' }, ctx(WM));
    const c = fl.closureChecklist(s, CANCELLED, OPS, { now: NOW });
    expect(c.canClose).toBe(true);
    expect(c.counts.held).toBe(8);
    const { flight: f } = fl.closeFlight(s, CANCELLED, { note: 'All bags racked, travelers contacted.' }, ctx(OPS));
    expect(f.status).toBe('Completed');
    expect(f.completed_at).toBeTruthy();
    expect(fl.closedFlights(s, OPS).map((x) => x.id)).toContain(CANCELLED);
    expect(() => fl.closeFlight(s, CANCELLED, {}, ctx(OPS))).toThrowError(expect.objectContaining({ code: 'NOT_CLOSEABLE' }));
  });

  it('a High/Critical open exception blocks the closure; a Medium one only warns', () => {
    const ids = s.bags.filter((b) => b.flight_id === CANCELLED).map((b) => b.id);
    wh.holdBags(s, ids, { rack: 'R1' }, ctx(WM));
    const medium = raiseException(s, { type: 'Data Mismatch', severity: 'Medium', flight_id: CANCELLED, notes: 'Name spelling' }, ctx(OPS));
    expect(fl.closureChecklist(s, CANCELLED, OPS, { now: NOW }).canClose).toBe(true);
    expect(fl.closureChecklist(s, CANCELLED, OPS, { now: NOW }).warnings.map((e) => e.id)).toContain(medium.id);
    raiseException(s, { type: 'Manifest Gap', severity: 'High', flight_id: CANCELLED, notes: '2 bags unexplained' }, ctx(OPS));
    const c = fl.closureChecklist(s, CANCELLED, OPS, { now: NOW });
    expect(c.canClose).toBe(false);
    expect(c.blockers.join(' ')).toMatch(/High\/Critical exception/);
  });

  it('only Ops may close a flight', () => {
    expect(() => fl.closeFlight(s, SV, {}, ctx(WM))).toThrow(PermissionError);
    expect(ServiceError).toBeTruthy();
  });
});

describe('flights made from imported files (the schedule switched off)', () => {
  beforeEach(() => { globalThis.window = /** @type {any} */ ({ CHECKIN_CONFIG: { flightsFromSchedule: false, demoData: true } }); });
  afterEach(() => { delete globalThis.window; });
  const at = new Date('2026-06-01T06:00:00Z').getTime();
  const fresh = () => emptyStore({ storage: null, baseAccounts: true, demoData: false }).get();
  const as = (state, id) => ({ user: state.users.find((u) => u.id === id), now: at });
  const nusuk = 'nusuk_id,name,passport,flight,district\n3000000001,One,PA1,sv1821,Aziziyah\n3000000002,Two,PA2,SV 1821,Shisha\n3000000003,Three,PA3,EK 100,Shisha';
  const airlineFile = 'booking_ref,passport,name,flight\nSVD1,PA1,One,SV 1821\nSVD2,PA2,Two,SV1821';
  const policy = 'code,name,btic_codes\nSV,Saudia,065';

  it('the airline file header names only the required columns that are missing', () => {
    const s = fresh();
    expect(() => importAirlineFile(s, 'booking_ref,passport\nSVD1,PA1', as(s, 'BE-001')))
      .toThrow('The airline file must have the columns: booking_ref, passport, name, flight (missing name, flight). flight_date, boarding_pass_no and gender are optional.');
    expect(importAirlineFile(s, 'booking_ref,passport,name,flight\nSVD1,PA1,One,SV 1821', as(s, 'BE-001')).rows).toBe(1); // no boarding_pass_no column is fine
  });

  it('an upload creates the flight it names, with a provisional cut-off, and links the pilgrims', () => {
    const s = fresh();
    importAirlinePolicyFile(s, policy, as(s, 'ADM-001'));
    const r = importNusukFile(s, nusuk, as(s, 'BE-001'));
    expect(r).toMatchObject({ rows: 3, flights_created: ['SV 1821 · 3 Jun'], unknown_airlines: ['EK'], no_flight: 1 });
    expect(s.flights.map((f) => [f.id, f.code, f.status, f.cut_off_at])).toEqual([['FLT-SV-1821-TBC', 'SV 1821', 'New', new Date(at + 48 * 3600e3).toISOString()]]);
    expect(s.travelers.map((t) => t.flight_id)).toEqual(['FLT-SV-1821-TBC', 'FLT-SV-1821-TBC', null]);
    expect(s.notifications.some((n) => /provisional/.test(n.body) && n.roles.includes('ops_manager'))).toBe(true);
    const again = importAirlineFile(s, airlineFile, as(s, 'BE-001'));
    expect(again).toMatchObject({ flights_created: [] });
    expect([s.flights.length, matchStatus(s.travelers[1]).fields]).toEqual([1, []]); // same flight, however it was typed
  });

  it('files uploaded before their airline was listed get their flight when the policy is imported', () => {
    const s = fresh();
    expect(importNusukFile(s, nusuk, as(s, 'BE-001')).unknown_airlines).toEqual(['SV', 'EK']);
    expect(s.flights).toEqual([]);
    expect(importAirlinePolicyFile(s, policy, as(s, 'ADM-001')).flights_created).toEqual(['SV 1821 · 3 Jun']);
    expect(s.travelers.map((t) => t.flight_id)).toEqual(['FLT-SV-1821-TBC', 'FLT-SV-1821-TBC', null]);
  });
});

describe("the airline's flight schedule (Ops)", () => {
  const at = new Date('2026-06-01T06:00:00Z').getTime(); // 09:00 Riyadh
  const HEAD = 'flight,flight_date,departure_time,baggage_cutoff_time,airport';
  let st; let OPSU; let BEU;
  const as = (u, now = at) => ({ user: u, now });
  beforeEach(() => {
    st = emptyStore({ storage: null, baseAccounts: true, demoData: false }).get();
    OPSU = st.users.find((u) => u.id === 'OPS-001');
    BEU = st.users.find((u) => u.id === 'BE-001');
    importAirlinePolicyFile(st, 'code,name,btic_codes\nSV,Saudia,065\nGA,Garuda Indonesia,126', as(st.users.find((u) => u.id === 'ADM-001')));
  });

  it('makes each departure with its departure, cut-off and airport; a cut-off later than the departure is the day before', () => {
    const r = fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,14:30,08:30,JED\nga981,2026-06-04,02:00,20:00,`, as(OPSU));
    expect(r).toMatchObject({ rows: 2, created: ['SV 1821 · 3 Jun', 'GA 981 · 4 Jun'], updated: [], linked: 0 });
    const sv = st.flights.find((f) => f.code === 'SV 1821');
    expect(sv).toMatchObject({ flight_date: '2026-06-03', departure_at: '2026-06-03T11:30:00.000Z', cut_off_at: '2026-06-03T05:30:00.000Z', airport_id: 'JED', cut_off_provisional: false, from_schedule: true });
    expect(st.flights.find((f) => f.code === 'GA 981').cut_off_at).toBe('2026-06-03T17:00:00.000Z'); // 20:00 on the 3rd
    expect(st.notifications.some((n) => n.title === 'Flight schedule uploaded' && n.roles.includes('backend'))).toBe(true);
  });

  it('one wrong line refuses the whole file, naming it', () => {
    const bad = (line, why) => expect(() => fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,14:30,08:30,JED\n${line}`, as(OPSU))).toThrowError(why);
    bad('XX 1,2026-06-03,10:00,04:00,', /line 3: airline XX is not in the airline policy/);
    bad('SV 1,2026-05-30,10:00,04:00,', /line 3: SV 1 on 2026-05-30 is in the past/);
    bad('SV 1,03/06/2026,10:00,04:00,', /line 3: "03\/06\/2026" is not a flight date/);
    bad('SV 1,2026-06-03,25:00,04:00,', /line 3: "25:00" is not a departure time/);
    bad('SV 1,2026-06-03,10:00,,', /line 3: "" is not a baggage cut-off time/);
    bad('SV 1821,2026-06-03,14:30,08:30,', /line 3: SV 1821 on 2026-06-03 is on two lines/);
    bad('SV 1,2026-06-03,10:00,04:00,RUH', /line 3: airport RUH is not known/);
    bad('SV 1,2026-06-01,10:00,08:00,', /line 3: the baggage cut-off of SV 1 on 2026-06-01 has already passed/);
    expect(st.flights).toHaveLength(0);
    expect(() => fl.importFlightSchedule(st, 'flight,flight_date\nSV 1,2026-06-03', as(OPSU))).toThrowError(/Missing: departure_time, baggage_cutoff_time/);
  });

  it('takes an optional destination; a file without one leaves the route as it is', () => {
    const TO = `${HEAD},destination`;
    fl.importFlightSchedule(st, `${TO}\nSV 1821,2026-06-03,14:30,08:30,JED,cgk\nGA 981,2026-06-04,14:00,08:00,,XQZ`, as(OPSU));
    const sv = st.flights.find((f) => f.code === 'SV 1821');
    expect(sv.route).toBe('JED → CGK');
    expect(destinationOf(st.flights.find((f) => f.code === 'GA 981'))).toBe('XQZ');
    expect(fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,14:30,08:30,JED`, as(OPSU)).unchanged).toHaveLength(1);
    expect(sv.route).toBe('JED → CGK');
    expect(fl.importFlightSchedule(st, `${TO}\nSV 1821,2026-06-03,14:30,08:30,JED,KNO`, as(OPSU)).updated).toHaveLength(1);
    expect(sv.route).toBe('JED → KNO');
    for (const bad of ['Jakarta', 'JED']) expect(() => fl.importFlightSchedule(st, `${TO}\nSV 1821,2026-06-03,14:30,08:30,JED,${bad}`, as(OPSU))).toThrowError(/line 2: .*destination/);
    expect(['JED → NDJ', 'ndj', 'Jeddah to Cairo', '', null].map((route) => destinationOf({ route }))).toEqual(['NDJ', 'NDJ', null, null, null]);
    expect([airportLabel('NDJ'), airportLabel('XQZ'), airportLabel(null)]).toEqual(["N'Djamena (NDJ)", 'XQZ', '']);
  });

  it('is Ops’ alone', () => {
    expect(() => fl.importFlightSchedule(st, `${HEAD}\nSV 1,2026-06-03,10:00,04:00,`, as(BEU))).toThrow(PermissionError);
  });

  it('holds pilgrims whose flight is not in it, tells Ops once, and links them when it arrives', () => {
    importNusukFile(st, 'nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark\n2700000101,Rami Aziz,K2000001,SV 1821,Burj Al Noor,1,,Aziziyah,,', as(BEU));
    importAirlineFile(st, 'booking_ref,passport,name,flight,boarding_pass_no\nSV2001,K2000001,Rami Aziz,SV 1821,BP1', as(BEU));
    be.importHajjMissionFile(st, 'passport,name,group_no\nK2000001,Rami Aziz,G1', as(BEU));
    const t = st.travelers[0];
    expect(st.flights).toHaveLength(0);
    expect(t.flight_id).toBeNull();
    expect(st.notifications.filter((n) => n.title === 'Flight not in the schedule: SV 1821')).toHaveLength(1);
    expect(() => be.matchAndVerify(st, t.id, as(BEU))).toThrowError(/not in the flight schedule yet/);
    const r = fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,14:30,08:30,JED`, as(OPSU));
    expect(r.linked).toBe(1);
    expect(t.flight_id).toBe(st.flights[0].id);
    be.matchAndVerify(st, t.id, as(BEU));
    expect(t.data_verified).toBe(true);
  });

  it('a departure already here is updated, its window follows; a cancelled one is left alone', () => {
    fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,14:30,08:30,JED\nSV 1822,2026-06-03,16:00,10:00,`, as(OPSU));
    fl.cancelFlight(st, st.flights.find((f) => f.code === 'SV 1822').id, { reason: 'Airline cancelled' }, as(OPSU));
    const r = fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,15:30,09:00,JED\nSV 1822,2026-06-03,17:00,11:00,`, as(OPSU, at + 3600e3));
    expect(r).toMatchObject({ created: [], updated: ['SV 1821 · 3 Jun'], skipped: ['SV 1822 · 3 Jun'] });
    const sv = st.flights.find((f) => f.code === 'SV 1821');
    expect(sv).toMatchObject({ cut_off_at: '2026-06-03T06:00:00.000Z', window_start_at: '2026-06-02T18:00:00.000Z', departure_at: '2026-06-03T12:30:00.000Z' });
    expect(fl.importFlightSchedule(st, `${HEAD}\nSV 1821,2026-06-03,15:30,09:00,JED`, as(OPSU, at + 7200e3)).unchanged).toEqual(['SV 1821 · 3 Jun']);
  });
});
