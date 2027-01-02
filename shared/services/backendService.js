/**
 * backendService — Backend Team operations: Nusuk / airline data collection, match & verify,
 * mismatch fix/reject, unmapped addresses, boarding-pass verification, manifest monitoring,
 * dashboard tiles. Tag operations live in tagService.
 */
import { assertCan } from '../rbac.js';
import { BAG_STATUSES, ROLE } from '../constants.js';
import { integrations } from '../integrations/index.js';
import { advanceBag, bagsAwaitingVerify } from './bagService.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';
import { findFlight, tagVerifiedTraveler } from './tagService.js';
import { alertAddressNeedsTruck, notifyPickupVerified } from './transportService.js';
import { upsertFromNusuk, upsertFromAirline, upsertFromMission, areaForDistrict, collectionBlock, openCollection, readGender } from './travelerService.js';
import { parseCsv } from '../tags/csv.js';
import { createFlightsNamedByImport, moveToDeparture, readFlightCells } from './flightService.js';
import { findDeparture, flightLabel, sameDeparture, sourceFlightLabel } from '../flight.js';

const pad = (n, w) => String(n).padStart(w, '0');
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Pre-v7 imported travelers/bags are read-only history and never appear in Backend work queues. */
const liveTravelers = (state) => state.travelers.filter((t) => !t.legacy);

/**
 * "Sync Nusuk" — pull every Nusuk record. When Nusuk is not answering this throws
 * NUSUK_UNAVAILABLE. Nothing waits for it: Nusuk is optional, the airline file and the Hajj Mission list verify.
 * @returns {{checked:number, created:number, updated:number}}
 */
export function syncNusuk(state, ctx) {
  assertCan(ctx.user, 'nusuk:sync');
  let records;
  try {
    records = integrations().nusuk.fetchAll(state);
  } catch (err) {
    if (err?.code !== 'NUSUK_UNAVAILABLE') throw err;
    throw new ServiceError('NUSUK_UNAVAILABLE', `${err.message} Nusuk is optional: the airline file and the Hajj Mission file are enough to verify.`);
  }
  let created = 0;
  for (const rec of records) if (upsertFromNusuk(state, rec, ctx).created) created++;
  audit(state, ctx, { action: 'data.nusuk_sync', entity: 'Traveler', entityId: '*', after: { checked: records.length, created } });
  return { checked: records.length, created, updated: records.length - created };
}

/** The pilgrim a file's row is about, if Check In already has them. */
export const pilgrimWith = (state, row) => liveTravelers(state).find((t) => (row.nusuk_id && t.nusuk_id === row.nusuk_id)
  || [t.passport, t.nusuk?.passport, t.airline?.passport].some((p) => p && norm(p) === norm(row.passport))) || null;

export const PASSENGER_COLUMNS = Object.freeze(['booking_ref', 'passport', 'name', 'flight', 'flight_date', 'boarding_pass_no', 'gender']);
export const BAD_GENDER = '"gender" must be M, F or X, or empty.';

/**
 * "Import airline file" (CSV: PASSENGER_COLUMNS; flight_date, boarding_pass_no and gender are optional). With no file, the
 * simulated airline feed is used.
 */
export function importAirlineFile(state, csv, ctx) {
  assertCan(ctx.user, 'airline_file:import');
  let records;
  if (csv != null && String(csv).trim()) {
    const { header, rows } = parseCsv(csv);
    const required = ['booking_ref', 'passport', 'name', 'flight'];
    const missing = required.filter((c) => !header.includes(c));
    if (missing.length) throw new ServiceError('BAD_HEADER', `The airline file must have the columns: ${required.join(', ')} (missing ${missing.join(', ')}). flight_date, boarding_pass_no and gender are optional.`);
    for (const { line, cells } of rows) {
      const empty = required.find((c) => !cells[c]);
      if (empty) throw new ServiceError('BAD_ROW', `Airline file, line ${line}: "${empty}" is empty.`);
      if (readGender(cells.gender) === null) throw new ServiceError('BAD_ROW', `Airline file, line ${line}: ${BAD_GENDER}`);
    }
    const refs = readFlightCells(state, rows.map(({ line, cells }) => ({ line, flight: cells.flight, flight_date: cells.flight_date, pilgrim: pilgrimWith(state, cells) })), 'Airline', ctx);
    records = rows.map(({ cells }, i) => ({ booking_ref: cells.booking_ref, passport: cells.passport, name: cells.name, ...refs[i], boarding_pass_no: cells.boarding_pass_no || null, gender: readGender(cells.gender) }));
  } else records = integrations().airlineFeed.fetchReservations();
  const fromFile = csv != null && !!String(csv).trim();
  const flights = fromFile ? createFlightsNamedByImport(state, records.map((r) => ({ ...r, pilgrim: pilgrimWith(state, r) })), ctx) : { created: [], unscheduled: [], unknownAirlines: [] };
  let created = 0;
  for (const rec of records) if (upsertFromAirline(state, rec, ctx).created) created++;
  const linked = fromFile ? createFlightsNamedByImport(state, [], ctx) : { moved: [], stuck: [] }; // link the pilgrims just added
  audit(state, ctx, { action: 'data.airline_import', entity: 'Traveler', entityId: '*', after: { rows: records.length, created } });
  return { rows: records.length, created, updated: records.length - created, flights_created: flights.created, unscheduled: [...(flights.unscheduled || [])], unknown_airlines: flights.unknownAirlines, moved: linked.moved, stuck: linked.stuck };
}

/**
 * "Sync Hajj Mission" — pull the mission roster and attach each record to the traveler it names.
 * @returns {{checked:number, created:number, updated:number, unmatched:number}} `unmatched` = records naming nobody in Check In
 */
export function syncHajjMission(state, ctx) {
  assertCan(ctx.user, 'hajj_mission:sync');
  const records = integrations().hajjMission.fetchAll();
  let created = 0;
  let unmatched = 0;
  for (const rec of records) {
    const r = upsertFromMission(state, rec);
    if (!r.traveler) unmatched++; else if (r.created) created++;
  }
  audit(state, ctx, { action: 'data.hajj_mission_sync', entity: 'Traveler', entityId: '*', after: { checked: records.length, created, unmatched } });
  return { checked: records.length, created, updated: records.length - created - unmatched, unmatched };
}

/* ───────────────────────── uploaded files (used when there are no sample records) ───────────────────────── */

export const MISSION_COLUMNS = Object.freeze(['passport', 'name', 'group_no', 'building', 'flat_no', 'street', 'district', 'phone', 'landmark']);

/** An uploaded CSV: the named columns must be there and filled on every row. Nothing is saved otherwise. */
function uploadRows(csv, required, what) {
  const { header, rows } = parseCsv(csv ?? '');
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length) throw new ServiceError('BAD_HEADER', `The ${what} file must have the columns: ${required.join(', ')} (missing ${missing.join(', ')}).`);
  if (!rows.length) throw new ServiceError('EMPTY_FILE', `The ${what} file has a header line but no rows.`);
  for (const { line, cells } of rows) {
    const empty = required.find((c) => !cells[c]);
    if (empty) throw new ServiceError('BAD_ROW', `${what} file, line ${line}: "${empty}" is empty.`);
  }
  return rows;
}

/** The address columns of a Nusuk or Hajj Mission row, or null when it has none. The district gives the map point. */
function addressCells(state, c) {
  if (!c.building && !c.district) return null;
  const area = areaForDistrict(state, c.district);
  return {
    building: c.building || '', flat_no: c.flat_no || '', street: c.street || '', district: c.district || '',
    lat: area?.lat ?? null, lng: area?.lng ?? null, contact_phone: c.phone || '', landmark: c.landmark || '',
  };
}

/**
 * "Import Nusuk file" (CSV: nusuk_id, name, passport, flight; optional flight_date, building, flat_no, street,
 * district, phone, landmark, boarding_pass_no). The district links the address to a collection area.
 * @returns {{rows:number, created:number, updated:number, no_flight:number, flights_created:string[], unscheduled:string[], unknown_airlines:string[], moved:string[], stuck:string[]}} `no_flight` = rows naming a flight that does not exist yet
 */
export function importNusukFile(state, csv, ctx) {
  assertCan(ctx.user, 'nusuk:sync');
  const rows = uploadRows(csv, ['nusuk_id', 'name', 'passport', 'flight'], 'Nusuk');
  const bad = rows.find((r) => !/^\d{10}$/.test(r.cells.nusuk_id));
  if (bad) throw new ServiceError('BAD_ROW', `Nusuk file, line ${bad.line}: a Nusuk ID is exactly 10 digits ("${bad.cells.nusuk_id}").`);
  const refs = readFlightCells(state, rows.map(({ line, cells }) => ({ line, flight: cells.flight, flight_date: cells.flight_date, pilgrim: pilgrimWith(state, cells) })), 'Nusuk', ctx);
  const flights = createFlightsNamedByImport(state, rows.map(({ cells }, i) => ({ ...refs[i], pilgrim: pilgrimWith(state, cells) })), ctx);
  let created = 0;
  const named = [];
  for (const [i, { cells: c }] of rows.entries()) {
    const r = upsertFromNusuk(state, { nusuk_id: c.nusuk_id, name: c.name, passport: c.passport.toUpperCase(), ...refs[i], boarding_pass_no: c.boarding_pass_no || null, residence: addressCells(state, c) }, ctx);
    if (r.created) created++;
    named.push(r.traveler);
  }
  const linked = createFlightsNamedByImport(state, [], ctx); // link pilgrims whose flight existed before this upload
  audit(state, ctx, { action: 'data.nusuk_import', entity: 'Traveler', entityId: '*', after: { rows: rows.length, created } });
  return { rows: rows.length, created, updated: rows.length - created, no_flight: named.filter((t) => !t.flight_id).length, flights_created: flights.created, unscheduled: [...(flights.unscheduled || [])], unknown_airlines: flights.unknownAirlines, moved: linked.moved, stuck: linked.stuck };
}

/**
 * "Import Hajj Mission file" (CSV: MISSION_COLUMNS; only passport and name are required). The address columns matter for
 * a traveler Nusuk does not give us: without an address nobody can be sent to collect the bags.
 * @returns {{rows:number, created:number, updated:number, unmatched:number}} `unmatched` = rows naming nobody in Check In
 */
export function importHajjMissionFile(state, csv, ctx) {
  assertCan(ctx.user, 'hajj_mission:sync');
  const rows = uploadRows(csv, ['passport', 'name'], 'Hajj Mission');
  let created = 0;
  let unmatched = 0;
  for (const { cells: c } of rows) {
    const r = upsertFromMission(state, { passport: c.passport.toUpperCase(), name: c.name, group_no: c.group_no || null, residence: addressCells(state, c) });
    if (!r.traveler) unmatched++; else if (r.created) created++;
  }
  audit(state, ctx, { action: 'data.hajj_mission_import', entity: 'Traveler', entityId: '*', after: { rows: rows.length, created, unmatched } });
  return { rows: rows.length, created, updated: rows.length - created - unmatched, unmatched };
}

/**
 * A traveler is verified only when the airline file AND the Hajj Mission list both hold a record and agree on name and
 * passport. Nusuk is optional: a traveler who is not in it is matched on those two. When Nusuk does hold them it must
 * agree too, on name, passport and flight (the mission carries no flight).
 * @returns {{ status:'matched'|'mismatch'|'missing', fields: string[], missing_from: string|null, missing: string[] }}
 *   `missing` lists every absent required source ('airline' | 'Hajj Mission'); `missing_from` is the same, joined for display.
 */
export function matchStatus(t) {
  const missing = [];
  if (!t.airline) missing.push('airline');
  if (!t.mission) missing.push('Hajj Mission');
  if (missing.length) return { status: 'missing', fields: [], missing_from: missing.join(' and '), missing };
  const sources = [t.nusuk, t.airline, t.mission].filter(Boolean);
  const fields = [];
  if (new Set(sources.map((s) => norm(s.name))).size > 1) fields.push('name');
  if (new Set(sources.map((s) => norm(s.passport))).size > 1) fields.push('passport');
  if (t.nusuk && !sameDeparture(t.nusuk, t.airline)) fields.push('flight');
  // A fix made before Nusuk held them settled the airline against the mission. If Nusuk then says a third thing, ask again.
  const newFromNusuk = (f) => !!t.mismatch_resolved?.without_nusuk && !!t.nusuk && norm(t.nusuk[f]) !== norm(t[f]);
  const unresolved = fields.filter((f) => !(t.mismatch_resolved?.fields || []).includes(f) || newFromNusuk(f));
  return { status: unresolved.length ? 'mismatch' : 'matched', fields: unresolved, missing_from: null, missing: [] };
}

/** Rows for the Data collection tab (incl. residence address). */
export function dataRows(state, { flightId = null, areaId = null } = {}) {
  return liveTravelers(state)
    .filter((t) => !flightId || t.flight_id === flightId)
    .filter((t) => !areaId || t.collection_area_id === areaId)
    .map((t) => {
    const res = state.residences.find((r) => r.id === t.residence_id) || null;
    const flight = state.flights.find((f) => f.id === t.flight_id);
    return {
      traveler: t, flight: flight?.code || '—', match: matchStatus(t),
      address: res ? `${res.building}, flat ${res.flat_no}, ${res.district}` : null,
      mapped: !!res?.collection_area_id,
    };
  });
}

/**
 * Everything Backend holds about one traveler, for the "Details" panel on Data collection: identity (passport included),
 * what Nusuk, the airline file and the Hajj Mission each say side by side (differences flagged), verification, boarding
 * pass, residence, collection and bags. Read-only. Backend only (`traveler:verify`).
 * @returns {{
 *   traveler: any, identity: any, flight: any, match: ReturnType<typeof matchStatus>, comparison: any[], mission_group: string|null,
 *   verification: any, boardingPass: any, residence: any, booking: any, bags: any[]
 * }}
 */
export function travelerDetail(state, user, travelerId) {
  assertCan(user, 'traveler:verify');
  const t = state.travelers.find((x) => x.id === travelerId && !x.legacy);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const flight = state.flights.find((f) => f.id === t.flight_id) || null;
  const airline = state.airlines.find((a) => a.code === (t.airline_code || flight?.airline_code)) || null;
  const res = state.residences.find((r) => r.id === t.residence_id) || null;
  const area = state.collectionAreas.find((a) => a.id === (res?.collection_area_id || t.collection_area_id)) || null;
  const asg = [...state.collectionAssignments].reverse().find((a) => a.traveler_id === t.id && a.status !== 'Cancelled') || null;
  const resolved = t.mismatch_resolved?.fields || [];

  // name / passport are held by all three sources; the flight only by Nusuk and the airline (the mission carries none)
  const sources = [{ id: 'nusuk', label: 'Nusuk', rec: t.nusuk }, { id: 'airline', label: 'Airline', rec: t.airline }, { id: 'mission', label: 'Hajj Mission', rec: t.mission }];
  const compare = (key, label, prop, holders) => {
    const values = sources.map((src) => ({ source: src.label, held: holders.includes(src.id), value: holders.includes(src.id) ? ((prop === 'flight_code' ? sourceFlightLabel(src.rec) : src.rec?.[prop]) ?? null) : null }));
    const differs = new Set(values.filter((v) => v.value != null).map((v) => norm(v.value))).size > 1;
    return { key, label, values, differs, resolved: differs && resolved.includes(key) };
  };
  const comparison = [
    compare('name', 'Name', 'name', ['nusuk', 'airline', 'mission']),
    compare('passport', 'Passport number', 'passport', ['nusuk', 'airline', 'mission']),
    compare('flight', 'Flight', 'flight_code', ['nusuk', 'airline']),
  ];

  return {
    traveler: t,
    identity: { name: t.name, passport: t.passport, nusuk_id: t.nusuk_id || null, booking_ref: t.booking_ref || null, source: t.source, nusuk_synced_at: t.nusuk_synced_at || null },
    flight: flight ? { code: flight.code, flight_date: flight.flight_date || null, route: flight.route || null, status: flight.status, cut_off_at: flight.cut_off_at || null, airline: airline?.name || null } : null,
    match: matchStatus(t),
    comparison,
    mission_group: t.mission?.group_no || null,
    verification: { verified: !!t.data_verified, rejected: !!t.data_rejected, fixed: t.mismatch_resolved ? { fields: t.mismatch_resolved.fields, reason: t.mismatch_resolved.reason, by: state.users.find((u) => u.id === t.mismatch_resolved.by)?.name || t.mismatch_resolved.by, at: t.mismatch_resolved.at } : null },
    boardingPass: { number: t.boarding_pass_no || null, airline_number: t.airline?.boarding_pass_no || null, verified: !!t.boarding_pass_verified, flag: t.boarding_pass_flag || null },
    residence: res ? {
      building: res.building, flat_no: res.flat_no, street: res.street, district: res.district, landmark: res.landmark || null, phone: res.contact_phone || null,
      area: area?.name || null, mapped: !!res.collection_area_id, lat: res.lat ?? null, lng: res.lng ?? null,
      mapsUrl: res.lat != null ? `https://www.google.com/maps?q=${res.lat},${res.lng}` : null,
      changes: (res.change_log || []).slice(-5).reverse().map((c) => ({ at: c.at, field: c.field, from: c.from, to: c.to })),
    } : null,
    booking: asg ? {
      id: asg.id, status: asg.status, bags_declared: asg.bags_declared, extra_bags: asg.extra_bags || 0,
      extra_approval: asg.extra_approval || null, collector: state.users.find((u) => u.id === asg.check_in_staff_id)?.name || null,
    } : null,
    bags: state.bags.filter((b) => b.traveler_id === t.id && !b.legacy && !b.withdrawn).sort((a, b) => a.id.localeCompare(b.id))
      .map((b, i) => ({ id: b.id, bag_no: i + 1, status: b.status, airline_tag_no: b.airline_tag_no || null, weight_kg: b.weight_kg ?? null, extra: !!b.extra })),
  };
}

/**
 * "Match & verify": matched → data_verified, the residence visit and its bags are opened, bags Declared → Data Verified, QR (internal) labels issued, and the bags
 * tagged with no further step — the airline's tag is requested, assigned and released (QR only if the airline has none),
 * so the bags arrive at "Tag Assigned" ready for check-in.
 * @returns {{ traveler: any, bagsVerified: number, tagged: number, waiting: number, tagMode: 'airline'|'waiting'|'none', collectionBlocked: string|null }}
 */
export function matchAndVerify(state, travelerId, ctx) {
  assertCan(ctx.user, 'traveler:verify');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const m = matchStatus(t);
  if (m.status !== 'matched') throw new ServiceError('NOT_MATCHED', m.status === 'missing' ? `Cannot verify: record missing from ${m.missing_from} data.` : `Cannot verify: mismatch on ${m.fields.join(', ')}. Fix or reject it first.`);
  if (t.data_rejected) throw new ServiceError('REJECTED', 'This traveler was rejected. Fix the data first.');
  if (!t.flight_id || !state.flights.some((f) => f.id === t.flight_id)) {
    throw new ServiceError('NO_FLIGHT', `Cannot verify: ${t.name}'s flight is not in the flight schedule yet. Ops uploads it (Flights → Import flight schedule).`);
  }
  t.data_verified = true;
  t.verified_without_nusuk = !t.nusuk; // if Nusuk names them later and disagrees, the row asks for a re-check
  // Travelers do not book: verifying is what opens the residence visit and creates the bags. Bags already in the line
  // (a rebooked traveler's, a visit opened earlier) are never doubled; a visit that cannot open yet does not undo the verdict.
  const hasBags = state.bags.some((b) => b.traveler_id === t.id && !b.legacy && !b.withdrawn);
  const blocked = hasBags ? null : collectionBlock(state, t, ctx);
  if (!hasBags && !blocked) openCollection(state, t.id, {}, ctx);
  let advanced = 0;
  for (const bag of bagsAwaitingVerify(state, t.id)) {
    advanceBag(state, bag.id, 'Data Verified', { user: ctx.user, now: ctx.now, note: `${t.nusuk ? 'Nusuk + airline' : 'Airline'} + Hajj Mission data matched` });
    advanced++;
  }
  const tagging = tagVerifiedTraveler(state, t.id, ctx);
  // Verifying is what makes a building dispatchable: the Transport Manager can send a truck to the
  // address from here, and it meets the Check-in Staff at the door.
  const res = state.residences.find((r) => r.id === t.residence_id) || null;
  if (res && advanced) {
    notifyPickupVerified(state, { residence: res, traveler: t, bags: advanced }, ctx);
    alertAddressNeedsTruck(state, res.id, ctx); // more bags here than the truck can take
  }
  audit(state, ctx, { action: 'traveler.verify', entity: 'Traveler', entityId: t.id, after: { bags: advanced, tagged: tagging.tagged, tag_mode: tagging.mode } });
  return { traveler: t, bagsVerified: advanced, tagged: tagging.tagged, waiting: tagging.waiting, tagMode: tagging.mode, collectionBlocked: blocked?.message ?? null };
}

/** The sources that can be chosen for a field: those that hold it. The flight is only in Nusuk and the airline file. */
export const sourcesFor = (t, field) => (field === 'flight' ? ['nusuk', 'airline'] : ['nusuk', 'airline', 'mission']).filter((src) => t[src]);

/**
 * Fix a mismatch: choose which source is right per field (`sourcesFor`). Reason required.
 * @param {Record<string,'nusuk'|'airline'|'mission'>} choices e.g. { name: 'airline' }
 */
export function fixMismatch(state, travelerId, choices, reason, ctx) {
  assertCan(ctx.user, 'traveler:fix');
  if (!String(reason || '').trim()) throw new ServiceError('REASON_REQUIRED', 'A reason is required to fix a mismatch.');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t?.airline || !t?.mission) throw new ServiceError('NOT_FIXABLE', 'Only a traveler present in both the airline and the Hajj Mission data can be fixed.');
  const m = matchStatus(t);
  if (m.status !== 'mismatch') throw new ServiceError('NOT_MISMATCH', 'There is nothing to fix.');
  const before = { name: t.name, passport: t.passport };
  // The chosen flight is where the pilgrim travels: find it first, so a refusal changes nothing.
  const flight = m.fields.includes('flight') && sourcesFor(t, 'flight').includes(choices?.flight) ? findDeparture(state, t[choices.flight], nowIso(ctx)).flight : null;
  for (const f of m.fields) {
    const pick = choices?.[f];
    if (!sourcesFor(t, f).includes(pick)) throw new ServiceError('CHOICE_REQUIRED', `Choose the correct source for "${f}".`);
  }
  if (flight && flight.id !== t.flight_id && !moveToDeparture(state, t, flight, ctx)) {
    throw new ServiceError('ALREADY_STARTED', `${t.name}'s collection has already started on another flight, so they cannot be moved to ${flightLabel(flight)}.`);
  }
  for (const f of m.fields) if (f !== 'flight') t[f] = t[choices[f]][f];
  t.mismatch_resolved = { fields: [...(t.mismatch_resolved?.fields || []), ...m.fields], reason: reason.trim(), by: ctx.user.id, at: nowIso(ctx), without_nusuk: !t.nusuk };
  t.data_rejected = false;
  audit(state, ctx, { action: 'traveler.fix_mismatch', entity: 'Traveler', entityId: t.id, before, after: { name: t.name, passport: t.passport }, note: reason.trim() });
  return t;
}

/** Reject a traveler's data with a note to Ops. */
export function rejectTraveler(state, travelerId, note, ctx) {
  assertCan(ctx.user, 'traveler:fix');
  if (!String(note || '').trim()) throw new ServiceError('REASON_REQUIRED', 'A note for Ops is required.');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  t.data_rejected = true;
  t.data_verified = false;
  state.exceptions.push({ id: `EXC-${pad(nextCounter(state, 'exception'), 6)}`, type: 'Data Mismatch', severity: 'Medium', status: 'Open', traveler_id: t.id, flight_id: t.flight_id, notes: note.trim(), time: nowIso(ctx) });
  notify(state, { role: ROLE.OPS_MANAGER, title: `Data rejected: ${t.name}`, body: note.trim(), severity: 'warning' }, ctx);
  audit(state, ctx, { action: 'traveler.reject', entity: 'Traveler', entityId: t.id, note: note.trim() });
  return t;
}

/** Travelers whose residence is missing or not linked to a CollectionArea. */
export function unmappedAddresses(state) {
  return liveTravelers(state).map((t) => ({ t, res: state.residences.find((r) => r.id === t.residence_id) || null }))
    .filter(({ res }) => !res || !res.collection_area_id)
    .map(({ t, res }) => ({ traveler: t, residence: res, flight: flightLabel(state.flights.find((f) => f.id === t.flight_id)) || '—' }));
}

/** Link a residence to a collection area (also fixes the traveler's denormalised area). */
export function mapResidence(state, travelerId, areaId, ctx) {
  assertCan(ctx.user, 'traveler:fix');
  const t = state.travelers.find((x) => x.id === travelerId);
  const area = state.collectionAreas.find((a) => a.id === areaId);
  const res = state.residences.find((r) => r.id === t?.residence_id);
  if (!t || !res) throw new ServiceError('NOT_FOUND', 'Traveler or residence not found.');
  if (!area) throw new ServiceError('NOT_FOUND', 'Collection area not found.');
  const before = { collection_area_id: res.collection_area_id };
  res.collection_area_id = area.id;
  res.manual_area = true;
  t.collection_area_id = area.id;
  for (const b of state.bags.filter((x) => x.traveler_id === t.id)) b.collection_area_id = area.id;
  audit(state, ctx, { action: 'residence.map_area', entity: 'Residence', entityId: res.id, before, after: { collection_area_id: area.id } });
  // Verified before the address had an area: the visit could not open then, so open it now.
  const waiting = t.data_verified && matchStatus(t).status === 'matched' && !state.bags.some((b) => b.traveler_id === t.id && !b.legacy && !b.withdrawn);
  if (waiting && !collectionBlock(state, t, ctx)) matchAndVerify(state, t.id, ctx);
  return res;
}

export { areaForDistrict };

/* ───────────────────────── boarding pass ───────────────────────── */

/** Compare the traveler's boarding_pass_no with airline data → verified, or flagged for the check-in supervisor. */
export function verifyBoardingPass(state, travelerId, ctx) {
  assertCan(ctx.user, 'boarding_pass:verify');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  if (!t.airline?.boarding_pass_no) throw new ServiceError('NO_AIRLINE_DATA', 'No airline boarding-pass data for this traveler yet.');
  const same = norm(t.boarding_pass_no) === norm(t.airline.boarding_pass_no);
  t.boarding_pass_verified = same;
  t.boarding_pass_flag = same ? null : 'Flagged for check-in supervisor';
  audit(state, ctx, { action: same ? 'boarding_pass.verified' : 'boarding_pass.flagged', entity: 'Traveler', entityId: t.id, after: { boarding_pass_no: t.boarding_pass_no } });
  if (!same) notify(state, { role: ROLE.CHECKIN, title: `Boarding pass flagged: ${t.name}`, body: `Number ${t.boarding_pass_no || '—'} does not match airline data.`, severity: 'warning' }, ctx);
  return t;
}

/** Fix the boarding-pass number (reason required) and re-verify. */
export function fixBoardingPass(state, travelerId, newNumber, reason, ctx) {
  assertCan(ctx.user, 'boarding_pass:verify');
  if (!String(reason || '').trim()) throw new ServiceError('REASON_REQUIRED', 'A reason is required.');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const before = t.boarding_pass_no;
  t.boarding_pass_no = String(newNumber || '').trim();
  audit(state, ctx, { action: 'boarding_pass.fix', entity: 'Traveler', entityId: t.id, before: { boarding_pass_no: before }, after: { boarding_pass_no: t.boarding_pass_no }, note: reason.trim() });
  return verifyBoardingPass(state, travelerId, ctx);
}

/* ───────────────────────── manifest ───────────────────────── */

/** Airline manifest vs bags at "Handed to Airport Authority". */
export function manifestStatus(state, flightId) {
  const flight = findFlight(state, flightId);
  if (!flight) throw new ServiceError('FLIGHT_NOT_FOUND', 'Flight not found.');
  const handed = BAG_STATUSES.indexOf('Handed to Airport Authority');
  const bags = state.bags.filter((b) => b.flight_id === flight.id && !b.legacy && !b.withdrawn);
  const withAuthority = bags.filter((b) => BAG_STATUSES.indexOf(b.status) === handed);
  const loaded = bags.filter((b) => b.status === 'Loaded on Aircraft');
  const manifest = integrations().airlineFeed.fetchManifest(state, flight);
  const lpnSet = new Set(manifest.lpns);
  const missing = withAuthority.filter((b) => !b.airline_tag_no || !lpnSet.has(b.airline_tag_no));
  return {
    flight, feed: manifest.feed, manifest_count: manifest.lpns.length, with_authority: withAuthority.length, loaded: loaded.length, total: bags.length,
    gap: manifest.feed === 'Connected' ? missing.length : 0, missing_bags: missing, no_feed: manifest.feed !== 'Connected',
  };
}

/** "Confirm loaded": bags Handed to Airport Authority → Loaded on Aircraft. Manual confirm (no feed / gap) needs a reason. */
export function confirmLoaded(state, flightId, { manualReason = '' } = {}, ctx) {
  assertCan(ctx.user, 'manifest:confirm');
  const s = manifestStatus(state, flightId);
  if (!s.with_authority) throw new ServiceError('NOTHING_TO_CONFIRM', 'No bags are at "Handed to Airport Authority" for this flight.');
  const manual = s.no_feed || s.gap > 0;
  if (manual && !String(manualReason).trim()) {
    throw new ServiceError('REASON_REQUIRED', s.no_feed ? 'No airline feed for this flight — a reason is required for a manual confirmation.' : `${s.gap} bag(s) are missing from the airline manifest — notify Ops or enter a reason.`);
  }
  let n = 0;
  for (const bag of s.flight && state.bags.filter((b) => b.flight_id === s.flight.id && b.status === 'Handed to Airport Authority')) {
    advanceBag(state, bag.id, 'Loaded on Aircraft', { user: ctx.user, now: ctx.now, note: manual ? `Manual confirm: ${manualReason.trim()}` : 'Manifest confirmed' });
    n++;
  }
  audit(state, ctx, { action: 'manifest.confirm', entity: 'Flight', entityId: s.flight.id, after: { loaded: n, manual }, note: manual ? manualReason.trim() : null });
  return { loaded: n, manual };
}

/** Gaps → "Notify Ops" (creates a Manifest Gap exception + notification). */
export function notifyOpsManifestGap(state, flightId, ctx) {
  assertCan(ctx.user, 'manifest:notify_ops');
  const s = manifestStatus(state, flightId);
  if (!s.gap) throw new ServiceError('NO_GAP', 'There is no manifest gap for this flight.');
  const exc = { id: `EXC-${pad(nextCounter(state, 'exception'), 6)}`, type: 'Manifest Gap', severity: 'High', status: 'Open', flight_id: s.flight.id, notes: `${s.gap} bag(s) at Handed to Airport Authority are missing from the airline manifest: ${s.missing_bags.map((b) => b.airline_tag_no || b.tag_no).join(', ')}`, time: nowIso(ctx) };
  state.exceptions.push(exc);
  notify(state, { role: ROLE.OPS_MANAGER, title: `Manifest gap on ${flightLabel(s.flight)}`, body: exc.notes, severity: 'critical' }, ctx);
  audit(state, ctx, { action: 'manifest.notify_ops', entity: 'Flight', entityId: s.flight.id, after: { gap: s.gap } });
  return exc;
}

/* ───────────────────────── dashboard ───────────────────────── */

export function dashboardTiles(state) {
  const rows = dataRows(state);
  return {
    data_rows_pending: rows.filter((r) => !r.traveler.data_verified).length,
    unmapped_addresses: unmappedAddresses(state).length,
    // travelers with no airline boarding-pass data yet show up under "data missing", not here
    boarding_passes_unverified: liveTravelers(state).filter((t) => t.airline?.boarding_pass_no && !t.boarding_pass_verified).length,
    manifest_gaps: state.flights.filter((f) => !['Cancelled', 'Completed'].includes(f.status)).filter((f) => manifestStatus(state, f.id).gap > 0).length,
  };
}
