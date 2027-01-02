/**
 * Phase 6 — the airport run (Transport Manager) and the Airport Coordinator:
 * seal → offload (count match) → the SGS officer signs the Transport voucher.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture, SAMPLE_TAG_FILES } from '../../shared/seed/departure.js';
import * as be from '../../shared/services/backendService.js';
import * as tags from '../../shared/services/tagService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as tr from '../../shared/services/transportService.js';
import * as tv from '../../shared/services/transportVoucherService.js';
import * as wh from '../../shared/services/warehouseService.js';
import * as ap from '../../shared/services/airportService.js';
import { sgsState, voucherNo } from '../../shared/transportVoucher.js';
import { VOUCHER_COLUMNS, voucherLedger, voucherRecords } from '../../shared/services/transportVoucherRecords.js';
import { voucherHtml } from '../../shared/ui/transportVoucherPrint.js';
import { PermissionError } from '../../shared/rbac.js';
import { ServiceError } from '../../shared/services/errors.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const AZIZIYAH = 'AREA-AZIZIYAH';
const WH = 'WH-MAKKAH';
const SEAL = 'SEAL-4471';

let s; let BE; let CHK1; let TM; let WM; let APC; let OPS;
const ctx = (user, now = NOW) => ({ user, now });
const trav = (nid) => s.travelers.find((t) => t.nusuk_id === nid);
const asg = (nid) => s.collectionAssignments.find((a) => a.traveler_id === trav(nid).id);
const csv = (id) => SAMPLE_TAG_FILES.find((f) => f.id === id).csv;
const label = (bag) => ({ value: bag.airline_tag_no, method: 'HANDHELD', symbology: 'ITF' });
const bagById = (id) => s.bags.find((b) => b.id === id);

function prepare(code, file) {
  for (const r of be.dataRows(s)) if (r.flight === code && r.match.status === 'matched' && !r.traveler.data_verified) be.matchAndVerify(s, r.traveler.id, ctx(BE));
  tags.importTagBatch(s, { csv: csv(file) }, ctx(BE));
  tags.assignTags(s, code, ctx(BE));
  tags.releaseTags(s, code, ctx(BE));
}

function fullCheckin(nid, user) {
  const a = asg(nid);
  const t = trav(nid);
  ck.startRoute(s, a.id, {}, ctx(user));
  ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, ctx(user));
  ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, ctx(user)); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, ctx(user));
  const bags = ck.activeBags(s, a);
  ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 20])), ctx(user));
  for (const b of bags) {
    if (b.airline_tag_no) ck.scanTag(s, a.id, b.id, label(b), ctx(user));
  }
  ck.completeCheckin(s, a.id, ctx(user));
  ck.handToTransport(s, a.id, ctx(user));
  return a;
}

/**
 * Send a truck to every building in an area that is ready for one, then load each of its stops.
 * The old one-call-per-area dispatch became one call naming the buildings.
 */
function collectArea(areaId, driverId, truckId) {
  const residenceIds = tr.dispatchableStops(s, TM, { areaId }).map((r) => r.residence.id);
  const trip = tr.dispatchCollectionTrip(s, { residenceIds, driverId, truckId }, ctx(TM));
  for (const stop of trip.stops) {
    const waiting = tr.pickupStops(s, TM).find((r) => r.residence.id === stop.residence_id)?.bags.checkedIn ?? 0;
    tr.loadStop(s, trip.id, stop.residence_id, { presented: waiting }, ctx(TM));
  }
  return trip;
}

/** Residence → collection truck → warehouse → screened. @returns {string[]} the bag ids */
function screened(nid = '2000000001') {
  fullCheckin(nid, CHK1);
  const trip = collectArea(AZIZIYAH, 'DRV-001', 'TRK-001');
  tr.departTrip(s, trip.id, ctx(TM));
  tr.arriveAtWarehouse(s, trip.id, ctx(TM));
  wh.startReceiving(s, trip.id, { value: trip.truck_id, method: 'HANDHELD', symbology: 'QR' }, ctx(WM));
  wh.completeReceiving(s, trip.id, ctx(WM));
  wh.screenBags(s, trip.bag_ids, ctx(WM));
  return [...trip.bag_ids];
}

/** …then loaded onto an airport truck and closed. @returns {object} the airport trip */
function loadedAirportTruck() {
  const ids = screened();
  const trip = tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-002' }, ctx(TM));
  wh.scanAirportTruck(s, trip.id, { value: trip.truck_id, method: 'HANDHELD', symbology: 'QR' }, ctx(WM));
  wh.loadBagsOntoTruck(s, trip.id, { bagIds: ids, counted: ids.length }, ctx(WM));
  tv.issueVoucher(s, trip.id, { sealNo: SEAL, idChecked: true }, ctx(WM));
  return s.trips.find((t) => t.id === trip.id);
}

/** …sealed, driven and parked at the airport gate. */
function truckAtAirport() {
  const trip = loadedAirportTruck();
  tr.departForAirport(s, trip.id, ctx(TM));
  ap.scanTruckAtAirport(s, trip.id, { value: trip.truck_id, method: 'HANDHELD', symbology: 'QR' }, ctx(APC));
  return trip;
}

/** The truck's QR scanned once, then the number typed — receives every bag. No bag is scanned. */
function receiveAll(trip) {
  return ap.confirmOffloadCount(s, trip.id, trip.bag_ids.length, ctx(APC));
}

/** …seal checked and the truck offloaded on the count. */
function offloaded() {
  const trip = truckAtAirport();
  ap.checkSeal(s, trip.id, { sealNo: SEAL, intact: true }, ctx(APC));
  receiveAll(trip);
  return trip;
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  BE = s.users.find((u) => u.id === 'BE-001');
  CHK1 = s.users.find((u) => u.id === 'CHK-001');
  TM = s.users.find((u) => u.id === 'TM-001');
  WM = s.users.find((u) => u.id === 'WM-001');
  APC = s.users.find((u) => u.id === 'APC-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  prepare('SV 1821', 'sv');
});

describe('dispatching the airport run', () => {
  it('needs a driver and a truck, and tells the Manager and the warehouse', () => {
    screened();
    expect(() => tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-999' }, ctx(TM)))
      .toThrow(ServiceError);
    const trip = tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-002' }, ctx(TM));
    expect(trip.staff_id).toBe(null);
    expect(s.notifications.some((n) => n.roles.includes('transport_manager') && /Airport run/.test(n.title))).toBe(true);
    expect(s.notifications.some((n) => n.roles.includes('warehouse_manager') && /at the screening area/.test(n.title))).toBe(true);
  });

  it('shows the run on the Manager’s airport list, separate from the collection list', () => {
    loadedAirportTruck();
    expect(tr.listAirportTrips(s, TM).map((t) => t.type)).toEqual(['Airport']);
    expect(tr.listCollectionTrips(s, TM, { includeDone: true }).every((t) => t.type === 'Collection')).toBe(true);
  });
});

describe('driving the airport run (Transport Manager)', () => {
  it('leaves on its voucher and moves every bag to In Transit to Airport', () => {
    const trip = loadedAirportTruck();
    const out = tr.departForAirport(s, trip.id, ctx(TM));
    expect(out.status).toBe('En Route');
    expect(out.seal_no).toBe(SEAL);
    expect(trip.bag_ids.every((id) => bagById(id).status === 'In Transit to Airport')).toBe(true);
    expect(s.notifications.some((n) => n.roles.includes('airport_coordinator') && /en route/.test(n.title))).toBe(true);
  });

  it('cannot depart before the warehouse issues the voucher, and only Transport may drive it', () => {
    const ids = screened();
    const trip = tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-002' }, ctx(TM));
    expect(() => tr.departForAirport(s, trip.id, ctx(TM))).toThrow(/must issue the transport voucher first/);
    wh.scanAirportTruck(s, trip.id, { value: trip.truck_id, method: 'HANDHELD', symbology: 'QR' }, ctx(WM));
    wh.loadBagsOntoTruck(s, trip.id, { bagIds: ids, counted: ids.length }, ctx(WM));
    tv.issueVoucher(s, trip.id, { sealNo: SEAL, idChecked: true }, ctx(WM));
    expect(() => tr.departForAirport(s, trip.id, ctx(CHK1))).toThrow(PermissionError);
  });

  it('the Coordinator\'s scan of the truck marks it Arrived, and nothing else does', () => {
    const trip = loadedAirportTruck();
    const scan = (user, value = trip.truck_id) => ap.scanTruckAtAirport(s, trip.id, { value, method: 'HANDHELD', symbology: 'QR' }, ctx(user));
    expect(() => scan(APC)).toThrow(/not left the warehouse/);
    tr.departForAirport(s, trip.id, ctx(TM));
    expect(() => scan(TM)).toThrow(PermissionError);
    expect(scan(APC, 'TRK-001')).toMatchObject({ ok: false, result: 'UNKNOWN' });
    expect(trip.status).toBe('En Route'); // another truck's code changes nothing
    const plate = s.trucks.find((t) => t.id === trip.truck_id).plate_no;
    expect(scan(APC, String(plate).toLowerCase())).toMatchObject({ ok: true });
    expect(trip).toMatchObject({ status: 'Arrived', arrived_by: APC.id });
    expect(trip.arrived_at).toBeTruthy();
    expect(s.notifications.at(-1)).toMatchObject({ roles: ['transport_manager'], title: 'TRK-002 arrived at the airport', link: `#/trips/${trip.id}` });
    expect(scan(APC)).toMatchObject({ ok: false, result: 'DUPLICATE' });
    expect(s.notifications.some((n) => n.roles.includes('airport_coordinator') && n.body.includes(SEAL))).toBe(false);
    // the truck is still Busy — it is not empty until the Coordinator offloads it
    expect(s.trucks.find((t) => t.id === 'TRK-002').status).toBe('Busy');
  });
});

describe('incoming + seal check (Airport Coordinator)', () => {
  it('lists trucks heading here with their flights and priority', () => {
    const trip = truckAtAirport();
    const rows = ap.incomingTrips(s, APC, { now: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ priority: 1, sealChecked: false, offloaded: false });
    expect(rows[0].flights).toEqual(['SV 1821 · 1 Jun']);
    expect(rows[0].trip.id).toBe(trip.id);
    expect(ap.sealQueue(s, APC, { now: NOW })).toHaveLength(1);
  });

  it('accepts a matching seal', () => {
    const trip = truckAtAirport();
    const r = ap.checkSeal(s, trip.id, { sealNo: SEAL, intact: true }, ctx(APC));
    expect(r).toMatchObject({ ok: true, matched: true });
    expect(s.trips.find((t) => t.id === trip.id).seal_check.intact).toBe(true);
    expect(ap.sealQueue(s, APC, { now: NOW })).toHaveLength(0);
    expect(() => ap.checkSeal(s, trip.id, { sealNo: SEAL, intact: true }, ctx(APC))).toThrow(/already been checked/);
  });

  it('a wrong or broken seal raises a High Seal Broken exception, tells Ops and still allows the offload', () => {
    const trip = truckAtAirport();
    const r = ap.checkSeal(s, trip.id, { sealNo: 'SEAL-0000', intact: true }, ctx(APC));
    expect(r.ok).toBe(false);
    const exc = s.exceptions.find((e) => e.type === 'Seal Broken');
    expect(exc).toMatchObject({ severity: 'High', status: 'Open' });
    expect(s.notifications.some((n) => n.roles.includes('ops_manager') && n.severity === 'critical')).toBe(true);
    // flagged, not blocked
    expect(ap.offloadQueue(s, APC, { now: NOW })).toHaveLength(1);
  });

  it('refuses a seal check before the truck is at the gate, and from the wrong role', () => {
    const trip = loadedAirportTruck();
    expect(() => ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC))).toThrow(/not at the gate/);
    tr.departForAirport(s, trip.id, ctx(TM));
    ap.scanTruckAtAirport(s, trip.id, { value: trip.truck_id, method: 'HANDHELD', symbology: 'QR' }, ctx(APC));
    expect(() => ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(WM))).toThrow(PermissionError);
    expect(() => ap.checkSeal(s, trip.id, { sealNo: '' }, ctx(APC))).toThrow(/seal number/i);
  });
});

describe('offload by truck scan + count match (bags are not scanned one by one)', () => {
  const qr = (trip, value = trip.truck_id) => ({ value, method: 'HANDHELD', symbology: 'QR' });

  it('a truck marked arrived before the scan did it is scanned once and keeps its arrival time', () => {
    const trip = truckAtAirport();
    trip.offload = null;
    trip.arrived_at = '2026-06-01T01:00:00.000Z';
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    expect(() => ap.confirmOffloadCount(s, trip.id, 2, ctx(APC))).toThrow(/Scan the truck/);
    expect(ap.scanTruckAtAirport(s, trip.id, qr(trip), ctx(APC))).toMatchObject({ ok: true });
    expect(trip.arrived_at).toBe('2026-06-01T01:00:00.000Z');
  });

  it('needs the seal checked and a typed number before anything is received', () => {
    const trip = truckAtAirport();
    expect(() => ap.confirmOffloadCount(s, trip.id, 2, ctx(APC))).toThrow(/Check the seal/);
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    expect(() => ap.confirmOffloadCount(s, trip.id, '', ctx(APC))).toThrow(/type the number/);
    expect(() => ap.confirmOffloadCount(s, trip.id, 2, ctx(WM))).toThrow(PermissionError);
  });

  it('a matching count receives every bag at once with ZERO bag scans and frees the driver and truck', () => {
    const trip = truckAtAirport();
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    const r = ap.confirmOffloadCount(s, trip.id, '2', ctx(APC));
    expect(r).toMatchObject({ ok: true, received: 2 });
    expect(trip.bag_ids.every((id) => bagById(id).status === 'Received at Airport')).toBe(true);
    expect(s.scanEvents.filter((e) => e.step === 'AIRPORT_OFFLOAD_LABEL')).toHaveLength(0);
    expect(s.scanEvents.filter((e) => e.step === 'AIRPORT_TRUCK_QR' && e.result === 'OK')).toHaveLength(1);
    expect(s.drivers.find((d) => d.id === 'DRV-002').status).toBe('Available');
    expect(s.trips.find((t) => t.id === trip.id).offload.completed_at).toBeTruthy();
    expect(() => ap.confirmOffloadCount(s, trip.id, 2, ctx(APC))).toThrow(/already been offloaded/);
  });

  it('a wrong count receives nothing, raises a High Count Mismatch and keeps the loaded bags for the checklist', () => {
    const trip = truckAtAirport();
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    const r = ap.confirmOffloadCount(s, trip.id, 1, ctx(APC));
    expect(r).toMatchObject({ ok: false, code: 'COUNT_MISMATCH', expected: 2, counted: 1 });
    expect(trip.bag_ids.every((id) => bagById(id).status === 'In Transit to Airport')).toBe(true);
    expect(s.exceptions.some((e) => e.type === 'Count Mismatch' && e.severity === 'High')).toBe(true);
    expect(s.trips.find((t) => t.id === trip.id).offload.mismatch).toMatchObject({ loaded: 2, counted: 1, bag_ids: trip.bag_ids });
  });

  it('find the difference: tick what came off, report the rest missing — the ticked are received, the missing stay In Transit, nothing is scanned', () => {
    const trip = truckAtAirport();
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    ap.confirmOffloadCount(s, trip.id, 1, ctx(APC));
    const [came, lost] = trip.bag_ids;
    // leaving a bag behind is deliberate: it has to be reported
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: [came] }, ctx(APC))).toThrow(/Report them missing/);
    expect(bagById(came).status).toBe('In Transit to Airport');
    const r = ap.receiveCheckedBags(s, trip.id, { bagIds: [came], reportMissing: true }, ctx(APC));
    expect(r).toMatchObject({ ok: true, received: 1, missing: [bagById(lost).airline_tag_no] });
    expect(bagById(came).status).toBe('Received at Airport');
    expect(bagById(lost).status).toBe('In Transit to Airport');
    const exc = s.exceptions.find((e) => e.type === 'Count Mismatch' && e.bag_id === lost);
    expect(exc).toMatchObject({ severity: 'High' });
    expect(exc.notes).toContain(bagById(lost).airline_tag_no);
    expect(s.notifications.some((n) => n.roles.includes('ops_manager') && /missing off TRK-002/.test(n.title))).toBe(true);
    const t = s.trips.find((x) => x.id === trip.id);
    expect(t.offload).toMatchObject({ mismatch: null, missing_bag_ids: [lost] });
    expect(t.offload.completed_at).toBeTruthy();
    expect(s.drivers.find((d) => d.id === 'DRV-002').status).toBe('Available'); // nothing waits on one lost bag
    expect(s.scanEvents.some((e) => e.step === 'AIRPORT_OFFLOAD_LABEL')).toBe(false);
    expect(s.scanEvents.filter((e) => e.bag_id && e.step !== 'RESIDENCE_AIRLINE_TAG')).toEqual([]);
  });

  it('the ticked bags must equal the typed count, travel on this truck and be in transit; it needs a difference to resolve', () => {
    const trip = truckAtAirport();
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: [trip.bag_ids[0]], reportMissing: true }, ctx(APC))).toThrow(/no count difference/);
    ap.confirmOffloadCount(s, trip.id, 1, ctx(APC));
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: [], reportMissing: true }, ctx(APC))).toThrow(/Tick the bags/);
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: trip.bag_ids, reportMissing: true }, ctx(APC))).toThrow(/counted 1 bag\(s\).*ticked 2/);
    const other = s.bags.find((b) => !trip.bag_ids.includes(b.id));
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: [other.id], reportMissing: true }, ctx(APC))).toThrow(/did not travel on/);
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: [trip.bag_ids[0]], reportMissing: true }, ctx(WM))).toThrow(PermissionError);
    expect(trip.bag_ids.every((id) => bagById(id).status === 'In Transit to Airport')).toBe(true);
  });

  it('counting MORE than was loaded cannot be ticked away — count again', () => {
    const trip = truckAtAirport();
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    expect(ap.confirmOffloadCount(s, trip.id, 3, ctx(APC))).toMatchObject({ ok: false, message: expect.stringMatching(/count again/) });
    expect(() => ap.receiveCheckedBags(s, trip.id, { bagIds: trip.bag_ids, reportMissing: true }, ctx(APC))).toThrow(/counted 3 bag\(s\).*ticked 2/);
  });
});

describe('offload (seal, receipt and the empty truck)', () => {
  it('will not open the truck before the seal is checked', () => {
    const trip = truckAtAirport();
    expect(() => ap.confirmOffloadCount(s, trip.id, 2, ctx(APC))).toThrow(/Check the seal/);
  });

  it('a full count receives every bag at the airport and frees the driver and truck', () => {
    const trip = offloaded();
    expect(trip.bag_ids.every((id) => bagById(id).status === 'Received at Airport')).toBe(true);
    expect(trip.bag_ids.every((id) => bagById(id).received_at_airport_at)).toBe(true);
    expect(s.drivers.find((d) => d.id === 'DRV-002').status).toBe('Available');
    expect(s.trucks.find((t) => t.id === 'TRK-002').status).toBe('Available');
    expect(s.trips.find((t) => t.id === trip.id).offload.completed_at).toBeTruthy();
    expect(ap.incomingTrips(s, APC, { now: NOW })).toHaveLength(0);
    expect(() => ap.confirmOffloadCount(s, trip.id, 2, ctx(APC))).toThrow(/already been offloaded/);
  });

  it('asks Transport to take the empty truck back, but only once it is empty', () => {
    const trip = truckAtAirport();
    expect(() => ap.requestReturnTrip(s, trip.id, {}, ctx(APC))).toThrow(/Finish the offload/);
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    receiveAll(trip);
    ap.requestReturnTrip(s, trip.id, { note: 'Bay 3' }, ctx(APC));
    expect(s.notifications.some((n) => n.roles.includes('transport_manager') && /is empty/.test(n.title))).toBe(true);
  });
});

const SIG = 'data:image/png;base64,AAAA';
const sign = (trip, input = {}, now) => ap.signTransportVoucher(s, trip.id, { officer: 'A. Officer', signature: SIG, ...input }, ctx(APC, now));

describe('SGS signs the Transport voucher', () => {
  /** Only what SGS does is counted: getting the truck here raises an exception of its own. */
  const arrived = () => { const trip = offloaded(); s.exceptions = []; return trip; };

  it('lists the truck once its bags are counted, and not before', () => {
    const trip = truckAtAirport();
    expect(ap.signQueue(s, APC, { now: NOW })).toEqual([]);
    expect(() => sign(trip)).toThrow(/Count the bags off the truck/);
    ap.checkSeal(s, trip.id, { sealNo: SEAL, intact: true }, ctx(APC));
    receiveAll(trip);
    const [row] = ap.signQueue(s, APC, { now: NOW });
    expect(row.trip.id).toBe(trip.id);
    expect(row.sgs).toMatchObject({ key: 'to_sign', signed: 0, refused: [] });
    expect(row.flights.map((f) => [f.flight.code, f.bags.length])).toEqual([['SV 1821', 2]]);
  });

  it('one signature hands every bag to the Authority, is kept beside the voucher, and tells Backend', () => {
    const trip = arrived();
    const copy = JSON.stringify(trip.transport_voucher);
    expect(() => sign(trip, { officer: ' ' })).toThrow(/name of the SGS officer/);
    for (const signature of ['', 'A. Officer', 'data:image/png;base64,"><script>']) expect(() => sign(trip, { signature })).toThrow(/sign in the box/);
    expect(() => sign(trip, { signature: `${SIG}${'A'.repeat(ap.MAX_SIGNATURE_CHARS)}` })).toThrow(/too large/);
    expect(() => sign(trip, { photo: 'not a photo' })).toThrow(/not a photo/);
    expect(trip.bag_ids.every((id) => bagById(id).status === 'Received at Airport')).toBe(true); // a refusal moves nothing

    expect(sign(trip, { photo: 'data:image/jpeg;base64,BBBB' })).toMatchObject({ signed: 2, refused: 0 });
    expect(trip.bag_ids.every((id) => bagById(id).status === 'Handed to Airport Authority')).toBe(true);
    expect(trip.sgs_signatures).toHaveLength(1);
    expect(trip.sgs_signatures[0]).toMatchObject({ officer: 'A. Officer', signature: SIG, photo: 'data:image/jpeg;base64,BBBB', by: 'APC-001', bag_ids: trip.bag_ids });
    expect(JSON.stringify(trip.transport_voucher)).toBe(copy);
    expect(sgsState(s, trip)).toMatchObject({ key: 'signed', signed: 2 });
    expect(ap.signQueue(s, APC, { now: NOW })).toEqual([]);
    expect(ap.signedTrips(s, APC).map((t) => t.id)).toEqual([trip.id]);
    expect(s.notifications.some((n) => n.roles.includes('backend') && n.body.includes(voucherNo(trip)))).toBe(true);
    expect(s.sgsVouchers).toEqual([]); // there is no SGS voucher any more
    expect(s.exceptions).toEqual([]);
    expect(() => sign(trip)).toThrow(/waiting for SGS/);
    // and Backend can confirm the manifest straight away
    expect(be.confirmLoaded(s, 'FLT-SV-1821', {}, ctx(BE)).loaded).toBe(2);
    expect(sgsState(s, trip).key).toBe('signed');
  });

  it('only the Airport Coordinator records it', () => {
    const trip = arrived();
    for (const u of [WM, TM, BE, OPS]) {
      expect(() => ap.signTransportVoucher(s, trip.id, { officer: 'A', signature: SIG }, ctx(u))).toThrow(PermissionError);
      expect(() => ap.refuseForSgs(s, trip.id, trip.bag_ids[0], { reason: 'x' }, ctx(u))).toThrow(PermissionError);
    }
    expect(() => ap.signTransportVoucher(s, trip.id, { officer: 'A', signature: SIG }, ctx({ ...APC, airport_id: 'MED' }))).toThrow(PermissionError);
  });

  it('a refused bag stays with Check In, Ops is told once, and it is signed for later on the same voucher', () => {
    const trip = arrived();
    const [a, b] = trip.bag_ids;
    expect(() => ap.refuseForSgs(s, trip.id, a, { reason: ' ' }, ctx(APC))).toThrow(/Say why/);
    expect(() => ap.refuseForSgs(s, trip.id, 'BAG-NOPE', { reason: 'x' }, ctx(APC))).toThrow(/not waiting/);
    ap.refuseForSgs(s, trip.id, a, { reason: 'Tag unreadable' }, ctx(APC));
    expect(s.exceptions).toEqual([]); // still talking to the officer
    expect(sign(trip)).toMatchObject({ signed: 1, refused: 1 });
    expect(bagById(a).status).toBe('Received at Airport');
    expect(bagById(b).status).toBe('Handed to Airport Authority');
    const told = s.exceptions.filter((e) => e.type === 'Count Mismatch');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ severity: 'High', bag_id: a });
    expect(told[0].notes).toContain('Tag unreadable');
    expect(sgsState(s, trip).key).toBe('refused');
    expect(ap.signQueue(s, APC, { now: NOW })).toHaveLength(1);
    expect(() => sign(trip)).toThrow(/refused every bag/);

    expect(() => ap.acceptRefused(s, trip.id, b, { note: 'x' }, ctx(APC))).toThrow(/not refused/);
    expect(() => ap.acceptRefused(s, trip.id, a, { note: '' }, ctx(APC))).toThrow(/what you checked/);
    ap.acceptRefused(s, trip.id, a, { note: 'Read the tag with the officer' }, ctx(APC));
    expect(bagById(a).status).toBe('Received at Airport'); // cleared is not signed
    expect(sign(trip, { officer: 'B. Officer' }, NOW + 1000)).toMatchObject({ signed: 1, refused: 0 });
    expect(trip.sgs_signatures.map((x) => [x.officer, x.bag_ids])).toEqual([['A. Officer', [b]], ['B. Officer', [a]]]);
    expect(sgsState(s, trip)).toMatchObject({ key: 'signed', signed: 2 });
    expect(s.exceptions).toHaveLength(1);
    expect(s.notifications.some((n) => n.roles.includes('ops_manager') && /after all/.test(n.title))).toBe(true);
    expect(s.scanEvents.some((e) => /SGS/.test(e.step))).toBe(false); // nothing is scanned
  });

  it('when SGS refuses every bag, Ops hears it at once: nobody signs', () => {
    const trip = arrived();
    ap.refuseForSgs(s, trip.id, trip.bag_ids[0], { reason: 'Not on their count' }, ctx(APC));
    ap.refuseForSgs(s, trip.id, trip.bag_ids[1], { reason: 'No tag' }, ctx(APC));
    expect(s.exceptions).toHaveLength(1);
    expect(s.exceptions[0].notes).toMatch(/2 bag\(s\).*Not on their count.*No tag/);
  });

  it('leaves out a missing bag, a cancelled flight, and a bag that came again on a later truck', () => {
    const trip = truckAtAirport();
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
      ap.confirmOffloadCount(s, trip.id, 1, ctx(APC));
    ap.receiveCheckedBags(s, trip.id, { bagIds: [trip.bag_ids[0]], reportMissing: true }, ctx(APC));
    expect(sgsState(s, trip).toSign.map((b) => b.id)).toEqual([trip.bag_ids[0]]);

    s.trips.push({ ...trip, id: 'TRIP-999999', bag_ids: [trip.bag_ids[0]], offload: { completed_at: new Date(NOW + 60e3).toISOString() } });
    expect(sgsState(s, trip)).toBeNull();
    s.trips.pop();

    s.flights.find((f) => f.id === 'FLT-SV-1821').status = 'Cancelled';
    expect(sgsState(s, trip)).toBeNull();
    expect(() => sign(trip)).toThrow(/waiting for SGS/);
  });

  it('the records and the paper show the signature, and are found by the officer\'s name', () => {
    const trip = arrived();
    expect(voucherHtml(trip)).not.toContain('data-sgs-signature');
    expect(voucherRecords(s, OPS, { filter: 'to_sign' })).toHaveLength(1);
    ap.refuseForSgs(s, trip.id, trip.bag_ids[0], { reason: 'Tag unreadable' }, ctx(APC));
    sign(trip);
    const html = voucherHtml(trip);
    expect(html).toContain(SIG);
    expect(html).toContain('A. Officer (SGS)');
    expect(html).toContain('Tag unreadable');
    expect(voucherRecords(s, OPS, { filter: 'refused', query: 'a. officer' })).toHaveLength(1);
    const [line] = voucherLedger(s, OPS);
    expect(line).toMatchObject({ sgs: 'Signed by SGS: 1, 1 refused', sgs_officer: 'A. Officer', sgs_bags: 1, sgs_refused_tags: bagById(trip.bag_ids[0]).airline_tag_no });
    expect(Object.keys(line).sort()).toEqual([...VOUCHER_COLUMNS].sort());
    expect(JSON.stringify(line)).not.toContain('base64');
  });
});

describe('holding a cancelled flight at the airport', () => {
  it('offers only cancelled-flight bags and needs somewhere to put them', () => {
    const trip = offloaded();
    expect(ap.cancelledAtAirport(s, APC)).toHaveLength(0);
    s.flights.find((f) => f.id === 'FLT-SV-1821').status = 'Cancelled';
    const here = ap.cancelledAtAirport(s, APC);
    expect(here.map((b) => b.id)).toEqual(trip.bag_ids);
    expect(() => ap.holdCancelledBags(s, here.map((b) => b.id), { rack: '' }, ctx(APC))).toThrow(/where/i);
    const r = ap.holdCancelledBags(s, here.map((b) => b.id), { rack: 'A-12' }, ctx(APC));
    expect(r.held).toBe(2);
    expect(bagById(trip.bag_ids[0]).status).toBe('Held – Cancelled Flight');
    expect(bagById(trip.bag_ids[0]).holding_rack).toBe('A-12');
    // a cancelled flight is never handed over
    expect(ap.signQueue(s, APC, { now: NOW })).toHaveLength(0);
  });
});

describe('summary and exceptions', () => {
  it('counts each airport stage and keeps exceptions read-only for the Coordinator', () => {
    const trip = truckAtAirport();
    let sum = ap.airportSummary(s, APC, { now: NOW });
    expect(sum).toMatchObject({ enRoute: 0, atGate: 1, toOffload: 0, atAirport: 0 });
    ap.checkSeal(s, trip.id, { sealNo: SEAL }, ctx(APC));
    expect(ap.airportSummary(s, APC, { now: NOW })).toMatchObject({ atGate: 0, toOffload: 1 });
    receiveAll(trip);
    expect(ap.airportSummary(s, APC, { now: NOW })).toMatchObject({ atAirport: 2, toSign: 1, refused: 0, withAuthority: 0 });
    sign(trip);
    sum = ap.airportSummary(s, APC, { now: NOW });
    expect(sum).toMatchObject({ atAirport: 0, toSign: 0, withAuthority: 2 });
    expect(ap.airportExceptions(s, APC)).toEqual([]);
    expect(() => ap.airportSummary(s, OPS, { now: NOW })).not.toThrow();
  });
});
