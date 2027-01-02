/**
 * travelerService — everything the Traveler (Customer) app does, plus the Nusuk/airline upserts
 * Backend uses. Traveler actions run as a pseudo-user `{ role:'traveler', traveler_id }` so RBAC
 * (scope: own) applies exactly like it does for staff.
 */
import { assertCan } from '../rbac.js';
import { getConfig } from '../config.js';
import { BAG_STATUSES, LEFT_BEHIND_STATUSES, ROLE, SIDE_STATUSES, TRAVELER_STAGES } from '../constants.js';
import { collectionOpen } from '../time/window.js';
import { integrations } from '../integrations/index.js';
import { makeBag } from '../models.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { shownStatus, takenFrom } from './securityCheckService.js';
import { joinAssignment } from '../visitOwner.js';
import { ServiceError } from './errors.js';
import { canonicalFlightCode, findDeparture, flightLabel, sameDeparture } from '../flight.js';

const pad = (n, w) => String(n).padStart(w, '0');
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase();

/** @param {any} t traveler row @returns {any} RBAC pseudo-user */
export function travelerUser(t) {
  return { id: t.id, employee_id: t.id, name: t.name, role: ROLE.TRAVELER, traveler_id: t.id, flight_id: t.flight_id, status: 'Active' };
}

export function areaForDistrict(state, district) {
  const d = norm(district);
  return state.collectionAreas.find((a) => norm(a.district) === d || norm(a.name) === d) || null;
}

/** What a source says about the flight. A later file without the date does not erase one it gave before. */
const flightOfRecord = (rec, before) => {
  const date = rec.flight_date || (before && before.flight_code === rec.flight_code ? before.flight_date : null);
  return { flight_code: rec.flight_code, ...(date ? { flight_date: date } : {}) };
};

/* ───────────────────────── Nusuk / airline upserts (used by login-sync and Backend) ───────────────────────── */

/**
 * Save the address a source gives for a traveler. Nusuk's wins over the Hajj Mission's, whichever file came first, except
 * once a visit is open on the mission's address: the collector and the truck are already sent there.
 * @param {'Nusuk'|'Hajj Mission'} source
 */
function saveResidence(state, t, r, source) {
  const area = areaForDistrict(state, r.district);
  let res = state.residences.find((x) => x.id === t.residence_id) || state.residences.find((x) => (x.traveler_ids || []).includes(t.id));
  if (!res) {
    res = { id: `RES-${pad(nextCounter(state, 'residence'), 5)}`, traveler_ids: [t.id], building: r.building, flat_no: r.flat_no, street: r.street, district: r.district,
      collection_area_id: area?.id ?? null, lat: r.lat, lng: r.lng, contact_phone: r.contact_phone, landmark: r.landmark, source, corrected: {}, change_log: [] };
    state.residences.push(res);
  } else {
    const fromMission = res.source === 'Hajj Mission';
    if (source === 'Hajj Mission' && !fromMission) return;
    if (fromMission && activeAssignment(state, t.id)) return;
    for (const k of ['building', 'street', 'district', 'lat', 'lng']) res[k] = r[k];
    for (const k of ['flat_no', 'landmark', 'contact_phone']) if (!res.corrected?.[k]) res[k] = r[k];
    if (!res.collection_area_id || fromMission || res.source === 'Nusuk') res.collection_area_id = res.manual_area ? res.collection_area_id : (area?.id ?? null);
    if (fromMission) res.source = source;
  }
  t.residence_id = res.id;
  t.collection_area_id = res.collection_area_id;
}

/**
 * Create or update a Traveler + Residence from a Nusuk record. Fields the traveler corrected
 * (flat no., landmark, contact phone) are NEVER overwritten by a later sync.
 * @returns {{ traveler: any, created: boolean }}
 */
export function upsertFromNusuk(state, rec, ctx = {}) {
  const id = `TRV-${rec.nusuk_id}`;
  let t = state.travelers.find((x) => x.id === id) || state.travelers.find((x) => !x.legacy && x.nusuk_id === rec.nusuk_id);
  // The airline's file usually arrives first, and Nusuk is optional. Nusuk then names the SAME person: match the
  // record it already has by passport — as `upsertFromAirline` does the other way round — instead of creating a duplicate;
  // when the passports disagree, by the same name on the same flight, if that is one person only (a MISMATCH to review).
  // Whatever Nusuk says is then compared with what was verified without it (stage "recheck").
  if (!t) {
    const waiting = state.travelers.filter((x) => !x.legacy && !x.nusuk && x.airline);
    t = waiting.find((x) => [x.passport, x.airline.passport, x.mission?.passport].some((p) => p && norm(p) === norm(rec.passport)));
    if (!t) {
      const sameName = waiting.filter((x) => norm(x.airline.name) === norm(rec.name) && sameDeparture(x.airline, rec));
      if (sameName.length === 1) t = sameName[0];
    }
  }
  const created = !t;
  if (t && !t.nusuk_id) t.nusuk_id = rec.nusuk_id;
  const { flight } = findDeparture(state, rec, nowIso(ctx));
  const area = areaForDistrict(state, rec.residence?.district);
  if (!t) {
    t = {
      id, nusuk_id: rec.nusuk_id, booking_ref: null, name: rec.name, passport: rec.passport, airline_code: flight?.airline_code ?? null,
      flight_id: flight?.id ?? null, source: 'Nusuk', data_verified: false, data_rejected: false, boarding_pass_no: rec.boarding_pass_no ?? null,
      boarding_pass_verified: false, boarding_pass_flag: null, residence_id: null, collection_area_id: area?.id ?? null, nusuk_synced_at: null,
      nusuk: null, airline: null, mission: null, mismatch_resolved: null,
    };
    state.travelers.push(t);
  }
  t.nusuk = { name: rec.name, passport: rec.passport, ...flightOfRecord(rec, t.nusuk) };
  if (created || !t.data_verified) { t.name = t.name || rec.name; }
  if (rec.boarding_pass_no && !t.boarding_pass_verified) t.boarding_pass_no = rec.boarding_pass_no;
  t.nusuk_synced_at = nowIso(ctx);

  if (rec.residence) saveResidence(state, t, rec.residence, 'Nusuk');
  return { traveler: t, created };
}

/** "SV" of "SV 1821". @param {string|null|undefined} flightCode */
const airlineOfCode = (flightCode) => canonicalFlightCode(flightCode)?.slice(0, 2) || null;
/** The airline a traveler is with now: their flight's, else the one their airline or Nusuk record names. `null` = not known yet. */
export function airlineHolding(state, t) {
  return state.flights.find((f) => f.id === t.flight_id)?.airline_code || airlineOfCode(t.airline?.flight_code) || airlineOfCode(t.nusuk?.flight_code);
}
/** `TRV-<booking ref>`, or with the airline (and a number) added when another traveler already has that id. */
function freeTravelerId(state, ref, code) {
  const taken = (id) => state.travelers.some((x) => x.id === id);
  let id = `TRV-${ref}`;
  if (taken(id) && code) id = `TRV-${ref}-${code}`;
  for (let n = 2; taken(id); n++) id = `TRV-${ref}-${code || 'X'}-${n}`;
  return id;
}

/** "Male", "m" → "M"; empty → ''; anything that is not M, F or X (as on a passport) → null. */
export function readGender(value) {
  const v = String(value ?? '').trim().toUpperCase();
  return v === '' ? '' : { M: 'M', MALE: 'M', F: 'F', FEMALE: 'F', X: 'X' }[v] ?? null;
}

/** Attach an airline reservation to a traveler (matched by passport), or create an Airline-only traveler. */
export function upsertFromAirline(state, rec, ctx = {}) {
  const { flight } = findDeparture(state, rec, nowIso(ctx));
  const live = state.travelers.filter((x) => !x.legacy);
  const code = airlineOfCode(rec.flight_code);
  /** Two airlines can use the same booking reference, so it names a traveler only within one airline. */
  const sameAirline = (x) => { const theirs = airlineHolding(state, x); return !theirs || !code || theirs === code; };
  // Match by passport first; if the passports disagree, fall back to same name + same flight (that is a MISMATCH to review, not a new traveler).
  // Pre-v7 (legacy) imported travelers are never matched to airline data.
  let t = live.find((x) => norm(x.passport) === norm(rec.passport) || norm(x.nusuk?.passport) === norm(rec.passport))
    || live.find((x) => rec.booking_ref && x.booking_ref === rec.booking_ref && sameAirline(x))
    || live.find((x) => x.nusuk && !x.airline && norm(x.nusuk.name) === norm(rec.name) && sameDeparture(x.nusuk, rec));
  const created = !t;
  if (!t) {
    t = {
      id: freeTravelerId(state, rec.booking_ref, code), nusuk_id: null, booking_ref: rec.booking_ref, name: rec.name, passport: rec.passport, airline_code: flight?.airline_code ?? null,
      flight_id: flight?.id ?? null, source: 'Airline', data_verified: false, data_rejected: false, boarding_pass_no: null, boarding_pass_verified: false,
      boarding_pass_flag: null, residence_id: null, collection_area_id: null, nusuk_synced_at: null, nusuk: null, airline: null, mission: null, mismatch_resolved: null,
    };
    state.travelers.push(t);
  }
  t.booking_ref = rec.booking_ref;
  t.airline = { name: rec.name, passport: rec.passport, ...flightOfRecord(rec, t.airline), booking_ref: rec.booking_ref, boarding_pass_no: rec.boarding_pass_no };
  if (rec.gender) t.gender = rec.gender; // optional: an empty cell never removes it
  if (!t.boarding_pass_no) t.boarding_pass_no = rec.boarding_pass_no;
  if (!t.flight_id && flight) { t.flight_id = flight.id; t.airline_code = flight.airline_code; }
  return { traveler: t, created };
}

/**
 * Attach a Hajj Mission record to the traveler it names. Matched by passport (the one on file, Nusuk's or the airline's);
 * failing that, by the same name when exactly one traveler has no mission record yet — a passport that disagrees is a
 * MISMATCH for Backend to review, not a new traveler. A mission record that names nobody here is NOT turned into a
 * traveler: it has no flight. Its address is used when Nusuk has given none.
 * @returns {{ traveler: any|null, created: boolean }} `created` = this traveler had no mission record before
 */
export function upsertFromMission(state, rec) {
  const live = state.travelers.filter((x) => !x.legacy);
  const pass = norm(rec.passport);
  let t = live.find((x) => norm(x.passport) === pass || norm(x.nusuk?.passport) === pass || norm(x.airline?.passport) === pass);
  if (!t) {
    const sameName = live.filter((x) => !x.mission && norm(x.nusuk?.name || x.name) === norm(rec.name));
    if (sameName.length === 1) t = sameName[0];
  }
  if (!t) return { traveler: null, created: false };
  const created = !t.mission;
  t.mission = { name: rec.name, passport: rec.passport, group_no: rec.group_no ?? null };
  if (rec.residence) saveResidence(state, t, rec.residence, 'Hajj Mission');
  return { traveler: t, created };
}

/* ───────────────────────── login + sync ───────────────────────── */

/** Look a traveler up by Nusuk ID OR airline booking reference, plus passport. */
export function findTravelerForLogin(state, idOrRef, passport) {
  const key = norm(idOrRef);
  const pass = norm(passport);
  const t = state.travelers.find((x) => (norm(x.nusuk_id) === key || norm(x.booking_ref) === key)
    && (norm(x.passport) === pass || norm(x.nusuk?.passport) === pass || norm(x.airline?.passport) === pass));
  if (!t) throw new ServiceError('NOT_FOUND', 'Booking not found in Nusuk or airline data');
  return t;
}

/** Simulated OTP (code from config; 123456 in the demo). */
export function verifyOtp(code) {
  if (String(code).trim() !== getConfig().demoOtp) throw new ServiceError('BAD_OTP', 'That code is not correct. Please try again.');
  return true;
}

/** "Sync again" — pull the traveler's record from Nusuk. */
export function syncFromNusuk(state, travelerId, ctx = {}) {
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  assertCan(travelerUser(t), 'nusuk:sync');
  if (!t.nusuk_id) throw new ServiceError('NO_NUSUK', 'This booking has no Nusuk ID — it came from the airline.');
  const rec = integrations().nusuk.fetchTraveler({ nusukId: t.nusuk_id, passport: t.passport }, state);
  if (!rec) throw new ServiceError('NOT_FOUND', 'Booking not found in Nusuk');
  upsertFromNusuk(state, rec, ctx);
  audit(state, { user: travelerUser(t), now: ctx.now }, { action: 'traveler.nusuk_sync', entity: 'Traveler', entityId: t.id });
  return t;
}

/** Travelers may correct ONLY flat no., landmark and contact phone. Every change is logged. */
export function updateContact(state, travelerId, changes, ctx = {}) {
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const user = travelerUser(t);
  assertCan(user, 'traveler:edit_contact', t);
  const allowed = ['flat_no', 'landmark', 'contact_phone'];
  const extra = Object.keys(changes).filter((k) => !allowed.includes(k));
  if (extra.length) throw new ServiceError('FIELD_NOT_ALLOWED', `You can only change: flat number, landmark and contact phone (not ${extra.join(', ')}).`);
  const res = state.residences.find((r) => r.id === t.residence_id);
  if (!res) throw new ServiceError('NO_RESIDENCE', 'No residence on file.');
  if (changes.contact_phone != null && !/^\+?\d{8,15}$/.test(String(changes.contact_phone).replace(/[\s-]/g, ''))) {
    throw new ServiceError('INVALID_PHONE', 'Enter a valid phone number (8–15 digits).');
  }
  if (changes.flat_no != null && !String(changes.flat_no).trim()) throw new ServiceError('INVALID', 'Flat number cannot be empty.');
  res.corrected = res.corrected || {};
  res.change_log = res.change_log || [];
  let n = 0;
  for (const k of allowed) {
    if (changes[k] == null) continue;
    const next = String(changes[k]).trim();
    if (next === String(res[k] ?? '')) continue;
    res.change_log.push({ at: nowIso(ctx), field: k, from: res[k] ?? null, to: next, by: user.id });
    audit(state, { user, now: ctx.now }, { action: 'traveler.contact_change', entity: 'Residence', entityId: res.id, before: { [k]: res[k] ?? null }, after: { [k]: next } });
    res[k] = next;
    res.corrected[k] = true;
    n++;
  }
  return { residence: res, changed: n };
}

/* ───────────────────────── booking ───────────────────────── */

/** Is there still time to visit this flight's residences? (No booked time — see `collectionOpen`.) */
export function collectionOpenFor(flight, ctx = {}) {
  return !!flight?.cut_off_at && flight.status !== 'Cancelled' && collectionOpen(flight.cut_off_at, nowIso(ctx));
}

/** @returns {{ airline: any, bags_allowed: number, extra_bags_max: number, max_bag_weight_kg: number }} the traveler's airline rules */
export function airlinePolicyFor(state, traveler) {
  const flight = state.flights.find((f) => f.id === traveler.flight_id);
  const code = flight?.airline_code || traveler.airline_code;
  const airline = state.airlines.find((a) => a.code === code);
  if (!airline) throw new ServiceError('NO_AIRLINE', 'No airline policy found for this booking.');
  return { airline, bags_allowed: airline.bags_allowed, extra_bags_max: airline.extra_bags_max, max_bag_weight_kg: airline.max_bag_weight_kg };
}

const ACTIVE_ASSIGNMENT = ['Assigned', 'En Route', 'Arrived', 'Collected', 'Handed to Transport', 'Traveler Absent', 'Rescheduled'];

export function activeAssignment(state, travelerId) {
  return state.collectionAssignments.find((a) => a.traveler_id === travelerId && ACTIVE_ASSIGNMENT.includes(a.status)) || null;
}

/**
 * Why this traveler's residence visit cannot be opened right now, or null when it can. Verifying never fails on
 * these: the traveler stays verified and the Backend row states the reason until it is cleared.
 * @returns {{ code: string, message: string }|null}
 */
export function collectionBlock(state, t, ctx = {}) {
  const flight = state.flights.find((f) => f.id === t.flight_id);
  if (!flight) return { code: 'NO_FLIGHT', message: 'No flight on this traveler.' };
  if (flight.status === 'Cancelled') return { code: 'FLIGHT_CANCELLED', message: `${flightLabel(flight)} was cancelled.` };
  if (activeAssignment(state, t.id)) return { code: 'ALREADY_OPEN', message: 'This traveler already has a collection.' };
  if (!collectionOpenFor(flight, ctx)) return { code: 'COLLECTION_CLOSED', message: `Residence collection for ${flightLabel(flight)} has closed.` };
  const res = state.residences.find((r) => r.id === t.residence_id);
  if (!res) return { code: 'NO_RESIDENCE', message: 'No address yet. It comes with the Hajj Mission or Nusuk file.' };
  if (!state.collectionAreas.some((a) => a.id === res.collection_area_id)) return { code: 'UNMAPPED', message: 'The address is not linked to a collection area.' };
  if (!state.airlines.some((a) => a.code === flight.airline_code)) return { code: 'NO_AIRLINE', message: `${flight.airline_code || 'This airline'} has no airline policy.` };
  return null;
}

/**
 * Open a traveler's residence collection: the visit on the Check-in list plus their bags (status Declared).
 * Travelers do not book; `backendService.matchAndVerify` calls this. Nobody declares a count, so it assumes the
 * airline's allowance (`count_assumed`) and Check-in corrects it at the door.
 * @param {{ bags?: number }} input `bags` only when the real number is known
 * @param {any} ctx `user` (Backend), or `system: true` for the seed
 */
export function openCollection(state, travelerId, input = {}, ctx = {}) {
  if (!ctx.system) assertCan(ctx.user, 'assignment:create');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const blocked = collectionBlock(state, t, ctx);
  if (blocked) throw new ServiceError(blocked.code, blocked.message);
  const flight = state.flights.find((f) => f.id === t.flight_id);
  const res = state.residences.find((r) => r.id === t.residence_id);

  const policy = airlinePolicyFor(state, t);
  const assumed = input.bags == null;
  const n = assumed ? policy.bags_allowed : Number(input.bags);
  const max = policy.bags_allowed + policy.extra_bags_max;
  if (!Number.isInteger(n) || n < 1) throw new ServiceError('INVALID_BAGS', 'Enter the number of bags (at least 1).');
  if (n > max) throw new ServiceError('OVER_LIMIT', `${policy.airline.code} allows at most ${max} bags (${policy.bags_allowed} + ${policy.extra_bags_max} extra).`);

  const area = state.collectionAreas.find((a) => a.id === res.collection_area_id);
  const staff = state.users.filter((u) => u.role === ROLE.CHECKIN && (u.all_areas || u.area_id === area.id) && u.status !== 'Disabled')
    .sort((a, b) => state.collectionAssignments.filter((x) => x.check_in_staff_id === a.id).length - state.collectionAssignments.filter((x) => x.check_in_staff_id === b.id).length)[0];

  const extraCount = Math.max(0, n - policy.bags_allowed);
  const bags = [];
  for (let i = 0; i < n; i++) {
    const bag = makeBag({
      id: `BAG-${pad(nextCounter(state, 'bag'), 6)}`, traveler_id: t.id, flight_id: flight.id, collection_area_id: area.id,
      warehouse_id: area.warehouse_id ?? null, airport_id: 'JED', extra: i >= policy.bags_allowed, created_at: nowIso(ctx),
    });
    bag.status_history = [{ from: null, to: 'Declared', at: nowIso(ctx), by: ctx.user?.id ?? 'system', role: ctx.user?.role ?? 'system', note: 'Residence collection opened' }];
    state.bags.push(bag);
    bags.push(bag);
  }
  /** @type {any} */ const assignment = {
    id: `ASG-${pad(nextCounter(state, 'assignment'), 6)}`, traveler_id: t.id, residence_id: res.id, flight_id: flight.id,
    collection_area_id: area.id, check_in_staff_id: staff?.id ?? null, route_order: null, status: 'Assigned', bags_declared: n, count_assumed: assumed,
    extra_bags: extraCount, extra_approval: extraCount ? 'Pending' : null, eta: null, arrived_at: null, collected_at: null, gps: null, created_at: nowIso(ctx),
    ...joinAssignment(state, flight.id, res), // Ops already gave this building to someone
  };
  state.collectionAssignments.push(assignment);

  integrations().sms.send(state, { traveler_id: t.id, phone: res.contact_phone, text: `Check In: we will collect your bags from ${res.building}, flat ${res.flat_no} before flight ${flightLabel(flight)}. ${policy.airline.code} allows ${policy.bags_allowed} bag(s), up to ${policy.max_bag_weight_kg} kg each. We will message you when our collector is on the way.` }, ctx);
  audit(state, ctx, { action: 'assignment.open', entity: 'CollectionAssignment', entityId: assignment.id, after: { bags: n, assumed } });
  return { assignment, bags, extraCount };
}

/** "Visit me again": after "Traveler Absent", put the collection back on the collector's list. */
export function requestRevisit(state, assignmentId, ctx = {}) {
  const a = state.collectionAssignments.find((x) => x.id === assignmentId);
  if (!a) throw new ServiceError('NOT_FOUND', 'Collection not found.');
  const t = state.travelers.find((x) => x.id === a.traveler_id);
  const user = travelerUser(t);
  assertCan(user, 'assignment:reschedule', a);
  if (a.status !== 'Traveler Absent') throw new ServiceError('INVALID_STATE', `A collection that is "${a.status}" is already on the collector's list.`);
  const flight = state.flights.find((f) => f.id === a.flight_id);
  if (!collectionOpenFor(flight, ctx)) throw new ServiceError('COLLECTION_CLOSED', 'Residence collection for your flight has closed. Please contact support.');
  const before = { status: a.status };
  Object.assign(a, { status: 'Assigned', eta: null, route_order: null });
  audit(state, { user, now: ctx.now }, { action: 'assignment.reschedule', entity: 'CollectionAssignment', entityId: a.id, before, after: { status: a.status } });
  return a;
}

/* ───────────────────────── tracking / receipt ───────────────────────── */

/**
 * The 13-status timeline for the traveler's bags (a step is done when ALL bags reached it),
 * plus `stages`: the same progress folded into the 3 stages the Traveler screen shows.
 */
export function trackingFor(state, travelerId, ctx = {}) {
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  assertCan(travelerUser(t), 'bag:read', { traveler_id: t.id });
  const flight = state.flights.find((f) => f.id === t.flight_id) || null;
  const rebookedTo = flight?.rebooked_to_flight_id ? state.flights.find((f) => f.id === flight.rebooked_to_flight_id) : null;
  const assignment = activeAssignment(state, t.id) || [...state.collectionAssignments].reverse().find((a) => a.traveler_id === t.id) || null;
  const residence = state.residences.find((r) => r.id === t.residence_id) || null;
  const bags = state.bags.filter((b) => b.traveler_id === t.id && !b.withdrawn); // left with the traveler = not ours to track
  const shown = Object.fromEntries(bags.map((b) => [b.id, shownStatus(state, b)]));
  // A bag that stays behind must not stop the progress of the bags that travel.
  const isSide = (b) => Object.values(SIDE_STATUSES).includes(shown[b.id]);
  const going = bags.filter((b) => !LEFT_BEHIND_STATUSES.includes(shown[b.id]));
  const journey = going.length ? going : bags;
  const idx = journey.map((b) => BAG_STATUSES.indexOf(shown[b.id]));
  const sideBag = journey.find(isSide);
  const side = sideBag ? shown[sideBag.id] : null;
  const minIdx = bags.length && !side ? Math.min(...idx) : -1;
  const timeline = BAG_STATUSES.map((s, i) => ({ status: s, done: minIdx >= i, current: minIdx + 1 === i }));
  // The Traveler sees 3 stages, not 13 steps: a stage is done when all its steps are, current when it holds the next step.
  const stages = TRAVELER_STAGES.map((g) => {
    const steps = timeline.slice(BAG_STATUSES.indexOf(g.from), BAG_STATUSES.indexOf(g.to) + 1);
    return { key: g.key, label: g.label, done: steps.every((s) => s.done), current: steps.some((s) => s.current) };
  });
  const banners = [];
  if (flight?.status === 'Cancelled') banners.push({ kind: 'cancelled', text: 'Flight cancelled — bags held safely in our warehouse' });
  if (rebookedTo) banners.push({ kind: 'rebooked', text: `Your flight was rebooked to ${flightLabel(rebookedTo)}.` });
  const canRevisit = assignment?.status === 'Traveler Absent' && collectionOpenFor(flight, ctx);
  if (assignment?.status === 'Traveler Absent') banners.push({ kind: 'absent', text: canRevisit ? 'We missed you — ask us to visit again' : 'We missed you — please contact support' });
  const checkedIn = bags.length > 0 && bags.every((b) => BAG_STATUSES.indexOf(b.status) >= BAG_STATUSES.indexOf('Checked-in') || isSide(b) || b.status === SIDE_STATUSES.REFUSED);
  return {
    traveler: t, flight, rebookedTo, assignment, canRevisit, residence, bags, timeline, stages, side, banners, airline: state.airlines.find((a) => a.code === flight?.airline_code) || null,
    /** bag id → the status the traveler is shown */
    shown,
    /** bag id → items taken out at screening */
    taken: Object.fromEntries(bags.map((b) => [b.id, takenFrom(state, b)])),
    collector: assignment && assignment.status === 'En Route'
      ? { name: state.users.find((u) => u.id === assignment.check_in_staff_id)?.name || 'Collector', eta: assignment.eta } : null,
    receipt: checkedIn && bags.length ? { no: `RCPT-${assignment?.id || t.id}`, at: assignment?.collected_at ?? null, bags: bags.map((b) => ({ airline_tag_no: b.airline_tag_no, weight_kg: b.weight_kg })) } : null,
    now: nowIso(ctx),
  };
}

export function notificationsFor(state, travelerId) {
  return state.notifications.filter((n) => n.traveler_id === travelerId).sort((a, b) => b.at.localeCompare(a.at));
}

/** "Contact support" — notifies Backend + Ops. */
export function requestSupport(state, travelerId, message, ctx = {}) {
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  if (!String(message || '').trim()) throw new ServiceError('INVALID', 'Please write a short message.');
  notify(state, { role_list: [ROLE.BACKEND, ROLE.OPS_MANAGER], title: `Traveler support: ${t.name}`, body: String(message).trim().slice(0, 500), severity: 'warning' }, ctx);
  audit(state, { user: travelerUser(t), now: ctx.now }, { action: 'support.request', entity: 'Traveler', entityId: t.id });
}

