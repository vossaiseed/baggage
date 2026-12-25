/** Prohibited items, Phase 3 (docs/prohibited-items-plan.md §8): refused bags, the 30-minute warning and the Admin's item list. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import { PermissionError } from '../../shared/rbac.js';
import { ITEM_OUTCOMES, PROHIBITED_ITEM_TYPES } from '../../shared/constants.js';
import { validateState } from '../../shared/seed/validate.js';
import { mergeStates } from '../../shared/sync/merge.js';
import { advanceBag, holdForCancelledFlight, refuseAtScreening } from '../../shared/services/bagService.js';
import * as fl from '../../shared/services/flightService.js';
import { raiseException } from '../../shared/services/exceptionService.js';
import * as tv from '../../shared/services/transportVoucherService.js';
import * as wh from '../../shared/services/warehouseService.js';
import * as tr from '../../shared/services/transportService.js';
import * as sc from '../../shared/services/securityCheckService.js';
import * as types from '../../shared/services/itemTypeService.js';
import { trackingFor, notificationsFor } from '../../shared/services/travelerService.js';
import { opsReport } from '../../shared/services/reportService.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const MIN = 60e3;
const WH = 'WH-MAKKAH';
const [STORE, TRAVELER, , AUTHORITIES] = ITEM_OUTCOMES;
const REFUSED = 'Refused at Screening';

let s; let WM; let TM; let OPS; let ADM; let t; let ids; let who;
const c = (user = WM) => ({ user, now: (t += 1000) });
const bag = (id = ids[0]) => s.bags.find((b) => b.id === id);
const flight = () => s.flights.find((f) => f.id === who.flight_id);
const toRole = (role) => s.notifications.filter((n) => n.roles.includes(role));
const item = (type = 'Power bank or loose battery', id = ids[0]) => sc.addItem(s, id, { type, description: 'Black', quantity: 1 }, c());
const refuse = (id = ids[0]) => sc.refuseBag(s, id, { reason: 'Battery cannot be removed', place: 'Rack R-04' }, c());

beforeEach(() => {
  t = NOW;
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  [WM, TM, OPS, ADM] = ['WM-001', 'TM-001', 'OPS-001', 'ADM-001'].map((id) => s.users.find((u) => u.id === id));
  who = s.travelers.find((x) => x.nusuk_id === '2000000001');
  s.bags = s.bags.filter((b) => b.flight_id !== who.flight_id && b.traveler_id !== who.id);
  s.exceptions = [];
  ids = ['BAG-900001', 'BAG-900002', 'BAG-900003'];
  ids.forEach((id, i) => s.bags.push(makeBag({
    id, traveler_id: who.id, flight_id: who.flight_id, warehouse_id: WH, status: 'Received at Warehouse', airline_tag_no: `065900000${i}`, weight_kg: 20,
  })));
});

/** An airport truck with these bags on it. */
const loaded = (...bagIds) => {
  const trip = tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-002' }, c(TM));
  wh.scanAirportTruck(s, trip.id, { value: 'TRK-002', method: 'HANDHELD' }, c());
  wh.screenBags(s, bagIds, c());
  wh.loadBagsOntoTruck(s, trip.id, { bagIds, counted: bagIds.length }, c());
  return trip;
};

describe('a refused bag', () => {
  it('needs a reason and a place, must be set aside first, and only the Warehouse Manager may do it', () => {
    expect(() => refuse()).toThrow(/not set aside/);
    sc.setAside(s, ids[0], c());
    expect(() => sc.refuseBag(s, ids[0], { place: 'R-04' }, c())).toThrow(/why/);
    expect(() => sc.refuseBag(s, ids[0], { reason: 'Battery glued in' }, c())).toThrow(/where the bag is kept/);
    expect(bag().status).toBe('Received at Warehouse');
    for (const u of [TM, OPS, ADM]) {
      expect(() => sc.refuseBag(s, ids[0], { reason: 'Battery glued in', place: 'R-04' }, c(u))).toThrow(PermissionError);
      expect(() => refuseAtScreening(s, ids[0], c(u))).toThrow(PermissionError);
    }
  });

  it('leaves every warehouse list, is told to Ops, Backend and the traveler, and cannot be moved on', () => {
    sc.setAside(s, ids[0], c());
    item();
    refuse();
    expect(bag()).toMatchObject({ status: REFUSED, security_check: { status: 'Refused', result: 'refused', place: 'Rack R-04', refused_from: 'Received at Warehouse', closed_by: 'WM-001' } });
    expect(sc.setAsideQueue(s, WM)).toEqual([]);
    expect(wh.screeningQueue(s, WM).flatMap((g) => g.bags.map((b) => b.id))).toEqual(ids.slice(1));
    expect(sc.refusedBags(s, WM).map((r) => r.bag.id)).toEqual([ids[0]]);
    expect(s.exceptions.filter((e) => e.type === 'Prohibited Item')).toEqual([]);
    expect(toRole('ops_manager').at(-1).link).toBe('#/items');
    expect(toRole('ops_manager').at(-1).title).toContain('Bag refused');
    expect(toRole('backend').at(-1).title).toContain('0659000000 will not fly');
    expect(notificationsFor(s, who.id).filter((n) => /cannot travel/.test(n.title + n.body)).map((n) => n.channel).sort()).toEqual(['in-app', 'sms']);
    expect(() => advanceBag(s, ids[0], 'Screened', c())).toThrow();
    expect(() => sc.clearBag(s, ids[0], { tagAttached: true, rescreened: true }, c())).toThrow();
    expect(() => sc.setAside(s, ids[0], c())).toThrow();
    expect(() => item()).toThrow();
    expect(() => refuse()).toThrow();
    expect(validateState(s)).toEqual([]);
  });

  it('is accounted for: the flight can close', () => {
    sc.setAside(s, ids[0], c());
    s.bags.filter((b) => ids.slice(1).includes(b.id)).forEach((b) => { b.status = 'Loaded on Aircraft'; });
    expect(fl.closureChecklist(s, who.flight_id, OPS, { now: t }).canClose).toBe(false);
    refuse();
    const check = fl.closureChecklist(s, who.flight_id, OPS, { now: t });
    expect(check).toMatchObject({ canClose: true, counts: { refused: 1, toMove: 0, loaded: 2 } });
    fl.closeFlight(s, who.flight_id, {}, c(OPS));
    expect(flight().status).toBe('Completed');
    // the bag is still ours after the flight closed
    sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c());
    expect(bag().status).toBe('Returned to Traveler');
  });

  it('goes back to the traveler with ID and signature, and the items still inside go with it', () => {
    sc.setAside(s, ids[0], c());
    const kept = item();
    const inside = item('Sharp object');
    sc.removeItem(s, kept.id, { witness: 'Omar Saleh', outcome: STORE, place: 'A-14' }, c());
    refuse();
    expect(() => sc.returnRefused(s, ids[0], { signature: 'Ahmed' }, c())).toThrow(/ID check/);
    expect(() => sc.returnRefused(s, ids[0], { idChecked: true, signature: ' ' }, c())).toThrow(/signature/);
    expect(inside.status).toBe('Found');
    sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c());
    expect(inside).toMatchObject({ status: 'Removed', outcome: TRAVELER, given_to: 'Ahmed', removed_by: 'WM-001' });
    expect(sc.isInStore(kept)).toBe(true); // stays in the store until it is given back
    expect(sc.refusedBags(s, WM)).toEqual([]);
    expect(() => sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c())).toThrow(/not refused/);
  });

  it('with a dangerous item: the traveler is not told, only the authorities may take it, and the flight can close without Ops', () => {
    sc.setAside(s, ids[0], c());
    const weapon = item('Weapon');
    const told = notificationsFor(s, who.id).length;
    refuse();
    expect(notificationsFor(s, who.id)).toHaveLength(told);
    expect(toRole('ops_manager').at(-1).body).toContain('has not been told');
    const seen = trackingFor(s, who.id, { now: t });
    expect(seen.shown[ids[0]]).toBe('Received at Warehouse');
    expect(seen.side).toBeNull();
    expect(() => sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c())).toThrow(/authorities/);
    expect(() => sc.handToAuthorities(s, ids[0], { officer: 'Lt. Saleh' }, c())).toThrow(/reference/);
    sc.handToAuthorities(s, ids[0], { officer: 'Lt. Saleh', reference: 'P-77' }, c());
    expect(bag().status).toBe(REFUSED);
    expect(weapon).toMatchObject({ status: 'Removed', outcome: AUTHORITIES, officer: 'Lt. Saleh', reference: 'P-77' });
    expect(sc.refusedBags(s, WM)).toEqual([]);
    expect(() => sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c())).toThrow(/already handed/);
    s.bags.filter((b) => ids.slice(1).includes(b.id)).forEach((b) => { b.status = 'Loaded on Aircraft'; });
    expect(fl.closureChecklist(s, who.flight_id, OPS, { now: t }).canClose).toBe(true);
  });

  it('a refused bag whose dangerous item went to the authorities goes back to the traveler without Ops', () => {
    sc.setAside(s, ids[0], c());
    const weapon = item('Weapon');
    sc.removeItem(s, weapon.id, { witness: 'Omar Saleh', outcome: AUTHORITIES, officer: 'Lt. Saleh', reference: 'P-77' }, c());
    refuse();
    expect(sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c()).status).toBe('Returned to Traveler');
  });

  it('an old open Prohibited Item exception (from before this change) does not hold the flight', () => {
    sc.setAside(s, ids[0], c());
    item();
    refuse();
    s.bags.filter((b) => ids.slice(1).includes(b.id)).forEach((b) => { b.status = 'Loaded on Aircraft'; });
    raiseException(s, { type: 'Prohibited Item', severity: 'High', bag_id: ids[0], flight_id: who.flight_id, notes: 'old' }, c());
    const list = fl.closureChecklist(s, who.flight_id, OPS, { now: t });
    expect(list.canClose).toBe(true);
    expect(list.warnings.some((e) => e.type === 'Prohibited Item')).toBe(true);
  });

  it('does not stop the traveler’s other bags on Track, or hide the receipt', () => {
    sc.setAside(s, ids[0], c());
    refuse();
    s.bags.filter((b) => ids.slice(1).includes(b.id)).forEach((b) => { b.status = 'Received at Airport'; });
    const seen = trackingFor(s, who.id, { now: t });
    expect(seen).toMatchObject({ side: null, shown: { [ids[0]]: REFUSED } });
    expect(seen.stages.map((x) => x.done)).toEqual([true, true, false]);
    expect(seen.receipt.bags).toHaveLength(3);
    s.bags = s.bags.filter((b) => !ids.slice(1).includes(b.id));
    expect(trackingFor(s, who.id, { now: t }).side).toBe(REFUSED);
  });

  it('is counted in the Ops report', () => {
    sc.setAside(s, ids[0], c());
    refuse();
    expect(opsReport(s, OPS, { now: t + 1000, sinceHours: 24 }).security).toMatchObject({ bagsChecked: 1, refused: 1 });
  });
});

describe('a refused bag and the airport truck', () => {
  it('comes off a truck that has not left, and the truck leaves with the others', () => {
    const trip = loaded(...ids);
    bag(ids[1]).security_check = { status: 'Open', opened_at: new Date(t).toISOString(), since: new Date(t).toISOString() }; // another device found a problem meanwhile
    expect(() => tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-1', idChecked: true }, c())).toThrow(/must be cleared first/);
    refuse(ids[1]);
    expect(trip.bag_ids).toEqual([ids[0], ids[2]]);
    tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-1', idChecked: true }, c());
    tr.departForAirport(s, trip.id, c(TM));
    expect(ids.map((id) => bag(id).status)).toEqual(['In Transit to Airport', REFUSED, 'In Transit to Airport']);
  });

  it('an emptied closed load is opened again, so the truck is not stuck', () => {
    const trip = loaded(ids[0]);
    tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-1', idChecked: true }, c());
    bag().security_check = { status: 'Open', opened_at: new Date(t).toISOString(), since: new Date(t).toISOString() };
    refuse();
    expect(trip).toMatchObject({ status: 'Dispatched', bag_ids: [] });
    wh.screenBags(s, [ids[1]], c());
    wh.loadBagsOntoTruck(s, trip.id, { bagIds: [ids[1]], counted: 1 }, c());
    expect(() => tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-1', idChecked: true, counted: 1 }, c())).toThrow(/new seal/);
    tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-2', idChecked: true, counted: 1 }, c());
    tr.departForAirport(s, trip.id, c(TM));
    expect(bag(ids[1]).status).toBe('In Transit to Airport');
  });

  it('two devices: one refused it, the other loaded it: the truck drops it from its list, or stops', () => {
    const trip = loaded(ids[0], ids[1]);
    bag().status = REFUSED; // the refusal arrived from the other device
    bag().security_check = { status: 'Refused', closed_at: new Date(t).toISOString() };
    tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-1', idChecked: true }, c());
    expect(trip.bag_ids).toEqual([ids[1]]);

    trip.status = 'Dispatched';
    bag(ids[1]).security_check = { status: 'Refused', closed_at: new Date(t).toISOString() }; // here the loading won
    expect(() => tv.issueVoucher(s, trip.id, { sealNo: 'SEAL-1', idChecked: true }, c())).toThrow(/must be cleared first/);
    expect(() => sc.clearBag(s, ids[1], { tagAttached: true, rescreened: true, note: 'x' }, c())).toThrow(/refuse it again/);
    refuse(ids[1]);
    expect(trip.bag_ids).toEqual([]);
  });
});

describe('a refused bag and a cancelled flight', () => {
  it('is not held or rebooked, and does not stop its traveler from following the other bags', () => {
    sc.setAside(s, ids[0], c());
    refuse();
    const target = s.flights.find((f) => f.id !== who.flight_id && f.status !== 'Cancelled' && f.airline_code === flight().airline_code)
      || s.flights.find((f) => f.id !== who.flight_id && !['Cancelled', 'Completed'].includes(f.status));
    fl.cancelFlight(s, who.flight_id, { reason: 'Technical' }, c(OPS));
    expect(() => holdForCancelledFlight(s, ids[0], c())).toThrow();
    wh.holdBags(s, ids.slice(1), { rack: 'R-01' }, c());
    const r = fl.rebookBags(s, { bagIds: ids.slice(1), newFlightId: target.id }, c(OPS));
    expect(r.travelersMoved).toEqual([who.id]);
    expect(bag().status).toBe(REFUSED);
    expect(sc.returnRefused(s, ids[0], { idChecked: true, signature: 'Ahmed' }, c()).status).toBe('Returned to Traveler');
  });

  it('a set-aside bag of a cancelled flight goes to Holding, not to refused', () => {
    sc.setAside(s, ids[0], c());
    flight().status = 'Cancelled';
    expect(() => refuse()).toThrow(/Holding/);
  });
});

describe('the 30-minute warning', () => {
  const at = (minutes) => { t = new Date(flight().cut_off_at).getTime() - 120 * MIN - minutes * MIN; return { user: WM, now: t }; };
  const warnings = () => toRole('ops_manager').filter((n) => n.title.startsWith('Bag may miss'));

  it('tells Ops once per bag, and again only when the cut-off moves', () => {
    sc.setAside(s, ids[0], c());
    expect(sc.warnLate(s, at(31))).toBe(0);
    expect(sc.lateSetAside(s, OPS, { now: t })).toEqual([]);
    expect(sc.warnLate(s, at(30))).toBe(1);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0].body).toContain('must leave in 30 min');
    expect(sc.warnLate(s, at(10))).toBe(0);
    expect(sc.lateSetAside(s, OPS, { now: t }).map((r) => r.bag.id)).toEqual([ids[0]]);
    flight().cut_off_at = new Date(new Date(flight().cut_off_at).getTime() + 5 * 3600e3).toISOString();
    expect(sc.lateSetAside(s, OPS, { now: t })).toEqual([]);
    expect(sc.warnLate(s, at(-5))).toBe(1);
    expect(warnings().at(-1).body).toContain('should already have left');
  });

  it('is silent for a cleared or refused bag, and only the warehouse may send it', () => {
    sc.setAside(s, ids[0], c());
    sc.setAside(s, ids[1], c());
    sc.clearBag(s, ids[0], { tagAttached: true, rescreened: true, note: 'Nothing' }, c());
    refuse(ids[1]);
    expect(sc.warnLate(s, at(5))).toBe(0);
    expect(() => sc.warnLate(s, { user: OPS, now: t })).toThrow(PermissionError);
  });

  it('gives the level the screens colour by', () => {
    const row = { leaveBy: NOW };
    expect([31, 30, 0, -1].map((m) => sc.timeLeft(row, NOW - m * MIN).level)).toEqual([null, 'soon', 'soon', 'late']);
    expect(sc.timeLeft({ leaveBy: null }, NOW)).toEqual({ minutes: null, level: null });
  });
});

describe('the item list the Admin edits', () => {
  it('starts as the built-in list and only the Admin may change it', () => {
    expect(types.itemTypes(s).map((x) => x.name)).toEqual(PROHIBITED_ITEM_TYPES.map((x) => x.name));
    for (const u of [WM, OPS, TM]) expect(() => types.addItemType(s, { name: 'Hoverboard' }, c(u))).toThrow(PermissionError);
    types.addItemType(s, { name: '  Hoverboard ', dangerous: false }, c(ADM));
    expect(types.listItemTypes(s, ADM).at(-1)).toEqual({ name: 'Hoverboard', dangerous: false, hidden: false, locked: false, added: true, records: 0 });
    expect(s.auditLog.at(-1).action).toBe('item_type.add');
    for (const bad of ['', 'ab', '__proto__', 'x'.repeat(61)]) expect(() => types.addItemType(s, { name: bad }, c(ADM)), bad).toThrow(/3 to 60/);
    expect(() => types.addItemType(s, { name: 'hoverBOARD' }, c(ADM))).toThrow(/already in the list/);
    expect(() => types.addItemType(s, { name: 'weapon' }, c(ADM))).toThrow(/already in the list/);
  });

  it('a change applies to new records only', () => {
    types.addItemType(s, { name: 'Hoverboard' }, c(ADM));
    sc.setAside(s, ids[0], c());
    const before = item('Hoverboard');
    types.updateItemType(s, 'Hoverboard', { dangerous: true }, c(ADM));
    const after = item('Hoverboard');
    expect([before.dangerous, after.dangerous]).toEqual([false, true]);
    expect(s.notifications.filter((n) => /Dangerous item: Hoverboard/.test(n.title))).toHaveLength(1);
    types.updateItemType(s, 'Hoverboard', { hidden: true }, c(ADM));
    expect(() => item('Hoverboard')).toThrow(/Choose the type/);
    expect(types.listItemTypes(s, ADM).at(-1)).toMatchObject({ hidden: true, dangerous: true, records: 2 });
    expect(() => types.addItemType(s, { name: 'Hoverboard' }, c(ADM))).toThrow(/hidden/);
  });

  it('the dangerous starting types and "Other" cannot be weakened', () => {
    for (const name of ['Weapon', 'Suspected drugs', 'Other']) {
      expect(() => types.updateItemType(s, name, { hidden: true }, c(ADM)), name).toThrow(/cannot be changed/);
      expect(() => types.updateItemType(s, name, { dangerous: false }, c(ADM)), name).toThrow(/cannot be changed/);
    }
    s.itemTypes = { Weapon: { dangerous: false, hidden: true } }; // even if somebody writes it into the shared data
    expect(types.itemTypes(s).find((x) => x.name === 'Weapon')).toMatchObject({ dangerous: true, hidden: false });
  });

  it('two Admins at once keep both changes', () => {
    const base = JSON.parse(JSON.stringify(s));
    const other = JSON.parse(JSON.stringify(s));
    types.addItemType(s, { name: 'Hoverboard' }, c(ADM));
    types.addItemType(other, { name: 'Drone' }, { user: ADM, now: t });
    expect(Object.keys(mergeStates(base, s, other).itemTypes).sort()).toEqual(['Drone', 'Hoverboard']);
  });
});
