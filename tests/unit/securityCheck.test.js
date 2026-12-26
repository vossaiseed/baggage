/** Prohibited items at screening (docs/prohibited-items-plan.md §4–§5): a bag with an item cannot reach the airport truck by any route. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import { ROLE_IDS, PermissionError } from '../../shared/rbac.js';
import { ITEM_OUTCOMES } from '../../shared/constants.js';
import { validateState } from '../../shared/seed/validate.js';
import { mergeStates } from '../../shared/sync/merge.js';
import { renumberClashes } from '../../shared/sync/clashes.js';
import { securityBlock } from '../../shared/securityBlock.js';
import { advanceBag, holdForCancelledFlight } from '../../shared/services/bagService.js';
import * as tv from '../../shared/services/transportVoucherService.js';
import * as wh from '../../shared/services/warehouseService.js';
import * as tr from '../../shared/services/transportService.js';
import * as sc from '../../shared/services/securityCheckService.js';
import { trackingFor, notificationsFor } from '../../shared/services/travelerService.js';
import { travelerDetail } from '../../shared/services/collectionDataService.js';
import { opsReport, toCsv } from '../../shared/services/reportService.js';
import { airportPlan } from '../../shared/services/truckTimingService.js';
import { truckTimes } from '../../shared/services/truckTimesService.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const WH = 'WH-MAKKAH';
const [STORE, TRAVELER, DESTROYED, AUTHORITIES] = ITEM_OUTCOMES;
const OK = { tagAttached: true, rescreened: true };

let s; let WM; let TM; let OPS; let t; let ids;
/** every call is a second later than the one before */
const c = (user = WM) => ({ user, now: (t += 1000) });
const bag = (id = ids[0]) => s.bags.find((b) => b.id === id);
const ops = () => s.notifications.filter((n) => n.roles?.includes('ops_manager') || n.role === 'ops_manager');
const powerBank = (id = ids[0]) => sc.addItem(s, id, { type: 'Power bank or loose battery', description: 'Black', quantity: 1 }, c());
const store = (item) => sc.removeItem(s, item.id, { witness: 'Omar Saleh', outcome: STORE, place: 'A-14' }, c());

beforeEach(() => {
  t = NOW;
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  s.bags = s.bags.filter((b) => b.status !== 'Received at Warehouse' && b.status !== 'Screened'); // only the bags below are at the warehouse
  [WM, TM, OPS] = ['WM-001', 'TM-001', 'OPS-001'].map((id) => s.users.find((u) => u.id === id));
  const who = s.travelers.find((x) => x.nusuk_id === '2000000001');
  ids = ['BAG-900001', 'BAG-900002', 'BAG-900003'];
  ids.forEach((id, i) => s.bags.push(makeBag({
    id, traveler_id: who.id, flight_id: who.flight_id, warehouse_id: WH, status: 'Received at Warehouse', airline_tag_no: `065900000${i}`, weight_kg: 20,
  })));
});

const airportTruck = () => {
  const trip = tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-002' }, c(TM));
  wh.scanAirportTruck(s, trip.id, { value: 'TRK-002', method: 'HANDHELD' }, c());
  return trip;
};

describe('the normal case', () => {
  it('records the item against the airline tag, and lets the bag on only after it is removed and cleared', () => {
    sc.setAside(s, ids[0], c());
    const item = powerBank();
    expect(item).toMatchObject({ id: 'PRH-000001', airline_tag_no: '0659000000', bag_id: ids[0], traveler_id: bag().traveler_id, flight_id: bag().flight_id, warehouse_id: WH, quantity: 1, status: 'Found', found_by: 'WM-001' });
    expect(bag().status).toBe('Received at Warehouse'); // no new status

    expect(() => sc.clearBag(s, ids[0], OK, c())).toThrow(/Not removed yet: Power bank/);
    store(item);
    expect(item).toMatchObject({ status: 'Removed', outcome: STORE, place: 'A-14', removed_by: 'WM-001' });
    expect(() => sc.clearBag(s, ids[0], { tagAttached: true }, c())).toThrow(/Screen the bag again/);
    expect(() => sc.clearBag(s, ids[0], { rescreened: true }, c())).toThrow(/tag is still on it/);
    sc.clearBag(s, ids[0], { ...OK, witness: 'Sami', weightAfter: '19.5' }, c());
    expect(bag()).toMatchObject({ status: 'Screened', weight_kg: 20, security_check: { status: 'Clear', result: 'items_removed', witness: 'Sami', weight_after_kg: 19.5 } });
    expect(wh.loadingQueue(s, WM).groups.flatMap((g) => g.bags.map((b) => b.id))).toEqual([ids[0]]);
    expect(validateState(s)).toEqual([]);
    expect(['security.set_aside', 'security.item_found', 'security.item_removed', 'security.clear'].every((a) => s.auditLog.some((x) => x.action === a))).toBe(true);
  });

  it('nothing found needs a note', () => {
    sc.setAside(s, ids[0], c());
    expect(() => sc.clearBag(s, ids[0], OK, c())).toThrow(/short note/);
    sc.clearBag(s, ids[0], { ...OK, note: 'Metal bottle' }, c());
    expect(bag().security_check.result).toBe('nothing_found');
  });

  it('a wrong record stays, marked, and no longer blocks', () => {
    sc.setAside(s, ids[0], c());
    const item = powerBank();
    expect(() => sc.markMistake(s, item.id, '', c())).toThrow(/why/);
    sc.markMistake(s, item.id, 'It was a radio', c());
    expect(s.prohibitedItems).toHaveLength(1);
    expect(sc.bagCheck(s, WM, ids[0])).toMatchObject({ live: [], blocked: null, setAside: true });
  });

  it('a second problem starts a new check and keeps the first in the history', () => {
    sc.setAside(s, ids[0], c()); store(powerBank()); sc.clearBag(s, ids[0], OK, c());
    sc.setAside(s, ids[0], c()); // now from Loading: the bag is Screened
    expect(bag().status).toBe('Screened');
    expect(sc.bagCheck(s, WM, ids[0]).items).toEqual([]); // the old item is not this check's work
    expect(bag().security_check.previous).toHaveLength(1);
    expect(wh.loadingQueue(s, WM).waiting).toBe(0);
    sc.clearBag(s, ids[0], { ...OK, note: 'Nothing more' }, c());
    expect(wh.loadingQueue(s, WM).waiting).toBe(1);
  });
});

describe('what must be filled in', () => {
  beforeEach(() => sc.setAside(s, ids[0], c()));

  it('type, a whole quantity, and a description where it matters', () => {
    const add = (over) => () => sc.addItem(s, ids[0], { type: 'Sharp object', quantity: 1, ...over }, c());
    expect(add({ type: '' })).toThrow(/type of item/);
    for (const quantity of ['', 0, -1, 1.5, undefined]) expect(add({ quantity })).toThrow(/how many/);
    expect(add({ type: 'Other' })).toThrow(/Describe/);
    expect(add({ type: 'Weapon' })).toThrow(/Describe/);
    expect(s.prohibitedItems).toEqual([]);
    expect(add({})).not.toThrow();
  });

  it('each place an item can go asks for its own proof', () => {
    const item = powerBank();
    const remove = (input) => () => sc.removeItem(s, item.id, { witness: 'Omar Saleh', ...input }, c());
    expect(remove({})).toThrow(/where the item went/);
    expect(remove({ outcome: STORE })).toThrow(/box or shelf/);
    expect(remove({ outcome: TRAVELER, givenTo: 'Ahmed' })).toThrow(/ID/);
    expect(remove({ outcome: DESTROYED })).toThrow(/note/);
    expect(remove({ outcome: AUTHORITIES, officer: 'A' })).toThrow(/reference/);
    expect(item.status).toBe('Found');
    expect(remove({ outcome: TRAVELER, givenTo: 'Ahmed', idChecked: true })).not.toThrow();
    expect(remove({ outcome: STORE, place: 'B' })).toThrow(/already/);
  });
});

describe('Record prohibited item in one step (Monitor and Screening)', () => {
  it('lists the bags here that can still be checked, set-aside ones too, and no other warehouse or stage', () => {
    sc.setAside(s, ids[1], c());
    bag(ids[2]).status = 'Loaded to Airport Truck';
    expect(sc.checkableBags(s, WM).map((r) => [r.bag.id, r.setAside])).toEqual([[ids[0], false], [ids[1], true]]);
    expect(sc.checkableBags(s, { ...WM, warehouse_id: 'WH-OTHER' })).toEqual([]);
    expect(() => sc.checkableBags(s, OPS)).toThrow(PermissionError);
  });

  it('sets the bag aside and records the item together; a bag already set aside just gets the item', () => {
    const item = sc.recordItem(s, ids[0], { type: 'Power bank or loose battery', quantity: 2, description: 'White' }, c());
    expect(item).toMatchObject({ bag_id: ids[0], airline_tag_no: '0659000000', quantity: 2, status: 'Found' });
    expect(sc.bagCheck(s, WM, ids[0])).toMatchObject({ setAside: true });
    const second = sc.recordItem(s, ids[0], { type: 'Lighter or matches', quantity: 1 }, c());
    expect(sc.bagCheck(s, WM, ids[0]).live.map((i) => i.id)).toEqual([item.id, second.id]);
    expect(s.auditLog.filter((e) => e.action === 'security.set_aside')).toHaveLength(1);
  });

  it('a refused form changes nothing: the bag is not set aside and no record is left', () => {
    for (const input of [{}, { type: 'Power bank or loose battery' }, { type: 'Other', quantity: 1 }, { type: 'Lighter or matches', quantity: 1, photo: 'x' }]) {
      expect(() => sc.recordItem(s, ids[0], input, c())).toThrow();
    }
    expect(sc.bagCheck(s, WM, ids[0])).toMatchObject({ setAside: false });
    expect(s.prohibitedItems || []).toEqual([]);
    expect(() => sc.recordItem(s, 'BAG-NOPE', { type: 'Other', description: 'x', quantity: 1 }, c())).toThrow(/not found/);
    expect(() => sc.recordItem(s, ids[0], { type: 'Other', description: 'x', quantity: 1 }, c(OPS))).toThrow(PermissionError);
  });

  it('a dangerous item recorded in one step tells Ops at once, like Add item', () => {
    sc.recordItem(s, ids[0], { type: 'Weapon', description: 'Knife', quantity: 1 }, c());
    expect(s.exceptions.some((e) => e.type === 'Prohibited Item')).toBe(false);
    expect(ops().some((n) => /Dangerous item: Weapon/.test(n.title))).toBe(true);
  });
});

describe('the bag is scanned before an item is recorded', () => {
  const scan = (value, over = {}, opts = undefined, user = WM) => sc.scanBagForCheck(s, { value, method: 'HANDHELD', symbology: 'ITF', device_id: 'DEV-1', ...over }, c(user), opts);
  const last = () => s.scanEvents.at(-1);
  const item = (id = ids[0]) => sc.recordItem(s, id, { type: 'Lighter or matches', quantity: 1 }, c());

  it('finds the bag, records the scan and changes nothing on the bag; the item then carries the scan', () => {
    const before = JSON.stringify(bag());
    const r = scan('0659000000');
    expect(r).toMatchObject({ ok: true, bag: { id: ids[0] } });
    expect(JSON.stringify(bag())).toBe(before);
    expect(last()).toMatchObject({ step: sc.BAG_SCAN_STEP, method: 'HANDHELD', result: 'OK', bag_id: ids[0], user_id: 'WM-001', flight_id: bag().flight_id });
    expect(item().bag_scan).toEqual({ at: last().at, by: 'WM-001', method: 'HANDHELD' });
    expect(sc.addItem(s, ids[0], { type: 'Sharp object', quantity: 1 }, c()).bag_scan.at).toBe(last().at); // one scan per check
    expect(sc.itemLedger(s, OPS)[0]).toMatchObject({ bag_scan_method: 'HANDHELD', bag_scanned_by: 'WM-001', bag_scanned_at: last().at });
    expect(validateState(s)).toEqual([]);
  });

  it('refuses a wrong bag with the exact reason, and records that too', () => {
    bag(ids[1]).status = 'Loaded to Airport Truck';
    bag(ids[2]).warehouse_id = 'WH-OTHER';
    const n = s.scanEvents.length;
    for (const [value, result, why, opts] of [
      ['12', 'INVALID_FORMAT', /not a 10-digit/], ['0659999999', 'UNKNOWN', /No bag has tag/], ['0659000001', 'WRONG_STEP', /Loaded to Airport Truck/],
      ['0659000002', 'WRONG_STEP', /not in your warehouse/], ['0659000001', 'WRONG_STEP', /not the bag that is open \(0659000000\)/, { bagId: ids[0] }],
    ]) {
      const r = scan(value, {}, opts);
      expect(r).toMatchObject({ ok: false, result, bag: null });
      expect(r.message).toMatch(why);
      expect(last()).toMatchObject({ result, note: r.message });
    }
    expect(s.scanEvents).toHaveLength(n + 5);
    s.flights.find((f) => f.id === bag().flight_id).status = 'Cancelled';
    expect(scan('0659000000').message).toMatch(/Holding/);
    expect(() => scan('0659000000', {}, undefined, OPS)).toThrow(PermissionError);
  });

  it('a new check needs a new scan', () => {
    scan('0659000000');
    store(item()); sc.clearBag(s, ids[0], OK, c());
    expect(sc.bagCheck(s, WM, ids[0]).scan).toBeNull();
    sc.setAside(s, ids[0], c());
    expect(sc.bagCheck(s, WM, ids[0]).scan).toBeNull();
    scan('0659000000', { method: 'MANUAL' });
    expect(sc.bagCheck(s, WM, ids[0]).scan.method).toBe('MANUAL');
  });

  it('Ops sees every scan and what came of it, and is told of every item', () => {
    scan('0659999999'); scan('0659000001'); scan('0659000000');
    const i = item();
    expect(sc.bagScans(s, OPS).map((r) => r.outcome)).toEqual(['Recorded: Lighter or matches × 1', 'No item recorded', 'Not accepted: No bag has tag 0659999999.']);
    expect(sc.bagScans(s, OPS, { query: '9000001' }).map((r) => r.bag.id)).toEqual([ids[1]]);
    expect(sc.bagScans(s, { ...WM, id: 'WM-X', warehouse_id: 'WH-OTHER' })).toEqual([]);
    expect(() => sc.bagScans(s, TM)).toThrow(PermissionError);
    expect(ops().at(-1)).toMatchObject({ title: 'Prohibited item: Lighter or matches', severity: 'info', link: '#/items' });
    expect(ops().at(-1).body).toMatch(/0659000000.*scanned with the handheld/);
    expect(s.exceptions.some((e) => e.type === 'Prohibited Item')).toBe(false); // told, not asked
    expect(sc.checkOf(i, bag()).status).toBe('Open');
    store(i); sc.clearBag(s, ids[0], OK, c());
    sc.setAside(s, ids[0], c()); // a later check does not reopen the first case
    expect(sc.checkOf(i, bag()).status).toBe('Clear');
  });
});

describe('witness and photos (Phase 1 of the records upgrade)', () => {
  const PHOTO = `data:image/jpeg;base64,${'A'.repeat(200)}`;

  it('an item is removed only with a witness, who is someone else; the record and the audit keep the name', () => {
    sc.setAside(s, ids[0], c());
    const item = powerBank();
    const remove = (witness) => () => sc.removeItem(s, item.id, { outcome: STORE, place: 'A-14', witness }, c());
    expect(remove(undefined)).toThrow(/witness/);
    expect(remove('   ')).toThrow(/witness/);
    expect(remove(WM.name.toUpperCase())).toThrow(/someone else/);
    expect(remove(` ${WM.id} `)).toThrow(/someone else/);
    expect(item.status).toBe('Found');
    remove('Omar Saleh')();
    expect(item).toMatchObject({ status: 'Removed', witness: 'Omar Saleh', removed_by: 'WM-001' });
    expect(s.auditLog.at(-1)).toMatchObject({ action: 'security.item_removed', after: { witness: 'Omar Saleh' } });
    const [row] = sc.itemLedger(s, WM);
    expect(row).toMatchObject({ witness: 'Omar Saleh', photos: '0' });
    expect(toCsv([...sc.ITEM_COLUMNS], [row]).split('\n')[0]).toContain('witness,photos');
  });

  it('a photo can be saved with the item, and added later, also after removal; never more than three', () => {
    sc.setAside(s, ids[0], c());
    const item = sc.addItem(s, ids[0], { type: 'Power bank or loose battery', quantity: 1, photo: PHOTO }, c());
    expect(item.photos).toEqual([{ data: PHOTO, by: 'WM-001', at: expect.any(String) }]);
    store(item);
    sc.addItemPhoto(s, item.id, PHOTO, c());
    sc.addItemPhoto(s, item.id, PHOTO.replace('jpeg', 'png'), c());
    expect(() => sc.addItemPhoto(s, item.id, PHOTO, c())).toThrow(/already has 3/);
    expect(item.photos).toHaveLength(3);
    expect(s.auditLog.filter((e) => e.action === 'security.item_photo')).toHaveLength(3);
    const [row] = sc.itemLedger(s, WM);
    expect(row.photos).toBe('3'); // the CSV counts them, it never carries the picture
    expect(toCsv([...sc.ITEM_COLUMNS], [row])).not.toContain('base64');
  });

  it('refuses what is not a photo, a photo too large, and a record marked as a mistake; nothing is saved', () => {
    sc.setAside(s, ids[0], c());
    const item = powerBank();
    expect(() => sc.addItemPhoto(s, item.id, 'hello', c())).toThrow(/not a photo/);
    expect(() => sc.addItemPhoto(s, item.id, 'data:text/html;base64,PGI+', c())).toThrow(/not a photo/);
    expect(() => sc.addItemPhoto(s, item.id, `data:image/jpeg;base64,${'A'.repeat(sc.MAX_PHOTO_CHARS)}`, c())).toThrow(/too large/);
    expect(() => sc.addItem(s, ids[0], { type: 'Lighter or matches', quantity: 1, photo: 'x' }, c())).toThrow(/not a photo/);
    sc.markMistake(s, item.id, 'wrong bag', c());
    expect(() => sc.addItemPhoto(s, item.id, PHOTO, c())).toThrow(/mistake/);
    expect(() => sc.addItemPhoto(s, 'PRH-999999', PHOTO, c())).toThrow(/not found/);
    expect(item.photos).toEqual([]);
  });

  it('only the Warehouse Manager of that warehouse may add a photo', () => {
    sc.setAside(s, ids[0], c());
    const item = powerBank();
    const others = [...ROLE_IDS.filter((r) => r !== 'warehouse_manager').map((role) => ({ id: 'X', role, all_areas: true, traveler_id: bag().traveler_id })), { ...WM, warehouse_id: 'WH-OTHER' }];
    for (const u of others) expect(() => sc.addItemPhoto(s, item.id, PHOTO, c(u)), u.role).toThrow(PermissionError);
    expect(item.photos).toEqual([]);
  });

  it('Backend sees the photos and the witness in Traveler details; the traveler is told nothing new', () => {
    sc.setAside(s, ids[0], c());
    const item = sc.addItem(s, ids[0], { type: 'Power bank or loose battery', quantity: 1, photo: PHOTO }, c());
    const told = s.notifications.length;
    store(item);
    expect(s.notifications.length).toBe(told);
    const BE = s.users.find((u) => u.id === 'BE-001');
    const d = travelerDetail(s, BE, bag().traveler_id);
    expect(d.prohibitedItems[0]).toMatchObject({ witness: 'Omar Saleh', photos: [expect.objectContaining({ data: PHOTO })] });
  });
});

describe('no way around the block', () => {
  it('Mark screened skips the bag with the reason, and screens the others', () => {
    sc.setAside(s, ids[0], c());
    const r = wh.screenBags(s, ids, c());
    expect(r.screened).toBe(2);
    expect(r.skipped).toEqual([{ bag_id: ids[0], reason: expect.stringMatching(/Set aside/) }]);
    expect(() => advanceBag(s, ids[0], 'Screened', { system: true })).toThrow(/Set aside/);
  });

  it('is in neither queue, and both ways of loading refuse it and move nothing', () => {
    wh.screenBags(s, ids, c());
    sc.setAside(s, ids[0], c());
    const trip = airportTruck();
    expect(() => wh.loadBagsOntoTruck(s, trip.id, { bagIds: ids, counted: 3 }, c())).toThrow(/0659000000: Set aside/);
    wh.loadBagsOntoTruck(s, trip.id, { bagIds: ids.slice(1), counted: 1 }, c()); // a wrong count opens the checklist
    trip.loading.mismatch.bag_ids.push(ids[0]);
    expect(() => wh.loadCheckedBags(s, trip.id, { bagIds: [ids[0]] }, c())).toThrow(/Set aside/);
    expect(() => advanceBag(s, ids[0], 'Loaded to Airport Truck', { system: true, countMatch: true })).toThrow(/Set aside/);
    expect(trip.bag_ids).toEqual([]);
    expect(wh.screeningQueue(s, WM)).toEqual([]);
    expect(wh.warehouseSummary(s, WM, { now: NOW })).toMatchObject({ toScreen: 0, toLoad: 2, setAside: 1 });
  });

  it('only the Warehouse Manager of this warehouse may set aside, record, remove or clear', () => {
    sc.setAside(s, ids[0], c());
    const item = powerBank();
    const others = [...ROLE_IDS.filter((r) => r !== 'warehouse_manager').map((role) => ({ id: 'X', role, all_areas: true, traveler_id: bag().traveler_id })), { ...WM, warehouse_id: 'WH-OTHER' }];
    for (const u of others) {
      expect(() => sc.setAside(s, ids[1], c(u)), u.role).toThrow(PermissionError);
      expect(() => sc.addItem(s, ids[0], { type: 'Other', description: 'x', quantity: 1 }, c(u)), u.role).toThrow(PermissionError);
      expect(() => sc.removeItem(s, item.id, { witness: 'Omar Saleh', outcome: STORE, place: 'A' }, c(u)), u.role).toThrow(PermissionError);
      expect(() => sc.markMistake(s, item.id, 'wrong bag', c(u)), u.role).toThrow(PermissionError);
      expect(() => sc.clearBag(s, ids[0], OK, c(u)), u.role).toThrow(PermissionError);
    }
    expect(sc.setAsideQueue(s, { ...WM, warehouse_id: 'WH-OTHER' })).toEqual([]);
  });

  it('refuses to set aside a bag twice, or one that is not at screening', () => {
    sc.setAside(s, ids[0], c());
    expect(() => sc.setAside(s, ids[0], c())).toThrow(/already set aside/);
    bag(ids[1]).status = 'In Transit to Airport';
    expect(() => sc.setAside(s, ids[1], c())).toThrow(/before it is on the truck/);
    expect(() => powerBank(ids[2])).toThrow(/not set aside/);
  });
});

describe('dangerous items', () => {
  it('tell Ops at once, go only to the authorities, and the warehouse clears the bag without waiting for Ops', () => {
    sc.setAside(s, ids[0], c());
    const before = s.exceptions.length;
    const item = sc.addItem(s, ids[0], { type: 'Weapon', description: 'Knife, 20 cm', quantity: 1 }, c());
    expect(item.exception_id).toBeNull();
    expect(s.exceptions).toHaveLength(before);
    const told = ops().find((n) => /Dangerous item: Weapon/.test(n.title));
    expect(told).toMatchObject({ link: '#/items' });
    expect(() => sc.removeItem(s, item.id, { witness: 'Omar Saleh', outcome: STORE, place: 'A' }, c())).toThrow(/only be handed to the authorities/);
    expect(() => sc.clearBag(s, ids[0], OK, c())).toThrow(/still in the bag|Found|remove/i);
    sc.removeItem(s, item.id, { witness: 'Omar Saleh', outcome: AUTHORITIES, officer: 'Lt. Saleh', reference: 'P-77' }, c());
    sc.clearBag(s, ids[0], OK, c());
    expect(bag().status).toBe('Screened');
  });

  it('marked as a mistake, the bag clears straight away', () => {
    sc.setAside(s, ids[0], c());
    const item = sc.addItem(s, ids[0], { type: 'Weapon', description: 'Knife', quantity: 1 }, c());
    sc.markMistake(s, item.id, 'It was a comb', c());
    sc.clearBag(s, ids[0], { ...OK, note: 'comb' }, c());
    expect(bag().status).toBe('Screened');
  });

  it('a normal item raises no exception', () => {
    const before = s.exceptions.length;
    sc.setAside(s, ids[0], c()); powerBank();
    expect(s.exceptions).toHaveLength(before);
  });
});

describe('the truck, and other special cases', () => {
  it('the truck leaves without the bag, and Transport is told when it is cleared later', () => {
    wh.screenBags(s, ids.slice(1), c());
    sc.setAside(s, ids[0], c());
    const trip = airportTruck();
    expect(trip.expected_count).toBe(2);
    wh.loadBagsOntoTruck(s, trip.id, { bagIds: ids.slice(1), counted: 2 }, c());
    tv.issueVoucher(s, trip.id, { sealNo: 'S1', idChecked: true }, c());
    tr.departForAirport(s, trip.id, c(TM));
    sc.clearBag(s, ids[0], { ...OK, note: 'ok' }, c());
    expect(s.notifications.some((n) => n.title === 'A checked bag needs an airport truck')).toBe(true);
    expect(airportPlan(s, WH, t).bags).toBe(1);
  });

  it('is left out of the airport truck plan and of the measured screening time', () => {
    wh.startScreening(s, c());
    sc.setAside(s, ids[0], c());
    expect(airportPlan(s, WH, t).bags).toBe(2);
    t += 20 * 60e3;
    wh.screenBags(s, ids.slice(1), c());
    expect(truckTimes(s, t).screenRate().trips).toBe(1); // the load counts as finished without the bag
    const { middle } = truckTimes(s, t).screenRate();
    t += 3 * 3600e3;
    sc.clearBag(s, ids[0], { ...OK, note: 'ok' }, c());
    expect(truckTimes(s, t).screenRate()).toMatchObject({ trips: 1, middle }); // 3 slow hours did not change it
  });

  it('flight cancelled: the bag goes to Holding, and stays blocked if it ever comes back', () => {
    sc.setAside(s, ids[0], c()); powerBank();
    s.flights.find((f) => f.id === bag().flight_id).status = 'Cancelled';
    expect(sc.setAsideQueue(s, WM)).toEqual([]);
    expect(() => sc.clearBag(s, ids[0], OK, c())).toThrow(/cancelled/);
    holdForCancelledFlight(s, ids[0], { user: WM, holdingRack: 'R-1', now: t });
    expect(securityBlock(s, bag())).toMatch(/Power bank/);
  });

  it('an item recorded on another device after the bag was cleared and loaded stops the truck, and Ops is told once', () => {
    sc.setAside(s, ids[0], c());
    const base = structuredClone(s);
    const other = structuredClone(s);
    sc.clearBag(s, ids[0], { ...OK, note: 'ok' }, c());
    const trip = airportTruck();
    wh.loadBagsOntoTruck(s, trip.id, { bagIds: [ids[0]], counted: 1 }, c());
    sc.addItem(other, ids[0], { type: 'Sharp object', quantity: 1 }, { user: WM, now: t + 5 });
    s = mergeStates(base, s, other);
    expect(bag()).toMatchObject({ status: 'Loaded to Airport Truck', security_check: { status: 'Clear' } });
    const close = () => tv.issueVoucher(s, trip.id, { sealNo: 'S1', idChecked: true }, c());
    let err; try { close(); } catch (e) { err = e; }
    expect(err).toMatchObject({ code: 'BAG_NOT_CLEARED', persist: true });
    expect(close).toThrow(/must be cleared first/);
    expect(s.exceptions.filter((e) => e.type === 'Prohibited Item')).toHaveLength(0);

    expect(sc.setAsideQueue(s, WM).map((r) => r.bag.id)).toEqual([ids[0]]);
    store(s.prohibitedItems[0]);
    expect(sc.bagCheck(s, WM, ids[0])).toMatchObject({ removed: 1, setAside: true }); // it still has to be screened again
    sc.clearBag(s, ids[0], OK, c());
    expect(bag().status).toBe('Loaded to Airport Truck');
    expect(close).not.toThrow();

    bag().security_check = { ...bag().security_check, status: 'Open' }; // the record arrived after the voucher was issued
    expect(() => tr.departForAirport(s, trip.id, c(TM))).toThrow(/must be cleared first/);
  });

  it('two devices recording an item at once keep both records', () => {
    sc.setAside(s, ids[0], c());
    const base = structuredClone(s);
    const other = structuredClone(s);
    powerBank();
    const theirs = sc.addItem(other, ids[0], { type: 'Sharp object', quantity: 2 }, { user: WM, now: t + 5 });
    expect(theirs.id).toBe('PRH-000001'); // the same number, drawn twice
    renumberClashes(s, new Map(base.bags.map((b) => [`bags/${b.id}`, { data: b }])), new Map([['prohibited_items/PRH-000001', { data: theirs }]]));
    const merged = mergeStates(base, s, other).prohibitedItems;
    expect(merged.map((i) => `${i.id} ${i.type}`).sort()).toEqual(['PRH-000001 Sharp object', 'PRH-000002 Power bank or loose battery']);
  });

  it('data saved before this list existed still opens', () => {
    const old = structuredClone(s); delete old.prohibitedItems;
    const opened = createStore({ storage: { getItem: () => JSON.stringify(old), setItem() {} } }).get();
    expect(opened.prohibitedItems).toEqual([]);
  });
});

describe('records, giving back, and who sees what (Phase 2)', () => {
  const who = (id) => s.users.find((u) => u.id === id);
  const mine = () => trackingFor(s, bag().traveler_id, { now: t }).taken[ids[0]];
  const messages = () => notificationsFor(s, bag().traveler_id).filter((n) => /removed Power bank/.test(n.body));
  let kept;
  beforeEach(() => { sc.setAside(s, ids[0], c()); kept = powerBank(); store(kept); });

  it('finds a record by part of the tag, by the replaced tag, by the new one, by name and by number', () => {
    bag().airline_tag_no = '0651111111'; // Backend replaced a damaged tag
    const name = s.travelers.find((x) => x.id === bag().traveler_id).name;
    for (const query of ['0659000000', '9000000', '0651111111', name.toLowerCase().slice(0, 4), 'prh-000001']) expect(sc.itemRecords(s, WM, { query }), query).toHaveLength(1);
    expect(sc.itemRecords(s, WM, { query: '12345678' })).toEqual([]);
    expect(sc.itemRecords(s, WM, { type: 'Weapon' })).toEqual([]);
    expect(sc.itemRecords(s, WM, { flightId: bag().flight_id, type: kept.type, inStore: true })).toHaveLength(1);
  });

  it('gives a stored item back once, with a name and an ID check, and tells the traveler', () => {
    const give = (input) => () => sc.giveBack(s, kept.id, input, c());
    expect(give({ idChecked: true })).toThrow(/who took/);
    expect(give({ givenTo: 'Ahmed' })).toThrow(/ID/);
    give({ givenTo: 'Ahmed', idChecked: true })();
    expect(kept).toMatchObject({ status: 'Removed', outcome: STORE, place: 'A-14', returned_to: 'Ahmed', returned_by: 'WM-001' });
    expect(sc.whereIsIt(kept)).toBe('Given back to Ahmed');
    expect(sc.itemRecords(s, WM, { inStore: true })).toEqual([]);
    expect(give({ givenTo: 'Ali', idChecked: true })).toThrow(/already given back to Ahmed/);
    expect(notificationsFor(s, bag().traveler_id).some((n) => n.title === 'Item given back')).toBe(true);
  });

  it('only an item in the store can be given back', () => {
    const other = powerBank();
    expect(() => sc.giveBack(s, other.id, { givenTo: 'A', idChecked: true }, c())).toThrow(/not in the store/);
    sc.removeItem(s, other.id, { witness: 'Omar Saleh', outcome: DESTROYED, note: 'burnt' }, c());
    expect(() => sc.giveBack(s, other.id, { givenTo: 'A', idChecked: true }, c())).toThrow(/not in the store/);
  });

  it('Warehouse (own), Ops and Backend may read; only the Warehouse Manager gives back', () => {
    for (const id of ['WM-001', 'OPS-001', 'BE-001']) expect(sc.itemRecords(s, who(id)), id).toHaveLength(1);
    expect(sc.itemRecords(s, { ...WM, warehouse_id: 'WH-OTHER' })).toEqual([]);
    for (const id of ['CHK-001', 'TM-001', 'APC-001', 'MON-001', 'ADM-001']) expect(() => sc.itemRecords(s, who(id)), id).toThrow(PermissionError);
    for (const u of [who('OPS-001'), who('BE-001'), { ...WM, warehouse_id: 'WH-OTHER' }]) expect(() => sc.giveBack(s, kept.id, { givenTo: 'A', idChecked: true }, c(u))).toThrow(PermissionError);
    expect(travelerDetail(s, who('BE-001'), bag().traveler_id).prohibitedItems).toHaveLength(1);
    expect(travelerDetail(s, who('CHK-001'), bag().traveler_id).prohibitedItems).toEqual([]);
  });

  it('CSV keeps the leading zero, quotes commas and has a column for every step', () => {
    kept.description = 'Black, "big"';
    const [head, row] = toCsv([...sc.ITEM_COLUMNS], sc.itemLedger(s, OPS)).split('\r\n');
    expect(head).toMatch(/^id,airline_tag_no,current_tag_no,.*returned_to,returned_at,returned_by,mistake_reason$/);
    expect(row).toContain('PRH-000001,0659000000,0659000000');
    expect(row).toContain('"Black, ""big"""');
  });

  it('the traveler learns of it only when the bag is cleared, once, in the app and by SMS', () => {
    expect(mine()).toEqual([]);
    expect(messages()).toEqual([]);
    sc.clearBag(s, ids[0], OK, c());
    expect(mine().map((i) => i.id)).toEqual([kept.id]);
    expect(messages().map((n) => n.channel).sort()).toEqual(['in-app', 'sms']);
    sc.setAside(s, ids[0], c()); powerBank(); // a new check: the finished one stays visible, the open one is not shown
    expect(mine().map((i) => i.id)).toEqual([kept.id]);
    expect(messages()).toHaveLength(2);
  });

  it('nothing is said to the traveler about a dangerous item', () => {
    const knife = sc.addItem(s, ids[0], { type: 'Weapon', description: 'Knife', quantity: 1 }, c());
    sc.removeItem(s, knife.id, { witness: 'Omar Saleh', outcome: AUTHORITIES, officer: 'Lt. Saleh', reference: 'P-77' }, c());
    sc.clearBag(s, ids[0], OK, c());
    expect(mine().map((i) => i.id)).toEqual([kept.id]);
    expect(notificationsFor(s, bag().traveler_id).some((n) => /Weapon|Saleh/.test(n.body))).toBe(false);
  });

  it('the Ops report counts checks, items and time, without records made by mistake', () => {
    sc.markMistake(s, powerBank().id, 'counted twice', c());
    t = new Date(bag().security_check.opened_at).getTime() + 24 * 60e3 - 1000;
    sc.clearBag(s, ids[0], OK, c());
    expect(opsReport(s, OPS, { now: t, sinceHours: 24 }).security).toEqual({ bagsChecked: 1, byType: { 'Power bank or loose battery': 1 }, avgSetAsideMin: 24, refused: 0, inStore: 1 });
  });
});
