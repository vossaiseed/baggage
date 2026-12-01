/**
 * collectionDataService — the Data collection read model: what Nusuk and the airline's flight
 * data say about every traveler, grouped the three ways the desk actually works in.
 *
 *   nusukStatus            is the Nusuk integration answering right now?
 *   collectionRows         one row per traveler: source, match, stage, flight, collection area
 *   byFlight / byNusuk / byArea      the three groupings (flight-wise, Nusuk-wise, area-wise)
 *   collectionSummary      the tiles above them
 *   verifyFromFlightData   the fallback: verify from the airline's flight data while Nusuk is down
 *   verifyAllFromFlightData        the same, for a whole flight
 *
 * The matching rule itself stays in backendService.matchStatus — this service only classifies and
 * groups, so the Backend desk and the Ops "Areas & slots" screen can never disagree about a
 * traveler. Pre-v7 (`legacy: true`) travelers are history and never appear here.
 *
 * The workflow it encodes:
 *   1. Nusuk answers  → sync Nusuk + import the airline file → match → verify (source "matched").
 *   2. Nusuk is down  → import the airline file only → verify from the flight data alone, with a
 *                       reason (source "airline_only"), audited, Ops notified, badged everywhere.
 *   3. Nusuk is back  → a traveler verified from flight data whose Nusuk record now disagrees
 *                       comes back as stage "recheck" instead of quietly staying verified.
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { ROLE } from '../constants.js';
import { integrations } from '../integrations/index.js';
import { matchStatus } from './backendService.js';
import { advanceBag } from './bagService.js';
import { issueInternalLabel } from './tagService.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';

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
  awaiting_airline: { label: 'Awaiting flight data', color: 'grey', action: 'Import airline file' },
  awaiting_nusuk: { label: 'Awaiting Nusuk', color: 'grey', action: 'Sync Nusuk' },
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
    return (t.verified_source === 'airline_only' && t.nusuk && match.status === 'mismatch') ? 'recheck' : 'verified';
  }
  if (t.data_rejected) return 'rejected';
  if (source === 'both') return match.status === 'mismatch' ? 'mismatch' : 'to_verify';
  if (source === 'nusuk_only') return 'awaiting_airline';
  if (source === 'airline_only') return nusukOffline ? 'flight_data_only' : 'awaiting_nusuk';
  return 'no_data';
}

/**
 * One row per traveler, with everything both screens need. Scoped through RBAC on `travelers`,
 * so an area-scoped role only ever sees its own area.
 * @param {object} state @param {object} user
 * @param {{ flightId?: string|null, areaId?: string|null, now?: number|string|Date }} [filters]
 */
export function collectionRows(state, user, filters = {}) {
  assertCan(user, 'traveler:read');
  const nusuk = nusukStatus(state);
  return live(scopeFilter(user, 'travelers', state.travelers))
    .filter((t) => (filters.flightId ? t.flight_id === filters.flightId : true))
    .filter((t) => (filters.areaId ? t.collection_area_id === filters.areaId : true))
    .map((t) => {
      const res = (state.residences || []).find((r) => r.id === t.residence_id) || null;
      const flight = (state.flights || []).find((f) => f.id === t.flight_id) || null;
      const area = (state.collectionAreas || []).find((a) => a.id === (res?.collection_area_id ?? t.collection_area_id)) || null;
      const source = sourceOf(t);
      const match = matchStatus(t);
      const stage = stageOf(t, source, match, nusuk.offline);
      return {
        traveler: t,
        flight,
        flightCode: flight?.code || (t.airline?.flight_code ?? t.nusuk?.flight_code ?? null),
        area,
        areaName: area?.name || null,
        address: res ? `${res.building}, flat ${res.flat_no}, ${res.district}` : null,
        mapped: !!area,
        source,
        sourceLabel: DATA_SOURCES[source],
        match,
        stage,
        stageLabel: STAGES[stage].label,
        verifiedSource: t.data_verified ? (t.verified_source || 'matched') : null,
        bags: (state.bags || []).filter((b) => b.traveler_id === t.id && !b.legacy).length,
        canVerify: stage === 'to_verify',
        canVerifyFromFlightData: stage === 'flight_data_only' && !!t.flight_id,
      };
    })
    .sort((a, b) => String(a.flightCode || 'zz').localeCompare(String(b.flightCode || 'zz'))
      || String(a.traveler.name).localeCompare(String(b.traveler.name)));
}

/** Per-stage counts for a set of rows, plus the handful of totals both screens show. */
function tally(rows) {
  const stages = Object.fromEntries(STAGE_IDS.map((id) => [id, 0]));
  let unmapped = 0;
  let airlineOnlyVerified = 0;
  for (const r of rows) {
    stages[r.stage]++;
    if (!r.mapped) unmapped++;
    if (r.verifiedSource === 'airline_only') airlineOnlyVerified++;
  }
  return {
    travelers: rows.length,
    verified: stages.verified,
    pending: rows.length - stages.verified,
    bags: rows.reduce((n, r) => n + r.bags, 0),
    unmapped,
    airlineOnlyVerified,
    stages,
  };
}

/* ───────────────────────── groupings ───────────────────────── */

/**
 * Flight-wise: one group per flight, in cut-off order (a traveler whose flight is unknown lands in
 * a "No flight" group — their airline record names a flight Rabel does not have).
 * @param {object} state @param {object} user @param {object} [filters] see collectionRows
 */
export function byFlight(state, user, filters = {}) {
  const rows = collectionRows(state, user, filters);
  const groups = new Map();
  for (const r of rows) {
    const key = r.flight?.id || '__none__';
    if (!groups.has(key)) {
      groups.set(key, { key, flight: r.flight, label: r.flight ? r.flight.code : `No flight (${r.flightCode || 'unknown'})`, route: r.flight?.route || null, cutOffAt: r.flight?.cut_off_at || null, flightStatus: r.flight?.status || null, rows: [] });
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
    flights: [...new Map(g.rows.map((r) => [r.flight?.id || '__none__', r])).values()]
      .map((r) => {
        const fr = g.rows.filter((x) => (x.flight?.id || '__none__') === (r.flight?.id || '__none__'));
        return { key: r.flight?.id || '__none__', label: r.flight ? r.flight.code : 'No flight', cutOffAt: r.flight?.cut_off_at || null, ...tally(fr) };
      })
      .sort((a, b) => String(a.cutOffAt || '9999').localeCompare(String(b.cutOffAt || '9999'))),
  })).sort((a, b) => (a.key === '__unmapped__' ? 1 : 0) - (b.key === '__unmapped__' ? 1 : 0) || String(a.label).localeCompare(String(b.label)));
}

/** The tiles above the groupings: the totals, plus where Nusuk stands. */
export function collectionSummary(state, user, filters = {}) {
  const rows = collectionRows(state, user, filters);
  return { ...tally(rows), nusuk: nusukStatus(state), flights: new Set(rows.map((r) => r.flight?.id).filter(Boolean)).size, areas: new Set(rows.map((r) => r.area?.id).filter(Boolean)).size };
}

/* ───────────────────────── the flight-data-only fallback ───────────────────────── */

function requireFallback(state, travelerId, reason) {
  if (String(reason || '').trim().length < 3) throw new ServiceError('REASON_REQUIRED', 'A reason is required to verify a traveler from the airline\'s flight data alone.');
  const t = (state.travelers || []).find((x) => x.id === travelerId);
  if (!t || t.legacy) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  if (t.data_verified) throw new ServiceError('ALREADY_VERIFIED', `${t.name} is already verified.`);
  if (!t.airline) throw new ServiceError('NO_AIRLINE_DATA', `There is no airline flight data for ${t.name} to verify from — import the airline file first.`);
  if (t.nusuk) throw new ServiceError('HAS_NUSUK', `${t.name} is in Nusuk data — match & verify instead.`);
  if (!t.flight_id) throw new ServiceError('NO_FLIGHT', `${t.name}'s airline record names flight "${t.airline.flight_code || '—'}", which Rabel does not have. Create the flight first.`);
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
    issueInternalLabel(state, bag);
    advanced++;
  }
  audit(state, ctx, { action: 'traveler.verify_flight_data_only', entity: 'Traveler', entityId: t.id, after: { flight: flight?.code ?? null, bags: advanced, verified_source: 'airline_only' }, note: String(reason).trim() });
  notify(state, {
    role: ROLE.OPS_MANAGER, severity: 'warning',
    title: `Verified from flight data only: ${t.name}`,
    body: `${flight?.code || 'no flight'} · no Nusuk record (${nusuk.note}). Reason: ${String(reason).trim()}`,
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
