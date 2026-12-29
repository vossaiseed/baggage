/**
 * collectionDataService — the Data collection read model: what Nusuk and the airline's flight
 * data say about every traveler, grouped the three ways the desk actually works in.
 *
 *   nusukStatus            is the Nusuk integration answering right now?
 *   collectionRows         one row per traveler: source, match, stage, flight, airline, area
 *   byFlight / byNusuk / byArea / byAirline   the four groupings
 *   airlineBreakdown       the same airline-wise counts with no traveler identity in them
 *   travelerDetail         one traveler: Nusuk vs the airline's record, field by field, + bags
 *   collectionSummary      the tiles above them
 *   verifyFromFlightData   the fallback: verify from the airline's flight data while Nusuk is down
 *   verifyAllFromFlightData        the same, for a whole flight
 *   verifyAllMatched               verify every unverified traveler whose three sources agree
 *   tagLateBookedBags              tag the bags added after their traveler was verified
 *   openMissingCollections         open the visit for verified travelers who have none
 *
 * The matching rule itself stays in backendService.matchStatus — this service only classifies and
 * groups, so the Backend desk, the Ops "Areas" screen and the Admin airline-policy table
 * can never disagree about a traveler. Pre-v7 (`legacy: true`) travelers never appear here.
 *
 * "The airline company" is the flight's `airline_code`, falling back to the code the traveler
 * record carries — an airline-only traveler whose flight Check In does not have still belongs to an
 * airline. The airline row it resolves to is the one `shared/models.js` `makeAirline` holds: the
 * policy the collection, the residence weigh-in and `validateLpn` all read.
 *
 * The workflow it encodes:
 *   1. Nusuk answers  → sync Nusuk + import the airline file → match → verify (source "matched").
 *   2. Nusuk is down  → import the airline file only → verify from the flight data alone, with a
 *                       reason (source "airline_only"), audited, Ops notified, badged everywhere.
 *   3. Nusuk is back  → a traveler verified from flight data whose Nusuk record now disagrees
 *                       comes back as stage "recheck" instead of quietly staying verified.
 */
import { sampleRecordsOn } from '../sample.js';
import { assertCan, can, scopeFilter } from '../rbac.js';
import { itemRecords } from './securityCheckService.js';
import { ROLE } from '../constants.js';
import { integrations } from '../integrations/index.js';
import { matchAndVerify, matchStatus } from './backendService.js';
import { advanceBag, bagsAwaitingVerify } from './bagService.js';
import { collectionBlock } from './travelerService.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';
import { flightLabel, sameDeparture, sourceFlightLabel } from '../flight.js';

/** Which sources hold a traveler. `airline_only` is the one the fallback exists for. */
export const DATA_SOURCES = Object.freeze({
  both: 'Nusuk + flight data',
  nusuk_only: 'Nusuk only',
  airline_only: 'Flight data only',
  none: 'No source data',
});

/** The one state a traveler's data is in, and what the desk does about it. */
export const STAGES = Object.freeze({
  verified: { label: 'Verified', color: 'green', action: null },
  to_verify: { label: 'To verify', color: 'blue', action: 'Match & verify' },
  mismatch: { label: 'Mismatch', color: 'amber', action: 'Fix' },
  no_flight: { label: 'Flight not in the schedule', color: 'amber', action: null },
  awaiting_airline: { label: 'Awaiting flight data', color: 'grey', action: 'Import airline file' },
  awaiting_nusuk: { label: 'Awaiting Nusuk', color: 'grey', get action() { return sampleRecordsOn() ? 'Sync Nusuk' : 'Import Nusuk file'; } },
  flight_data_only: { label: 'Verify from flight data', color: 'amber', action: 'Verify from flight data' },
  recheck: { label: 'Re-check against Nusuk', color: 'amber', action: 'Fix' },
  rejected: { label: 'Rejected', color: 'red', action: 'Fix' },
  no_data: { label: 'No source data', color: 'red', action: null },
});

export const STAGE_IDS = Object.freeze(Object.keys(STAGES));

const live = (rows) => (rows || []).filter((t) => !t.legacy);

/* ───────────────────────── Nusuk availability ───────────────────────── */

/**
 * Does Nusuk answer right now? Read-only and never throws — the screens need an answer even when
 * the adapter is missing entirely.
 * @param {object} state
 * @returns {{ ok: boolean, mode: string, note: string, offline: boolean }}
 */
export function nusukStatus(state) {
  let api;
  try { api = integrations().nusuk; } catch (err) {
    return { ok: false, mode: 'unavailable', note: err.message, offline: true };
  }
  const probe = typeof api.probe === 'function' ? api.probe(state) : { ok: true, note: 'Adapter wired.' };
  return { ok: !!probe.ok, mode: api.mode || 'simulated', note: probe.note, offline: !probe.ok };
}

/* ───────────────────────── rows ───────────────────────── */

/** both | nusuk_only | airline_only | none */
function sourceOf(t) {
  if (t.nusuk && t.airline) return 'both';
  if (t.nusuk) return 'nusuk_only';
  if (t.airline) return 'airline_only';
  return 'none';
}

/** The single stage a row is in. `nusukOffline` decides whether an airline-only row is actionable. */
function stageOf(t, source, match, nusukOffline) {
  if (t.data_verified) {
    // Verified from flight data alone, and Nusuk has since answered: re-check unless all three
    // sources now agree. `missing` counts too — a traveler still off the Hajj Mission roster has
    // not been confirmed against it, and the point of this stage is that nothing is quietly verified.
    return (t.verified_source === 'airline_only' && t.nusuk && match.status !== 'matched') ? 'recheck' : 'verified';
  }
  if (t.data_rejected) return 'rejected';
  if (!t.flight_id && (t.nusuk?.flight_code || t.airline?.flight_code)) return 'no_flight'; // waits for Ops' schedule
  if (source === 'both') return match.status === 'mismatch' ? 'mismatch' : 'to_verify';
  if (source === 'nusuk_only') return 'awaiting_airline';
  if (source === 'airline_only') return nusukOffline ? 'flight_data_only' : 'awaiting_nusuk';
  return 'no_data';
}

/** The airline company a traveler belongs to: the flight's airline, else the code the row carries. */
function airlineCodeOf(t, flight) { return flight?.airline_code || t.airline_code || null; }

/** One row from one traveler — the shared core of every grouping and of `travelerDetail`. */
function buildRow(state, t, nusukOffline, now) {
  const res = (state.residences || []).find((r) => r.id === t.residence_id) || null;
  const flight = (state.flights || []).find((f) => f.id === t.flight_id) || null;
  const area = (state.collectionAreas || []).find((a) => a.id === (res?.collection_area_id ?? t.collection_area_id)) || null;
  const airlineCode = airlineCodeOf(t, flight);
  const airline = airlineCode ? ((state.airlines || []).find((a) => a.code === airlineCode) || null) : null;
  const source = sourceOf(t);
  const match = matchStatus(t);
  const stage = stageOf(t, source, match, nusukOffline);
  const bagsToTag = t.data_verified ? bagsAwaitingVerify(state, t.id).length : 0;
  const bagCount = (state.bags || []).filter((b) => b.traveler_id === t.id && !b.legacy && !b.withdrawn).length;
  // Verified but no bags: the visit could not open when they were verified (no area, collection closed…), or they were
  // verified before verifying opened visits. `block` says why it still cannot; null = the desk can open it now.
  const noBags = !!t.data_verified && bagCount === 0;
  const block = noBags ? collectionBlock(state, t, { now }) : null;
  const canOpenCollection = noBags && !block && stage === 'verified' && match.status === 'matched';
  return {
    traveler: t,
    flight,
    flightCode: flightLabel(flight) || (t.airline?.flight_code ?? t.nusuk?.flight_code ?? null),
    airlineCode,
    airline,
    airlineName: airline?.name || airlineCode || null,
    area,
    areaName: area?.name || null,
    residence: res,
    address: res ? `${res.building}, flat ${res.flat_no}, ${res.district}` : null,
    mapped: !!area,
    source,
    sourceLabel: DATA_SOURCES[source],
    match,
    stage,
    stageLabel: STAGES[stage].label,
    verifiedSource: t.data_verified ? (t.verified_source || 'matched') : null,
    bags: bagCount,
    bagsToTag,
    // Set only while a verified traveler has no bags AND no collection of any kind explains it.
    noCollectionReason: block && block.code !== 'ALREADY_OPEN' ? block.message : null,
    canOpenCollection,
    // Verified is a verdict on the DATA, so it stays — but bags added after it was given still need
    // Backend's step, and `matchAndVerify` is what gives it to them. Only while all three sources
    // agree: anything else is a data question, and the row asks that first.
    canVerify: stage === 'to_verify' || (stage === 'verified' && match.status === 'matched' && bagsToTag > 0) || canOpenCollection,
    canVerifyFromFlightData: stage === 'flight_data_only' && !!t.flight_id,
  };
}

/** By flight number, then by date (the label's "2 Jan" would sort before "26 Dec"). */
const flightOrder = (r) => (r.flight ? `${r.flight.code} ${r.flight.flight_date || ''}` : r.flightCode || 'zz');

/**
 * One row per traveler, with everything every screen needs. Scoped through RBAC on `travelers`,
 * so an area-scoped role only ever sees its own area.
 * @param {object} state @param {object} user
 * @param {{ flightId?: string|null, areaId?: string|null, airlineCode?: string|null, now?: number|string|Date }} [filters]
 */
export function collectionRows(state, user, filters = {}) {
  assertCan(user, 'traveler:read');
  const nusuk = nusukStatus(state);
  return live(scopeFilter(user, 'travelers', state.travelers))
    .filter((t) => (filters.flightId ? t.flight_id === filters.flightId : true))
    .filter((t) => (filters.areaId ? t.collection_area_id === filters.areaId : true))
    .map((t) => buildRow(state, t, nusuk.offline, filters.now))
    .filter((r) => (filters.airlineCode ? r.airlineCode === filters.airlineCode : true))
    .sort((a, b) => flightOrder(a).localeCompare(flightOrder(b))
      || String(a.traveler.name).localeCompare(String(b.traveler.name)));
}

/**
 * A row "Verify all matched" takes. The `to_verify` stage alone is not enough: it also holds a
 * traveler Nusuk and the airline know who is still off the Hajj Mission roster.
 */
function isReadyToVerify(r) { return r.stage === 'to_verify' && r.match.status === 'matched'; }

/** Per-stage counts for a set of rows, plus the handful of totals both screens show. */
function tally(rows) {
  const stages = Object.fromEntries(STAGE_IDS.map((id) => [id, 0]));
  let unmapped = 0;
  let airlineOnlyVerified = 0;
  let bagsToTag = 0;
  let travelersToTag = 0;
  let matchedToVerify = 0;
  let collectionsToOpen = 0;
  for (const r of rows) {
    stages[r.stage]++;
    if (!r.mapped) unmapped++;
    if (r.verifiedSource === 'airline_only') airlineOnlyVerified++;
    if (isReadyToVerify(r)) matchedToVerify++;
    if (r.canOpenCollection) collectionsToOpen++;
    if (r.canVerify && r.bagsToTag) { bagsToTag += r.bagsToTag; travelersToTag++; }
  }
  return {
    travelers: rows.length,
    verified: stages.verified,
    pending: rows.length - stages.verified,
    bags: rows.reduce((n, r) => n + r.bags, 0),
    unmapped,
    airlineOnlyVerified,
    bagsToTag,
    travelersToTag,
    matchedToVerify,
    collectionsToOpen,
    stages,
  };
}

/**
 * The flight-wise split of a group's own rows, earliest cut-off first. Both the area-wise and the
 * airline-wise groupings carry one, so "which of my flights is behind?" is answerable in place.
 */
function flightBreakdown(rows) {
  const keyOf = (r) => r.flight?.id || '__none__';
  const seen = [...new Map(rows.map((r) => [keyOf(r), r])).values()];
  return seen
    .map((r) => ({
      key: keyOf(r),
      label: r.flight ? flightLabel(r.flight) : 'No flight',
      cutOffAt: r.flight?.cut_off_at || null,
      flightStatus: r.flight?.status || null,
      ...tally(rows.filter((x) => keyOf(x) === keyOf(r))),
    }))
    .sort((a, b) => String(a.cutOffAt || '9999').localeCompare(String(b.cutOffAt || '9999')) || String(a.label).localeCompare(String(b.label)));
}

/* ───────────────────────── groupings ───────────────────────── */

/**
 * Flight-wise: one group per flight, in cut-off order (a traveler whose flight is unknown lands in
 * a "No flight" group — their airline record names a flight Check In does not have).
 * @param {object} state @param {object} user @param {object} [filters] see collectionRows
 */
export function byFlight(state, user, filters = {}) {
  const rows = collectionRows(state, user, filters);
  const groups = new Map();
  for (const r of rows) {
    const key = r.flight?.id || '__none__';
    if (!groups.has(key)) {
      groups.set(key, { key, flight: r.flight, label: r.flight ? flightLabel(r.flight) : `No flight (${r.flightCode || 'unknown'})`, route: r.flight?.route || null, cutOffAt: r.flight?.cut_off_at || null, flightStatus: r.flight?.status || null, rows: [] });
    }
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].map((g) => ({ ...g, ...tally(g.rows) }))
    .sort((a, b) => String(a.cutOffAt || '9999').localeCompare(String(b.cutOffAt || '9999')) || String(a.label).localeCompare(String(b.label)));
}

/**
 * Nusuk-wise: which source holds the traveler, in the order the desk cares about
 * (flight-data-only first — those are the ones the fallback is for).
 * @param {object} state @param {object} user @param {object} [filters] see collectionRows
 */
export function byNusuk(state, user, filters = {}) {
  const rows = collectionRows(state, user, filters);
  const order = ['airline_only', 'both', 'nusuk_only', 'none'];
  const what = {
    both: 'In Nusuk and in the airline\'s flight data — these are matched and verified normally.',
    nusuk_only: 'Nusuk knows them; the airline file has not arrived yet.',
    airline_only: 'Only the airline\'s flight data has them — no Nusuk record to match against.',
    none: 'Neither source holds this traveler; the row was created by hand.',
  };
  return order.map((id) => {
    const group = rows.filter((r) => r.source === id);
    return { key: id, label: DATA_SOURCES[id], what: what[id], rows: group, ...tally(group) };
  }).filter((g) => g.travelers > 0);
}

/**
 * Area-wise: one group per collection area (unmapped travelers last), each carrying its own
 * flight-wise breakdown — this is what Ops sees on a collection area.
 * @param {object} state @param {object} user @param {object} [filters] see collectionRows
 */
export function byArea(state, user, filters = {}) {
  const rows = collectionRows(state, user, filters);
  const groups = new Map();
  for (const r of rows) {
    const key = r.area?.id || '__unmapped__';
    if (!groups.has(key)) groups.set(key, { key, area: r.area, label: r.area ? r.area.name : 'Unmapped address', rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].map((g) => ({
    ...g,
    ...tally(g.rows),
    flights: flightBreakdown(g.rows),
  })).sort((a, b) => (a.key === '__unmapped__' ? 1 : 0) - (b.key === '__unmapped__' ? 1 : 0) || String(a.label).localeCompare(String(b.label)));
}

/**
 * Airline-wise: one group per airline company, by code, with the policy the desk needs to read the
 * numbers against (bags allowed, extra bags, maximum weight, the BTIC issuer codes its tags must
 * start with, whether its data feed is connected) and its own flight-wise breakdown.
 *
 * A traveler whose airline Check In has no policy row for still groups under the code the record
 * carries — that gap is the point of the group, not a reason to hide the traveler. "No airline"
 * (neither the flight nor the record names one) sorts last.
 * @param {object} state @param {object} user @param {object} [filters] see collectionRows
 */
export function byAirline(state, user, filters = {}) {
  return groupByAirline(collectionRows(state, user, filters));
}

function groupByAirline(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = r.airlineCode || '__none__';
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        code: r.airlineCode,
        airline: r.airline,
        known: !!r.airline,
        label: r.airline ? `${r.airline.code} · ${r.airline.name}`
          : (r.airlineCode ? `${r.airlineCode} — no airline policy` : 'No airline'),
        policy: r.airline
          ? {
            bags_allowed: r.airline.bags_allowed,
            extra_bags_max: r.airline.extra_bags_max,
            max_bag_weight_kg: r.airline.max_bag_weight_kg,
            btic_codes: [...(r.airline.btic_codes || [])],
          }
          : null,
        feedStatus: r.airline?.data_feed_status || 'Unknown',
        rows: [],
      });
    }
    groups.get(key).rows.push(r);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, ...tally(g.rows), flights: flightBreakdown(g.rows) }))
    .sort((a, b) => (a.key === '__none__' ? 1 : 0) - (b.key === '__none__' ? 1 : 0)
      || String(a.code || 'zz').localeCompare(String(b.code || 'zz')));
}

/**
 * The airline-wise counts with **no traveler identity in them** — the groups, minus their rows.
 * Unscoped on purpose and gated by nothing: the caller gates on its own permission. This is what
 * the System Admin airline-policy table reads, so its numbers come from the same classifier as
 * the Backend desk's without widening what a System Admin may see of a traveler.
 * @param {object} state
 */
export function airlineBreakdown(state) {
  const nusuk = nusukStatus(state);
  const rows = live(state.travelers).map((t) => buildRow(state, t, nusuk.offline));
  return groupByAirline(rows).map(({ rows: _rows, ...g }) => g);
}

/**
 * The fields the three sources hold. The first three are what `matchStatus` compares.
 * The Hajj Mission roster carries no flight, so `mission` is null on that row: a source that
 * does not hold a field never counts as disagreeing about it.
 */
const COMPARE_FIELDS = Object.freeze([
  { field: 'name', label: 'Name', nusuk: (t) => t.nusuk?.name, airline: (t) => t.airline?.name, mission: (t) => t.mission?.name },
  { field: 'passport', label: 'Passport', nusuk: (t) => t.nusuk?.passport, airline: (t) => t.airline?.passport, mission: (t) => t.mission?.passport },
  { field: 'flight', label: 'Flight', nusuk: (t) => sourceFlightLabel(t.nusuk), airline: (t) => sourceFlightLabel(t.airline), mission: () => null },
  { field: 'booking_ref', label: 'Booking ref', airlineOnly: true, nusuk: () => null, airline: (t) => t.airline?.booking_ref ?? t.booking_ref, mission: () => null },
  { field: 'boarding_pass_no', label: 'Boarding pass', airlineOnly: true, nusuk: () => null, airline: (t) => t.airline?.boarding_pass_no ?? t.boarding_pass_no, mission: () => null },
]);

const same = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim().toUpperCase() === String(b ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * One traveler, both sides: what Nusuk returned, what the airline company's flight data holds,
 * field by field, against the airline's own policy and this traveler's bags and tags.
 *
 * Read-only and scoped exactly like `collectionRows` — an area-scoped role can only open a
 * traveler in its own area. The comparison never decides anything: `disputed` is whatever
 * `matchStatus` still counts as unresolved, `resolved` is what a Backend fix already settled.
 * @param {object} state @param {object} user @param {string} travelerId
 */
export function travelerDetail(state, user, travelerId) {
  assertCan(user, 'traveler:read');
  const t = live(scopeFilter(user, 'travelers', state.travelers)).find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const nusuk = nusukStatus(state);
  const row = buildRow(state, t, nusuk.offline);
  const disputed = row.match.fields;
  const settled = t.mismatch_resolved?.fields || [];
  const fields = COMPARE_FIELDS.map((f) => {
    const a = f.nusuk(t) ?? null;
    const b = f.airline(t) ?? null;
    const c = f.mission(t) ?? null;
    const held = [a, b, c].filter((v) => v != null);
    return {
      field: f.field,
      label: f.label,
      nusuk: a,
      airline: b,
      mission: c,
      airlineOnly: !!f.airlineOnly,
      agree: f.airlineOnly || held.length < 2 ? null : f.field === 'flight' ? sameDeparture(t.nusuk, t.airline) : held.every((v) => same(v, held[0])),
      disputed: disputed.includes(f.field),
      resolved: settled.includes(f.field),
    };
  });
  const bags = (state.bags || []).filter((b) => b.traveler_id === t.id && !b.legacy && !b.withdrawn)
    .map((b) => ({
      bag: b,
      airlineTagNo: b.airline_tag_no || null,
      status: b.status,
      weightKg: b.weight_kg ?? null,
      meetsAirlineCriteria: b.meets_airline_criteria ?? null,
      extra: !!b.extra,
    }));
  const allowed = row.airline ? row.airline.bags_allowed : null;
  const extraMax = row.airline ? row.airline.extra_bags_max : null;
  return {
    ...row,
    fields,
    bags,
    bagCount: bags.length,
    policy: row.airline
      ? { bags_allowed: allowed, extra_bags_max: extraMax, max_bag_weight_kg: row.airline.max_bag_weight_kg, btic_codes: [...(row.airline.btic_codes || [])], data_feed_status: row.airline.data_feed_status }
      : null,
    allowance: row.airline
      ? { allowed, extraMax, declared: bags.length, overLimit: Math.max(0, bags.length - (allowed + extraMax)) }
      : null,
    // for phone calls; the roles that may read them only
    prohibitedItems: can(user, 'security:read') ? itemRecords(state, user).filter((r) => r.item.traveler_id === t.id).map((r) => r.item) : [],
    boarding: { no: t.boarding_pass_no || null, verified: !!t.boarding_pass_verified, flag: t.boarding_pass_flag || null },
    nusuk,
  };
}

/** The tiles above the groupings: the totals, plus where Nusuk stands. */
export function collectionSummary(state, user, filters = {}) {
  const rows = collectionRows(state, user, filters);
  return {
    ...tally(rows),
    nusuk: nusukStatus(state),
    flights: new Set(rows.map((r) => r.flight?.id).filter(Boolean)).size,
    areas: new Set(rows.map((r) => r.area?.id).filter(Boolean)).size,
    airlines: new Set(rows.map((r) => r.airlineCode).filter(Boolean)).size,
  };
}

/**
 * Verify every matched, not-yet-verified traveler the screen is showing: the rows `matchedToVerify`
 * counts, under the same filters.
 * @param {object} state @param {{ flightId?: string|null, airlineCode?: string|null }} filters
 * @returns {{ verified: number, withoutBags: number }}
 */
export function verifyAllMatched(state, filters, ctx) {
  assertCan(ctx.user, 'traveler:verify');
  const rows = collectionRows(state, ctx.user, filters || {}).filter(isReadyToVerify);
  // `withoutBags`: verified, but their visit could not be opened (each row states why), so they have no bags yet.
  let withoutBags = 0;
  for (const r of rows) if (matchAndVerify(state, r.traveler.id, ctx).collectionBlocked) withoutBags++;
  return { verified: rows.length, withoutBags };
}

/**
 * Open the residence visit (and create + tag the bags) for verified travelers who have none — those counted by
 * `collectionsToOpen`, under the same filters.
 * @param {object} state @param {{ flightId?: string|null, airlineCode?: string|null }} filters
 * @returns {{ travelers: number, bags: number }}
 */
export function openMissingCollections(state, filters, ctx) {
  assertCan(ctx.user, 'traveler:verify');
  const rows = collectionRows(state, ctx.user, { ...filters, now: ctx.now }).filter((r) => r.canOpenCollection);
  let bags = 0;
  for (const r of rows) bags += matchAndVerify(state, r.traveler.id, ctx).bagsVerified;
  return { travelers: rows.length, bags };
}

/**
 * Tag the bags added after their traveler was verified — those travelers only, so nobody waiting to
 * be verified is swept up with them. Takes the rows `bagsToTag` is counted from, under the same
 * filters, so the button does exactly what its number says.
 * @param {object} state @param {{ flightId?: string|null, airlineCode?: string|null }} filters
 * @returns {{ travelers: number, bags: number }}
 */
export function tagLateBookedBags(state, filters, ctx) {
  assertCan(ctx.user, 'traveler:verify');
  const rows = collectionRows(state, ctx.user, filters || {}).filter((r) => r.canVerify && r.bagsToTag);
  let bags = 0;
  for (const r of rows) bags += matchAndVerify(state, r.traveler.id, ctx).bagsVerified;
  return { travelers: rows.length, bags };
}

/* ───────────────────────── the flight-data-only fallback ───────────────────────── */

function requireFallback(state, travelerId, reason) {
  if (String(reason || '').trim().length < 3) throw new ServiceError('REASON_REQUIRED', 'A reason is required to verify a traveler from the airline\'s flight data alone.');
  const t = (state.travelers || []).find((x) => x.id === travelerId);
  if (!t || t.legacy) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  if (t.data_verified) throw new ServiceError('ALREADY_VERIFIED', `${t.name} is already verified.`);
  if (!t.airline) throw new ServiceError('NO_AIRLINE_DATA', `There is no airline flight data for ${t.name} to verify from — import the airline file first.`);
  if (t.nusuk) throw new ServiceError('HAS_NUSUK', `${t.name} is in Nusuk data — match & verify instead.`);
  if (!t.flight_id) throw new ServiceError('NO_FLIGHT', `${t.name}'s airline record names flight "${sourceFlightLabel(t.airline) || '—'}", which Check In does not have. Create the flight first.`);
  return t;
}

/**
 * Verify a traveler from the airline's flight data alone. Only offered while Nusuk is not
 * answering, and only for a traveler Nusuk has never returned: the reason is mandatory, the
 * traveler is stamped `verified_source: 'airline_only'`, it is audited and Ops is told.
 * Bags go Declared → Data Verified exactly as a matched verification does.
 * @param {object} state @param {string} travelerId @param {string} reason @param {object} ctx
 */
export function verifyFromFlightData(state, travelerId, reason, ctx) {
  assertCan(ctx.user, 'traveler:verify');
  const nusuk = nusukStatus(state);
  if (nusuk.ok) throw new ServiceError('NUSUK_AVAILABLE', 'Nusuk is answering — sync Nusuk and match the record instead of verifying from flight data alone.');
  const t = requireFallback(state, travelerId, reason);
  const flight = (state.flights || []).find((f) => f.id === t.flight_id);
  t.data_verified = true;
  t.data_rejected = false;
  t.verified_source = 'airline_only';
  t.verified_from_flight_data = { reason: String(reason).trim(), by: ctx.user?.id ?? null, at: nowIso(ctx), nusuk_note: nusuk.note, flight_code: flight?.code ?? null };
  let advanced = 0;
  for (const bag of (state.bags || []).filter((b) => b.traveler_id === t.id && b.status === 'Declared')) {
    advanceBag(state, bag.id, 'Data Verified', { user: ctx.user, now: ctx.now, note: `Airline flight data only (Nusuk unavailable): ${String(reason).trim()}` });
    advanced++;
  }
  audit(state, ctx, { action: 'traveler.verify_flight_data_only', entity: 'Traveler', entityId: t.id, after: { flight: flight?.code ?? null, bags: advanced, verified_source: 'airline_only' }, note: String(reason).trim() });
  notify(state, {
    role: ROLE.OPS_MANAGER, severity: 'warning',
    title: `Verified from flight data only: ${t.name}`,
    body: `${flightLabel(flight) || 'no flight'} · no Nusuk record (${nusuk.note}). Reason: ${String(reason).trim()}`,
  }, ctx);
  return { traveler: t, bagsVerified: advanced };
}

/**
 * The same fallback for every flight-data-only traveler (optionally one flight). One reason covers
 * the batch — it is the outage that is being recorded, not a per-traveler decision.
 * @param {object} state @param {{ flightId?: string|null, areaId?: string|null }} filters
 * @param {string} reason @param {object} ctx
 */
export function verifyAllFromFlightData(state, filters, reason, ctx) {
  assertCan(ctx.user, 'traveler:verify');
  const rows = collectionRows(state, ctx.user, filters || {}).filter((r) => r.canVerifyFromFlightData);
  if (!rows.length) throw new ServiceError('NOTHING_TO_VERIFY', 'No traveler is waiting to be verified from flight data.');
  let verified = 0;
  let bags = 0;
  for (const r of rows) {
    const res = verifyFromFlightData(state, r.traveler.id, reason, ctx);
    verified++;
    bags += res.bagsVerified;
  }
  return { verified, bags };
}
