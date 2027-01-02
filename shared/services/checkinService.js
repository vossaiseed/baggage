/**
 * checkinService — everything Check-in Staff do AT THE TRAVELER'S RESIDENCE (there is no counter):
 * assignment list → start route → arrived → 1 identity → 2 boarding pass handed over → 3 bags (count, then a tag and a
 * weight per bag; the order is enforced, `assertBagsOpen`) → count match → complete check-in (bags → Checked-in) → hand bags to Transport.
 *
 * All bag status changes go through bagService.advanceBag; permissions through rbac; scans through
 * scanService.recordScan.
 */
import { can, assertCan, scopeFilter } from '../rbac.js';
import { getConfig } from '../config.js';
import { ROLE } from '../constants.js';
import { collectionPriority } from '../time/window.js';
import { makeBag } from '../models.js';
import { advanceBag } from './bagService.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { raiseException } from './exceptionService.js';
import { recordScan } from './scanService.js';
import { ServiceError } from './errors.js';
import { validateLpn } from '../tags/validateLpn.js';
import { integrations } from '../integrations/index.js';
import { airlinePolicyFor, collectionOpenFor } from './travelerService.js';
import { alertAddressNeedsTruck } from './transportService.js';
import { plannedFor, visitHolder, whoseVisit } from '../visitOwner.js';

const ms = (d) => new Date(d).getTime();
const norm = (s) => String(s || '').trim().toUpperCase();
const riyadhTime = (iso) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(iso));
const MAX_SCALE_KG = 60;

/* ───────────────────────── lookups ───────────────────────── */

function getAssignment(state, id, user, permission = 'assignment:update') {
  const a = state.collectionAssignments.find((x) => x.id === id);
  if (!a) throw new ServiceError('NOT_FOUND', 'Assignment not found.');
  assertCan(user, permission, a);
  return a;
}
const travelerOf = (state, a) => state.travelers.find((t) => t.id === a.traveler_id);

const NOT_PRESENTED = 'Not presented at the residence';

/** The bags still in play for this assignment (withdrawn bags — left with the traveler — are excluded). */
export function activeBags(state, a) {
  return state.bags.filter((b) => b.traveler_id === a.traveler_id && b.flight_id === a.flight_id && !b.withdrawn && !b.legacy)
    .sort((x, y) => x.id.localeCompare(y.id));
}

/* ───────────────────────── list + route ───────────────────────── */

/** Great-circle-ish distance (km) good enough for ordering stops in one district. */
function dist(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return 6371 * Math.sqrt(dLat * dLat + dLng * dLng);
}

/** Nearest-neighbour stop order from `origin`. Items without coordinates go last (stable). @returns {string[]} ids in visiting order */
export function routeOrder(origin, stops) {
  const withPos = stops.filter((s) => s.lat != null && s.lng != null);
  const without = stops.filter((s) => s.lat == null || s.lng == null).map((s) => s.id);
  const order = [];
  let cur = origin;
  const left = [...withPos];
  while (left.length) {
    left.sort((a, b) => dist(cur, a) - dist(cur, b) || a.id.localeCompare(b.id));
    const next = left.shift();
    order.push(next.id);
    cur = next;
  }
  return [...order, ...without];
}

const OPEN_STATUSES = ['Assigned', 'Rescheduled', 'En Route', 'Arrived', 'Collected'];

const TO_COLLECT = ['Assigned', 'Rescheduled', 'En Route', 'Arrived'];
const DONE = ['Collected', 'Handed to Transport'];

/** Finished visits needed before their own timing replaces the setting. */
const MEASURED_VISITS = 10;

/**
 * Minutes one visit takes: the median of the visits checked in during the last 24 h once there are enough of them, else
 * the `minutesPerVisit` setting. A visit's clock starts at its route or at the same collector's previous check-in,
 * whichever is later: ten people in one hotel share one route start, and nine of them were waiting, not being visited.
 * @returns {{ minutes: number, measured: boolean }}
 */
export function visitMinutes(state, now = Date.now()) {
  const last = new Map(); // collector → when they finished their previous visit
  const took = (state.collectionAssignments || [])
    .filter((a) => a.collected_at && a.route_started_at && ms(now) - ms(a.collected_at) < 24 * 3600e3)
    .sort((a, b) => ms(a.collected_at) - ms(b.collected_at))
    .map((a) => {
      const from = Math.max(ms(a.route_started_at), last.get(a.check_in_staff_id) ?? 0);
      last.set(a.check_in_staff_id, ms(a.collected_at));
      return (ms(a.collected_at) - from) / 60e3;
    }).filter((m) => m > 0).sort((a, b) => a - b);
  if (took.length < MEASURED_VISITS) return { minutes: getConfig().minutesPerVisit, measured: false };
  const mid = Math.floor(took.length / 2);
  return { minutes: took.length % 2 ? took[mid] : (took[mid - 1] + took[mid]) / 2, measured: true };
}

/** The bags have left the residence, so nobody needs to come for them. */
export const bagsPastTheDoor = (bags) => bags.some((b) => !['Declared', 'Data Verified', 'Tag Assigned'].includes(b.status));

/**
 * Every live flight with collections, in the order to work them (`collectionPriority` in time/window.js). Counts all
 * areas, so every screen and every person sees the same number for a flight. A traveler who has no visit yet counts as
 * a visit still to make — unless they were rejected, or their bags have already left the residence (a rebooked one). A
 * visit Ops gave to someone counts as that person's work only.
 */
export function flightPriorities(state, { now = Date.now() } = {}) {
  const live = new Map(state.flights.filter((f) => !f.legacy && !['Cancelled', 'Completed'].includes(f.status))
    .map((f) => [f.id, { flight: f, visits: new Map(), pending: 0, any: false }]));
  const byTraveler = (list) => { const m = new Map(); for (const x of list) { if (!m.has(x.traveler_id)) m.set(x.traveler_id, []); m.get(x.traveler_id).push(x); } return m; };
  const visits = byTraveler(state.collectionAssignments || []);
  const bags = byTraveler((state.bags || []).filter((b) => !b.legacy && !b.withdrawn));
  for (const t of state.travelers || []) {
    const row = !t.legacy && live.get(t.flight_id);
    if (!row) continue;
    const a = (visits.get(t.id) || []).filter((x) => x.flight_id === t.flight_id && x.status !== 'Cancelled').at(-1);
    const st = a?.status;
    const none = !a && !t.data_rejected && !bagsPastTheDoor(bags.get(t.id) || []);
    if (a || none) row.any = true;
    if (none || TO_COLLECT.includes(st) || st === 'Traveler Absent') {
      const areaId = a?.collection_area_id ?? t.collection_area_id ?? null;
      const staffId = a ? plannedFor(state, a)?.id ?? null : null;
      const key = `${areaId}|${staffId}`;
      if (!row.visits.has(key)) row.visits.set(key, { areaId, staffId, count: 0 });
      row.visits.get(key).count++;
      row.pending++;
    } else if (st === 'Collected') row.pending++; // no visit left, but the bags are not with Transport yet
  }
  const collectors = (state.users || []).filter((u) => u.role === ROLE.CHECKIN && u.status !== 'Disabled')
    .map((u) => ({ id: u.id, areaId: u.all_areas ? null : u.area_id }));
  return collectionPriority([...live.values()].filter((r) => r.any)
    .map((r) => ({ flight: r.flight, pending: r.pending, visits: [...r.visits.values()] })),
  collectors, { now, minutesPerVisit: visitMinutes(state, now).minutes });
}

/**
 * My area's assignments, grouped by flight, most urgent flight first (P1), with everything the
 * staff card shows. Read-only.
 * @returns {{ flight: any, items: any[] }[]}
 */
export function listAssignments(state, user, { now = Date.now(), includeDone = false } = {}) {
  const mine = scopeFilter(user, 'collectionAssignments', state.collectionAssignments)
    .filter((a) => includeDone || OPEN_STATUSES.includes(a.status));
  const order = flightPriorities(state, { now });
  const place = new Map(order.map((r, i) => [r.flight.id, i]));
  const ranks = new Map(order.map((r) => [r.flight.id, r.priority]));
  const items = mine.map((a) => {
    const traveler = state.travelers.find((t) => t.id === a.traveler_id);
    const residence = state.residences.find((r) => r.id === a.residence_id) || null;
    const flight = state.flights.find((f) => f.id === a.flight_id) || null;
    const bags = activeBags(state, a);
    const releasedTags = state.bagTags.filter((t) => t.tag_type === 'IATA_LPN' && t.traveler_id === a.traveler_id && t.flight_id === a.flight_id && t.status === 'Released').length;
    return {
      assignment: a, traveler, residence, flight, bags, priority: ranks.get(a.flight_id) ?? 99, releasedTags,
      boardingPass: traveler?.boarding_pass_verified ? 'Verified' : (traveler?.boarding_pass_flag ? 'Flagged' : 'Not verified'),
      mapsUrl: residence?.lat != null ? `https://www.google.com/maps?q=${residence.lat},${residence.lng}` : null,
      routeOrder: a.route_order,
      /** `mine` · `open` (Ops chose nobody) · `other`, and who has it (docs/ops-assign-checkin-plan.md) */
      whose: whoseVisit(state, a, user), holder: visitHolder(state, a),
    };
  });
  // route order per flight (nearest neighbour from the area centre) — computed, persisted when the route starts
  const byFlight = new Map();
  for (const it of items) { const k = it.assignment.flight_id; if (!byFlight.has(k)) byFlight.set(k, []); byFlight.get(k).push(it); }
  const groups = [...byFlight.values()].map((arr) => {
    // A route starts from the centre of an area. One account may work several areas, so order each area's stops from
    // its own centre and run the areas one after another.
    let offset = 0;
    for (const areaId of [...new Set(arr.map((i) => i.assignment.collection_area_id))].sort()) {
      const part = arr.filter((i) => i.assignment.collection_area_id === areaId);
      const area = state.collectionAreas.find((x) => x.id === areaId);
      if (area?.lat != null) {
        const ord = routeOrder(area, part.map((i) => ({ id: i.assignment.id, lat: i.residence?.lat, lng: i.residence?.lng })));
        part.forEach((i) => { i.routeOrder = i.assignment.route_order ?? offset + ord.indexOf(i.assignment.id) + 1; });
      }
      offset += part.length;
    }
    arr.sort((x, y) => (x.routeOrder ?? 99) - (y.routeOrder ?? 99) || x.assignment.id.localeCompare(y.assignment.id));
    return { flight: arr[0].flight, items: arr };
  });
  return groups.sort((a, b) => (place.get(a.flight?.id) ?? 99) - (place.get(b.flight?.id) ?? 99) || ms(a.flight?.cut_off_at ?? 0) - ms(b.flight?.cut_off_at ?? 0));
}

/**
 * My area's flights for the Assignments home, most urgent first: the same order and numbers Backend → Check-in shows
 * (`flightPriorities`). A flight I have finished — every bag handed to Transport — drops below the rest and reads
 * `done`, even while another area still works on it. Cancelled collections are left out. Read-only.
 * The numbers are my own work: residences Ops gave to a colleague are only counted in `others`.
 * @returns {{ flight: any, priority: number|null, band: string, closesAt: string|null, customers: number, toCollect: number, toHandOver: number, done: number, absent: number, bags: number, others: number }[]}
 */
export function listFlights(state, user, { now = Date.now() } = {}) {
  const order = flightPriorities(state, { now });
  const place = new Map(order.map((r, i) => [r.flight.id, i]));
  const items = listAssignments(state, user, { now, includeDone: true }).flatMap((g) => g.items)
    .filter((i) => i.flight && i.assignment.status !== 'Cancelled');
  const rows = new Map();
  for (const it of items) {
    const r = rows.get(it.flight.id) || { flight: it.flight, priority: it.priority, band: 'done', closesAt: null, customers: 0, toCollect: 0, toHandOver: 0, done: 0, absent: 0, bags: 0, others: 0 };
    rows.set(it.flight.id, r);
    if (it.whose === 'other') { r.others++; continue; }
    r.customers++;
    r.bags += it.bags.length;
    const st = it.assignment.status;
    if (TO_COLLECT.includes(st)) r.toCollect++;
    else if (DONE.includes(st)) { r.done++; if (st === 'Collected') r.toHandOver++; }
    else if (st === 'Traveler Absent') r.absent++;
  }
  for (const r of rows.values()) {
    const rank = order[place.get(r.flight.id)];
    r.closesAt = rank?.closesAt ?? null;
    if (r.toCollect + r.absent + r.toHandOver === 0) r.priority = null; else r.band = rank?.band ?? 'done';
  }
  const finished = (r) => (r.band === 'done' ? 1 : 0);
  return [...rows.values()].sort((a, b) => finished(a) - finished(b) || (place.get(a.flight.id) ?? 99) - (place.get(b.flight.id) ?? 99)
    || ms(a.flight.cut_off_at ?? 0) - ms(b.flight.cut_off_at ?? 0) || a.flight.id.localeCompare(b.flight.id));
}

/**
 * One flight's customers in my area. The ones still to collect come first, in route order; collected ones follow.
 * Same item shape as `listAssignments`. Read-only.
 * @returns {{ flight: any, priority: number|null, band: string, closesAt: string|null, customers: number, toCollect: number, toHandOver: number, done: number, absent: number, bags: number, others: number, items: any[] } | null}
 *   null when I have no collections for that flight
 */
export function flightCustomers(state, user, flightId, { now = Date.now() } = {}) {
  const summary = listFlights(state, user, { now }).find((r) => r.flight.id === flightId);
  if (!summary) return null;
  const collected = (i) => (DONE.includes(i.assignment.status) ? 1 : 0);
  const items = listAssignments(state, user, { now, includeDone: true }).flatMap((g) => g.items)
    .filter((i) => i.assignment.flight_id === flightId && i.assignment.status !== 'Cancelled')
    .sort((x, y) => collected(x) - collected(y) || (x.routeOrder ?? 99) - (y.routeOrder ?? 99) || x.assignment.id.localeCompare(y.assignment.id));
  return { ...summary, items };
}

/* ───────────────────────── route / arrival / absent ───────────────────────── */

/**
 * Options: `announce: false` tells the traveler nothing (the collector is already in the building); `sms: false` leaves
 * out only the text message (another visit already sent it to this phone).
 */
export function startRoute(state, id, { etaMinutes = 20, announce = true, sms = true } = {}, ctx) {
  const a = getAssignment(state, id, ctx.user);
  if (!['Assigned', 'Rescheduled'].includes(a.status)) throw new ServiceError('INVALID_STATE', `A collection that is "${a.status}" cannot start a route.`);
  if (whoseVisit(state, a, ctx.user) === 'other') throw new ServiceError('NOT_YOURS', `Assigned to ${visitHolder(state, a).name}. Ask Operations to change it.`);
  const area = state.collectionAreas.find((x) => x.id === a.collection_area_id);
  const res = state.residences.find((r) => r.id === a.residence_id);
  const peers = state.collectionAssignments.filter((x) => x.flight_id === a.flight_id && x.collection_area_id === a.collection_area_id && OPEN_STATUSES.includes(x.status));
  if (area?.lat != null) {
    const ord = routeOrder(area, peers.map((p) => { const r = state.residences.find((q) => q.id === p.residence_id); return { id: p.id, lat: r?.lat, lng: r?.lng }; }));
    a.route_order = ord.indexOf(a.id) + 1;
  }
  a.status = 'En Route';
  a.route_started_at = nowIso(ctx);
  a.eta = new Date(ms(nowIso(ctx)) + etaMinutes * 60e3).toISOString();
  a.check_in_staff_id = ctx.user.id;
  const t = travelerOf(state, a);
  if (announce) notify(state, { traveler_id: t.id, title: 'Your collector is on the way', body: `${ctx.user.name} will arrive around ${riyadhTime(a.eta)} (Riyadh time).` }, ctx);
  if (announce && sms) integrations().sms.send(state, { traveler_id: t.id, phone: res?.contact_phone, text: `Check In: ${ctx.user.name} is on the way to collect your bags (ETA ${etaMinutes} min).` }, ctx);
  audit(state, ctx, { action: 'assignment.start_route', entity: 'CollectionAssignment', entityId: a.id, after: { eta: a.eta, route_order: a.route_order } });
  return a;
}

export function markArrived(state, id, { gps = null } = {}, ctx) {
  const a = getAssignment(state, id, ctx.user);
  if (a.status !== 'En Route') throw new ServiceError('INVALID_STATE', 'Start the route before marking arrival.');
  a.status = 'Arrived';
  a.arrived_at = nowIso(ctx);
  a.gps = gps ? { lat: gps.lat ?? null, lng: gps.lng ?? null, accuracy: gps.accuracy ?? null, simulated: !!gps.simulated } : null;
  audit(state, ctx, { action: 'assignment.arrived', entity: 'CollectionAssignment', entityId: a.id, after: { gps: a.gps } });
  return a;
}

/**
 * Identity: the traveler's Nusuk ID card is scanned (QR / barcode), or its 10-digit number typed when it will not scan
 * (the scanner's Manual entry, logged MANUAL), + the photo check. A traveler Nusuk never named (verified from the
 * airline's flight data alone) has no Nusuk ID: for them the last 4 passport characters are typed instead.
 * Not verified by Backend → "Call supervisor" and STOP (Ops is notified). Three wrong IDs → High Data Mismatch.
 * Every Nusuk ID read is a ScanEvent (`RESIDENCE_NUSUK_ID`): it identifies the traveler and moves no bag.
 * Input: `{ nusukId, method, symbology, device_id }` from the scanner, `last4` (no Nusuk ID only), `photoOk`.
 */
export function confirmIdentity(state, id, { nusukId, method, symbology, device_id, last4, photoOk }, ctx) {
  const a = getAssignment(state, id, ctx.user);
  if (a.status !== 'Arrived') throw new ServiceError('INVALID_STATE', 'Mark arrival before checking identity.');
  const t = travelerOf(state, a);
  assertCan(ctx.user, 'traveler:read', t);
  if (!t.data_verified) {
    a.supervisor_called = true;
    notify(state, { role: 'ops_manager', title: `Supervisor needed: ${t.name}`, body: 'Traveler data is not verified by Backend. Check-in stopped at the residence.', severity: 'critical' }, ctx);
    audit(state, ctx, { action: 'checkin.supervisor_called', entity: 'CollectionAssignment', entityId: a.id });
    throw new ServiceError('NOT_VERIFIED', 'This traveler has not been verified by Backend. Call your supervisor — check-in is stopped.', { persist: true });
  }
  if (!photoOk) throw new ServiceError('PHOTO_MISMATCH', 'Confirm the traveler matches the photo.');
  const byNusuk = !!t.nusuk_id;
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  let ok;
  if (byNusuk) {
    if (!String(nusukId ?? '').trim()) throw new ServiceError('NUSUK_ID_REQUIRED', 'Scan the traveler’s Nusuk ID card, or type its number.');
    ok = digits(nusukId) === digits(t.nusuk_id);
    recordScan(state, {
      step: 'RESIDENCE_NUSUK_ID', method: method || 'MANUAL', symbology, device_id, raw_value: String(nusukId), result: ok ? 'OK' : 'UNKNOWN',
      flight_id: a.flight_id, traveler_id: t.id, assignment_id: a.id, note: ok ? null : 'Not this traveler’s Nusuk ID',
    }, ctx);
  } else {
    ok = /^[A-Z0-9]{4}$/.test(norm(last4)) && norm(last4) === norm(t.passport).slice(-4);
  }
  if (!ok) {
    a.identity_attempts = (a.identity_attempts || 0) + 1;
    if (a.identity_attempts >= 3) {
      raiseException(state, { type: 'Data Mismatch', severity: 'High', assignment_id: a.id, traveler_id: t.id, flight_id: a.flight_id, area_id: a.collection_area_id, notes: `${byNusuk ? 'Nusuk ID' : 'Passport last 4 characters'} did not match after 3 attempts.` }, ctx);
    }
    throw new ServiceError(byNusuk ? 'NUSUK_ID_MISMATCH' : 'PASSPORT_MISMATCH', byNusuk ? 'This Nusuk ID does not match the traveler. Check the card and scan again.' : 'The last 4 characters of the passport do not match.', { persist: true });
  }
  a.identity = { verified: true, at: nowIso(ctx), by: ctx.user.id, by_document: byNusuk ? 'nusuk_id' : 'passport_last4', method: byNusuk ? (method || 'MANUAL') : 'MANUAL' };
  audit(state, ctx, { action: 'checkin.identity', entity: 'CollectionAssignment', entityId: a.id, after: { by_document: a.identity.by_document } });
  return a;
}

/** The boarding pass number the airline printed for this traveler (the airline's own data first), or null. */
export function boardingPassOf(t) {
  return t?.airline?.boarding_pass_no || t?.boarding_pass_no || null;
}
/** 'handed' · 'to_hand' (the airline printed one and it is still in the pack) · 'none' (the airline gave no number). */
function boardingPassState(state, a) {
  if (!boardingPassOf(travelerOf(state, a))) return 'none';
  return a.boarding_pass?.handed ? 'handed' : 'to_hand';
}
/** Step 3 (count, tags, weights) opens after the identity and after the boarding pass is given, when there is one. */
function assertBagsOpen(state, a, identityMessage) {
  if (a.status !== 'Arrived' || !a.identity?.verified) throw new ServiceError('INVALID_STATE', identityMessage);
  if (boardingPassState(state, a) === 'to_hand') throw new ServiceError('BOARDING_PASS_FIRST', 'Give the traveler their boarding pass first, then do the bags.');
}
const bpNorm = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Hand over the airline's pre-printed boarding pass: the Check-in Staff scan it (or type its number, MANUAL) and give
 * it to the traveler. It must be THIS traveler's pass: the number the airline gave for them. Check In never prints one.
 * Recorded as a ScanEvent `RESIDENCE_BOARDING_PASS` (moves no bag). A traveler the airline gave no number has nothing
 * to hand over, and check-in is not held for it.
 * @param {{ value: string, method: string, symbology?: string, device_id?: string }} scan
 * @returns {{ ok: boolean, message: string, assignment: any }}
 */
export function handBoardingPass(state, id, scan, ctx) {
  const a = getAssignment(state, id, ctx.user);
  assertCan(ctx.user, 'boarding_pass:hand', a);
  if (a.status !== 'Arrived' || !a.identity?.verified) throw new ServiceError('INVALID_STATE', 'Confirm the traveler’s identity before handing over the boarding pass.');
  const t = travelerOf(state, a);
  const expected = boardingPassOf(t);
  if (!expected) throw new ServiceError('NO_BOARDING_PASS', 'The airline gave no boarding pass for this traveler. Tell Backend.');
  const ok = !!bpNorm(scan?.value) && bpNorm(scan.value) === bpNorm(expected);
  const duplicate = ok && !!a.boarding_pass?.handed;
  recordScan(state, {
    step: 'RESIDENCE_BOARDING_PASS', method: scan?.method || 'MANUAL', symbology: scan?.symbology, device_id: scan?.device_id, raw_value: String(scan?.value ?? ''),
    result: duplicate ? 'DUPLICATE' : ok ? 'OK' : 'UNKNOWN', flight_id: a.flight_id, traveler_id: t.id, assignment_id: a.id,
    note: ok ? null : 'Not this traveler’s boarding pass',
  }, ctx);
  if (!ok) return { ok: false, message: `This is not ${t.name}’s boarding pass. Check the name on it and scan the right one.`, assignment: a };
  if (duplicate) return { ok: true, message: 'Boarding pass already handed over.', assignment: a };
  a.boarding_pass = { handed: true, no: expected, at: nowIso(ctx), by: ctx.user.id, method: scan.method || 'MANUAL' };
  audit(state, ctx, { action: 'checkin.boarding_pass_handed', entity: 'CollectionAssignment', entityId: a.id, after: { no: expected } });
  return { ok: true, message: `Boarding pass ${expected} handed to ${t.name}.`, assignment: a };
}

/**
 * Traveler not at the residence: exception. While the flight's collection window is open the visit can be repeated;
 * once it has closed Ops is told.
 * @returns {{ assignment: any, revisitOffered: boolean, opsNotified: boolean }}
 */
export function markAbsent(state, id, ctx) {
  const a = getAssignment(state, id, ctx.user);
  if (!['En Route', 'Arrived'].includes(a.status)) throw new ServiceError('INVALID_STATE', 'Only a collection in progress can be marked "Traveler Absent".');
  const t = travelerOf(state, a);
  a.status = 'Traveler Absent';
  a.absent_at = nowIso(ctx);
  raiseException(state, { type: 'Traveler Absent', severity: 'Medium', assignment_id: a.id, traveler_id: t.id, flight_id: a.flight_id, area_id: a.collection_area_id, notes: `${t.name} was not at the residence.` }, ctx);
  const revisitOffered = collectionOpenFor(state.flights.find((f) => f.id === a.flight_id), ctx);
  if (revisitOffered) {
    notify(state, { traveler_id: t.id, title: 'We missed you', body: 'We missed you — open the app and ask us to visit again.', severity: 'warning' }, ctx);
    integrations().sms.send(state, { traveler_id: t.id, text: 'Check In: We missed you — open the app and ask us to visit again.' }, ctx);
  } else {
    notify(state, { role: 'ops_manager', title: `Window closing: ${t.name} was absent`, body: 'Residence collection for the flight has closed.', severity: 'critical' }, ctx);
  }
  audit(state, ctx, { action: 'assignment.absent', entity: 'CollectionAssignment', entityId: a.id, after: { revisitOffered, opsNotified: !revisitOffered } });
  return { assignment: a, revisitOffered, opsNotified: !revisitOffered };
}

/**
 * Put an absent traveler back on the list to visit again (status "Rescheduled"): the Check-in Staff of the area, or
 * Backend's check-in desk (`assignment:manage`).
 */
export function revisitAssignment(state, id, ctx) {
  const a = getAssignment(state, id, ctx.user, can(ctx.user, 'assignment:manage') ? 'assignment:manage' : 'assignment:update');
  if (a.status !== 'Traveler Absent') throw new ServiceError('INVALID_STATE', 'Only an absent traveler can be visited again.');
  if (!collectionOpenFor(state.flights.find((f) => f.id === a.flight_id), ctx)) throw new ServiceError('COLLECTION_CLOSED', 'Residence collection for this flight has closed. Ask Operations.');
  Object.assign(a, { status: 'Rescheduled', eta: null, route_order: null });
  const t = travelerOf(state, a);
  notify(state, { traveler_id: t.id, title: 'We will visit again', body: 'Please stay at your residence. You will get a message when your collector is on the way.' }, ctx);
  audit(state, ctx, { action: 'assignment.revisit', entity: 'CollectionAssignment', entityId: a.id, before: { status: 'Traveler Absent' }, after: { status: a.status } });
  return a;
}

/* ───────────────────────── unused tags ───────────────────────── */

/** A bag that is not coming: its pre-printed tag is left over, so it can never be scanned onto another bag. */
function leaveTagUnused(state, a, bag, ctx) {
  bag.airline_scanned = false;
  bag.tag_verified = false;
  const tag = state.bagTags.find((x) => x.tag_type === 'IATA_LPN' && x.bag_id === bag.id && ['Released', 'Attached'].includes(x.status));
  if (tag) Object.assign(tag, { status: 'Unused', unused_at: nowIso(ctx), unused_by: ctx.user.id, unused_assignment_id: a?.id ?? null, returned_at: null, returned_by: null });
}
/** The bag came after all: its tag is usable again. One already given back has to come from Backend again. */
function reuseTag(state, a, bag, ctx) {
  const tag = state.bagTags.find((x) => x.tag_type === 'IATA_LPN' && x.bag_id === bag.id && x.status === 'Unused');
  if (!tag) return;
  if (tag.returned_at) notify(state, { role: 'backend', title: `Tag ${tag.lpn} is needed again`, body: `${travelerOf(state, a).name} brings the bag after all (${a.id}). Hand the tag back to ${ctx.user.name}.`, severity: 'warning' }, ctx);
  Object.assign(tag, { status: 'Released', unused_at: null, unused_by: null, unused_assignment_id: null, returned_at: null, returned_by: null });
}
/** The left-over tags of this visit that the collector still has to give back to Backend. */
export function unusedTags(state, a) {
  return state.bagTags.filter((x) => x.status === 'Unused' && !x.returned_at && x.traveler_id === a.traveler_id && x.flight_id === a.flight_id)
    .sort((x, y) => x.lpn.localeCompare(y.lpn));
}

/* ───────────────────────── bag count vs allowance ───────────────────────── */

/**
 * Bags presented vs the declared/allowed amount.
 *  fewer  → the missing bags are left out (withdrawn), those without a scanned tag first, and their tags become
 *           Unused; a Count Mismatch only when the traveler's number was known. A re-count undoes both
 *  extra within the airline's extra_bags_max → extra bag(s) declared + tag request to Backend
 *  extra beyond the limit → the extra bag(s) stay with the traveler + "Over Airline Limit" exception
 */
export function checkBagCount(state, id, { presented }, ctx) {
  const a = getAssignment(state, id, ctx.user);
  assertBagsOpen(state, a, 'Verify the traveler’s identity first.');
  const n = Number(presented);
  if (String(presented ?? '').trim() === '' || !Number.isInteger(n) || n < 0 || n > 10) throw new ServiceError('INVALID', 'Enter how many bags the traveler presented.');
  const t = travelerOf(state, a);
  const pol = airlinePolicyFor(state, t);
  const allowed = pol.bags_allowed + pol.extra_bags_max;
  // A corrected count: bags left out by the previous count come back before any new "extra" bag is made.
  const leftOut = state.bags.filter((b) => b.traveler_id === a.traveler_id && b.flight_id === a.flight_id && b.withdrawn_reason === NOT_PRESENTED);
  for (const b of leftOut.slice(0, Math.max(0, n - activeBags(state, a).length))) { b.withdrawn = false; b.withdrawn_reason = null; reuseTag(state, a, b, ctx); }
  const bags = activeBags(state, a);
  const declared = bags.length;
  const out = { presented: n, declared, allowed, outcome: 'ok', extraRequested: 0, leftWithTraveler: 0, withdrawn: 0 };

  if (n < declared) {
    // The bags already tagged are standing at the door, so the ones without a scanned tag are the ones that did not come.
    const missing = [...bags].sort((x, y) => Number(!!x.airline_scanned) - Number(!!y.airline_scanned) || y.id.localeCompare(x.id)).slice(0, declared - n);
    for (const b of missing) { b.withdrawn = true; b.withdrawn_reason = NOT_PRESENTED; leaveTagUnused(state, a, b, ctx); out.withdrawn++; }
    out.outcome = 'fewer';
    // The count was assumed from the airline's allowance: bringing fewer is normal, not a discrepancy.
    if (!a.count_assumed) raiseException(state, { type: 'Count Mismatch', severity: 'Medium', assignment_id: a.id, traveler_id: t.id, flight_id: a.flight_id, area_id: a.collection_area_id, notes: `${declared} bag(s) declared, ${n} presented.` }, ctx);
  } else if (n > declared) {
    const accept = Math.min(n, allowed) - declared;
    if (accept > 0) {
      const area = state.collectionAreas.find((x) => x.id === a.collection_area_id);
      for (let i = 0; i < accept; i++) {
        state.bags.push(makeBag({
          id: `BAG-${String(nextCounter(state, 'bag')).padStart(6, '0')}`, traveler_id: t.id, flight_id: a.flight_id, collection_area_id: a.collection_area_id,
          warehouse_id: area?.warehouse_id ?? null, airport_id: 'JED', extra: true, created_at: nowIso(ctx),
        }));
      }
      a.extra_bags = (a.extra_bags || 0) + accept;
      a.extra_approval = 'Requested';
      out.extraRequested = accept;
      out.outcome = 'extra_requested';
      notify(state, { role: 'backend', title: `Extra tag request: ${t.name}`, body: `${accept} extra bag(s) presented at the residence (${t.name}, ${a.id}). Please verify and issue tag(s).`, severity: 'warning' }, ctx);
    }
    if (n > allowed) {
      out.leftWithTraveler = n - allowed;
      out.outcome = accept > 0 ? 'extra_requested' : 'over_limit';
      raiseException(state, { type: 'Over Airline Limit', severity: 'Medium', assignment_id: a.id, traveler_id: t.id, flight_id: a.flight_id, area_id: a.collection_area_id, notes: `${n} bags presented; ${pol.airline.code} allows ${allowed}. ${out.leftWithTraveler} stay with the traveler.` }, ctx);
    }
  }
  a.bags_declared = activeBags(state, a).length;
  a.count_check = out;
  audit(state, ctx, { action: 'checkin.bag_count', entity: 'CollectionAssignment', entityId: a.id, after: out });
  return out;
}

/** Leave a bag with the traveler (e.g. an extra bag whose tag Backend has not issued). */
export function withdrawBag(state, bagId, reason, ctx) {
  const bag = state.bags.find((b) => b.id === bagId);
  if (!bag) throw new ServiceError('NOT_FOUND', 'Bag not found.');
  assertCan(ctx.user, 'bag:update', bag);
  if (!['Declared', 'Data Verified', 'Tag Assigned'].includes(bag.status)) throw new ServiceError('INVALID_STATE', 'Only a bag that has not been checked in can be left with the traveler.');
  if (!String(reason || '').trim()) throw new ServiceError('REASON_REQUIRED', 'A reason is required.');
  bag.withdrawn = true;
  bag.withdrawn_reason = reason.trim();
  const a = state.collectionAssignments.find((x) => x.traveler_id === bag.traveler_id && x.flight_id === bag.flight_id && OPEN_STATUSES.includes(x.status));
  leaveTagUnused(state, a, bag, ctx);
  if (a) a.bags_declared = activeBags(state, a).length;
  audit(state, ctx, { action: 'bag.withdraw', entity: 'Bag', entityId: bag.id, note: reason.trim() });
  return bag;
}

/* ───────────────────────── weigh ───────────────────────── */

/**
 * Weigh one bag or several. Each row: weight, "Meets airline criteria ✓/✗ (max X kg)", and
 * "Repack required" on ✗ rows only. Can be re-run after a repack.
 * @param {Record<string, number|string>} weights bagId → kg
 * @returns {{ bag_id: string, weight_kg: number, meets: boolean, max: number, repack: boolean }[]}
 */
export function recordWeights(state, id, weights, ctx) {
  const a = getAssignment(state, id, ctx.user);
  assertBagsOpen(state, a, 'Verify the traveler’s identity before weighing.');
  const max = airlinePolicyFor(state, travelerOf(state, a)).max_bag_weight_kg;
  const bags = activeBags(state, a);
  const rows = [];
  for (const b of bags) {
    if (!(b.id in weights) || weights[b.id] === '' || weights[b.id] == null) continue;
    const w = Number(weights[b.id]);
    if (!Number.isFinite(w) || w <= 0 || w > MAX_SCALE_KG) throw new ServiceError('INVALID_WEIGHT', `Enter a weight between 0.1 and ${MAX_SCALE_KG} kg.`);
    b.weight_kg = Math.round(w * 10) / 10;
    b.meets_airline_criteria = b.weight_kg <= max;
    rows.push({ bag_id: b.id, weight_kg: b.weight_kg, meets: b.meets_airline_criteria, max, repack: !b.meets_airline_criteria });
  }
  audit(state, ctx, { action: 'checkin.weigh', entity: 'CollectionAssignment', entityId: a.id, after: { rows: rows.length, repack: rows.filter((r) => r.repack).length } });
  return rows;
}

/* ───────────────────────── tags: attach & scan ───────────────────────── */

const swap = (x, y, key) => { const t = x[key]; x[key] = y[key]; y[key] = t; };

/**
 * One scan at the residence: the bag's airline tag (ITF), once per bag. The app binds the scanned tag to that bag
 * (swapping with the traveler's other bag if needed). Every scan is saved as a ScanEvent with its method. Failures
 * return { ok:false } with the exact error (Invalid format / Duplicate / Not released / Wrong flight …) and raise the
 * matching exception.
 *
 * @param {{ value: string, method: 'HANDHELD'|'CAMERA'|'MANUAL', symbology?: string, device_id?: string }} scan
 * @returns {{ ok: boolean, result: string, message: string, bag: any, exception?: any }}
 */
export function scanTag(state, assignmentId, bagId, scan, ctx) {
  const a = getAssignment(state, assignmentId, ctx.user);
  assertCan(ctx.user, 'tag:attach', state.bags.find((b) => b.id === bagId) || a);
  assertBagsOpen(state, a, 'Verify the traveler’s identity before attaching tags.');
  const bags = activeBags(state, a);
  const bag = bags.find((b) => b.id === bagId);
  if (!bag) throw new ServiceError('NOT_FOUND', 'Bag not found on this assignment.');
  const t = travelerOf(state, a);
  const base = { step: 'RESIDENCE_AIRLINE_TAG', method: scan.method, symbology: scan.symbology, device_id: scan.device_id, raw_value: scan.value, flight_id: a.flight_id, traveler_id: t.id, bag_id: bag.id, assignment_id: a.id };
  const fail = (result, message, exceptionType, code) => {
    recordScan(state, { ...base, result, note: message }, ctx);
    const exception = exceptionType ? raiseException(state, { type: exceptionType, severity: 'Medium', assignment_id: a.id, traveler_id: t.id, flight_id: a.flight_id, bag_id: bag.id, value: String(scan.value), area_id: a.collection_area_id, notes: message }, ctx) : undefined;
    return { ok: false, result, code, message, bag, exception };
  };

  if (bag.status !== 'Tag Assigned') {
    return fail('WRONG_STEP', bag.status === 'Checked-in' ? 'This bag is already checked in.' : 'Tags for this bag have not been released by Backend yet.', 'Tag Not Released', 'NOT_RELEASED');
  }

  const airline = state.airlines.find((x) => x.code === state.flights.find((f) => f.id === a.flight_id)?.airline_code);
  const v = validateLpn(scan.value, { mode: 'scan', airline, tags: state.bagTags, flightId: a.flight_id, travelerId: t.id, travelers: state.travelers });
  if (!v.ok) return fail(v.result, v.message, v.exception_type, v.code);
  const tag = v.tag;
  // the tag must be one of THIS traveler's bags' tags; swap with whichever bag currently holds it
  const holder = bags.find((b) => b.id === tag.bag_id);
  if (!holder) return fail('UNKNOWN', 'That tag is not assigned to any of this traveler’s bags.', 'Wrong Flight Tag', 'NOT_THIS_TRAVELER');
  if (holder.id !== bag.id) {
    const mine = state.bagTags.find((x) => x.tag_type === 'IATA_LPN' && x.bag_id === bag.id && x.status !== 'Void');
    swap(bag, holder, 'airline_tag_no');
    tag.bag_id = bag.id;
    if (mine) mine.bag_id = holder.id;
    if (holder.airline_scanned) { holder.airline_scanned = false; holder.tag_verified = false; }
  }
  tag.status = 'Attached';
  bag.airline_scanned = true;
  bag.tag_verified = true;
  recordScan(state, { ...base, result: 'OK' }, ctx);
  audit(state, ctx, { action: 'tag.scan', entity: 'Bag', entityId: bag.id, after: { verified: true } });
  return { ok: true, result: 'OK', message: `Airline tag ${bag.airline_tag_no} bound.`, bag };
}

/** "Damaged tag": ask Backend for a replacement (Backend voids the LPN and releases a spare). */
export function requestDamagedTag(state, bagId, reason, ctx) {
  const bag = state.bags.find((b) => b.id === bagId);
  if (!bag) throw new ServiceError('NOT_FOUND', 'Bag not found.');
  assertCan(ctx.user, 'tag:request_replacement', bag);
  if (!bag.airline_tag_no) throw new ServiceError('NO_AIRLINE_TAG', 'This bag has no airline tag to replace.');
  const tag = state.bagTags.find((x) => x.tag_type === 'IATA_LPN' && x.lpn === bag.airline_tag_no && x.status !== 'Void');
  const t = state.travelers.find((x) => x.id === bag.traveler_id);
  const exc = raiseException(state, { type: 'Damaged Tag', severity: 'Medium', traveler_id: bag.traveler_id, flight_id: bag.flight_id, bag_id: bag.id, tag_id: tag?.id ?? null, value: bag.airline_tag_no, area_id: bag.collection_area_id,
    notes: `Damaged tag ${bag.airline_tag_no} (${t?.name || bag.traveler_id}): ${String(reason || 'damaged').trim()}` }, ctx);
  notify(state, { role: 'backend', title: 'Replacement tag requested', body: exc.notes, severity: 'warning' }, ctx);
  bag.airline_scanned = false;
  bag.tag_verified = false;
  return exc;
}

/* ───────────────────────── count match + complete + hand-off ───────────────────────── */

/** declared = weighed = tags scanned, and every bag meets the airline criteria. */
export function countMatch(state, id) {
  const a = state.collectionAssignments.find((x) => x.id === id);
  if (!a) throw new ServiceError('NOT_FOUND', 'Assignment not found.');
  const bags = activeBags(state, a);
  const declared = bags.length;
  const weighed = bags.filter((b) => b.weight_kg > 0).length;
  const tagged = bags.filter((b) => b.tag_verified).length;
  const repack = bags.filter((b) => b.weight_kg > 0 && b.meets_airline_criteria === false).length;
  const blockers = [];
  if (!declared) blockers.push('No bags to check in.');
  if (!a.identity?.verified) blockers.push('Identity not verified');
  const boardingPass = boardingPassState(state, a);
  if (boardingPass === 'to_hand') blockers.push('Boarding pass not given to the traveler');
  bags.forEach((b, i) => {
    if (!b.tag_verified) blockers.push(b.status === 'Tag Assigned' ? `Bag ${i + 1} has no tag scanned` : `Bag ${i + 1} waits for a tag from Backend`);
    if (!(b.weight_kg > 0)) blockers.push(`Bag ${i + 1} has no weight`);
    else if (b.meets_airline_criteria === false) blockers.push(`Bag ${i + 1} is over the weight limit: repack it`);
  });
  return { declared, weighed, tagged, repack, boardingPass, ok: blockers.length === 0, blockers };
}

/** Complete check-in: every bag Tag Assigned → Checked-in (advanceBag), digital receipt, assignment Collected. */
export function completeCheckin(state, id, ctx) {
  const a = getAssignment(state, id, ctx.user);
  if (a.status !== 'Arrived') throw new ServiceError('INVALID_STATE', 'Only an assignment in progress can be completed.');
  const m = countMatch(state, id);
  if (!m.ok) throw new ServiceError('COUNT_MISMATCH', `Cannot complete check-in: ${m.blockers.join('; ')}.`);
  const bags = activeBags(state, a);
  for (const b of bags) advanceBag(state, b.id, 'Checked-in', { user: ctx.user, now: ctx.now, countMatch: true, note: 'Checked in at the residence' });
  for (const b of bags) {
    const tag = state.bagTags.find((x) => x.tag_type === 'IATA_LPN' && x.bag_id === b.id && x.status === 'Attached');
    if (tag) tag.status = 'Scanned';
  }
  a.status = 'Collected';
  a.collected_at = nowIso(ctx);
  a.receipt = {
    no: `RCPT-${a.id}`, at: a.collected_at,
    bags: bags.map((b) => ({ bag_id: b.id, airline_tag_no: b.airline_tag_no, weight_kg: b.weight_kg })),
    boarding_pass_no: a.boarding_pass?.handed ? a.boarding_pass.no : null,
  };
  const t = travelerOf(state, a);
  const res = state.residences.find((r) => r.id === a.residence_id);
  const list = a.receipt.bags.map((b) => b.airline_tag_no).join(', ');
  notify(state, { traveler_id: t.id, title: 'Bags checked in — digital receipt', body: `Tags: ${list}` }, ctx);
  integrations().sms.send(state, { traveler_id: t.id, phone: res?.contact_phone, text: `Check In: ${bags.length} bag(s) checked in. Tags: ${list}. Receipt ${a.receipt.no}.` }, ctx);
  audit(state, ctx, { action: 'checkin.complete', entity: 'CollectionAssignment', entityId: a.id, after: { bags: bags.length, receipt: a.receipt.no } });
  return a;
}

/** Hand the checked-in bags to Transport at the door — the building becomes a "Ready" pickup stop. */
export function handToTransport(state, id, ctx, { announce = true } = {}) {
  const a = getAssignment(state, id, ctx.user);
  if (a.status !== 'Collected') throw new ServiceError('INVALID_STATE', 'Complete check-in before handing bags to Transport.');
  const n = activeBags(state, a).filter((b) => b.status === 'Checked-in').length;
  const area = state.collectionAreas.find((x) => x.id === a.collection_area_id);
  const residence = state.residences.find((r) => r.id === a.residence_id);
  a.status = 'Handed to Transport';
  a.handed_at = nowIso(ctx);
  // The hand-off log: what the driver should find at this door. Still the source of truth for the
  // pickup count match — `transportService.pickupStops` derives everything else from it, so there
  // is no stored `area.pending_pickups` to keep in step any more.
  a.handed_bag_ids = activeBags(state, a).map((b) => b.id);
  if (announce) notify(state, { role: 'transport_manager', title: `${n} bag(s) ready at ${residence?.building || 'a residence'}`, body: `${residence?.building || 'Residence'}, ${residence?.district || area?.name || ''} — ready for the truck.`, link: '#/' }, ctx);
  alertAddressNeedsTruck(state, a.residence_id, ctx); // an extra bag at the door can be one too many for the truck
  audit(state, ctx, { action: 'assignment.handed_to_transport', entity: 'CollectionAssignment', entityId: a.id, after: { bags: n, residence_id: a.residence_id } });
  return { assignment: a, bags: n };
}
