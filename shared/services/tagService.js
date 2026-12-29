/**
 * tagService — airline tag (LPN) import / assign / release / void and the list of problem scans.
 *
 * The airline tag is the ONLY tag on a bag, scanned ONCE — by Check-in at the residence; every later hand-off scans the truck and
 * matches the count (docs/checkin-only-tag-scan-plan.md). Check In cannot create IATA tags: the airline
 * supplies them. Pressing "Match & verify" tags the bags with no manual step (`tagVerifiedTraveler`): the airline feed
 * issues one number per bag, which is imported, assigned to the traveler + flight and RELEASED to check-in staff. A tag
 * list can still be imported from CSV (`importTagBatch`, same validation) — it just has no screen. An airline with no tags
 * to give leaves the bags waiting at "Data Verified" until it has (`waitingForTag`).
 */
import { assertCan } from '../rbac.js';
import { integrations } from '../integrations/index.js';
import { advanceBag, retagRebooked } from './bagService.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';
import { validateLpn } from '../tags/validateLpn.js';
import { parseCsv } from '../tags/csv.js';
import { flightLabel, parseFlightDate } from '../flight.js';

const pad = (n, w) => String(n).padStart(w, '0');
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * A flight by its id, or by its code ("SV 1821") when that names one departure only. A code that flies on several
 * dates needs the date too; without it the answer is null, never a guess.
 * @param {any} state @param {string} flightRef @param {string|null} [date] `YYYY-MM-DD`
 */
export function findFlight(state, flightRef, date = null) {
  const r = norm(flightRef);
  const byId = state.flights.find((f) => norm(f.id) === r);
  if (byId) return byId;
  const all = state.flights.filter((f) => norm(f.code) === r && (!date || f.flight_date === date));
  return all.length === 1 ? all[0] : null;
}

/**
 * Import an airline tag list (CSV text or pre-parsed rows). Every row is validated; rejected rows are
 * returned with a reason and stored on the TagImportBatch.
 * CSV columns: booking_ref, flight (code or id), lpn; flight_date when the code flies on more than one date
 * @param {any} state
 * @param {{ source?: 'Airline DCS'|'Airline documents'|'SGS'|'Manual', fileName?: string, csv?: string, rows?: {line?:number, cells:Record<string,string>}[] }} input
 * @param {{ user: any, now?: any }} ctx
 */
export function importTagBatch(state, input, ctx) {
  assertCan(ctx.user, 'tag:import');
  const parsed = input.rows ? { header: ['booking_ref', 'flight', 'lpn'], rows: input.rows } : parseCsv(input.csv || '');
  if (!parsed.rows.length) throw new ServiceError('EMPTY_FILE', 'The file has no rows.');
  if (!parsed.header.includes('lpn') || !parsed.header.includes('flight')) {
    throw new ServiceError('BAD_HEADER', 'The file must have the columns: booking_ref, flight, lpn.');
  }
  const batchId = `TIB-${pad(nextCounter(state, 'tagBatch'), 4)}`;
  const flightIds = state.flights.map((f) => f.id);
  const rejected = [];
  let ok = 0;
  const touchedFlights = new Set();

  for (const { line, cells } of parsed.rows) {
    const flight = findFlight(state, cells.flight, parseFlightDate(cells.flight_date) || null);
    const airline = flight ? state.airlines.find((a) => a.code === flight.airline_code) : null;
    const verdict = validateLpn(cells.lpn, { mode: 'import', airline, tags: state.bagTags, flightIds, flightId: flight?.id });
    if (!verdict.ok) {
      rejected.push({ line: line ?? null, booking_ref: cells.booking_ref || null, flight: cells.flight || null, lpn: cells.lpn || '', reason: verdict.message, code: verdict.code });
      continue;
    }
    const traveler = cells.booking_ref
      ? state.travelers.find((t) => norm(t.booking_ref) === norm(cells.booking_ref) && t.flight_id === flight.id)
      : null;
    state.bagTags.push({
      id: `BTAG-${pad(nextCounter(state, 'bagTag'), 6)}`, bag_id: null, tag_type: 'IATA_LPN', lpn: verdict.lpn, tag_no: null,
      issuer_code: verdict.issuer_code, serial: verdict.serial, source: input.source || 'Airline DCS', airline_code: airline.code,
      flight_id: flight.id, traveler_id: traveler?.id ?? null, booking_ref: cells.booking_ref || null, collection_area_id: null,
      status: 'Imported', void_reason: null, batch_id: batchId,
    });
    touchedFlights.add(flight.id);
    ok++;
  }
  for (const fid of touchedFlights) state.flights.find((f) => f.id === fid).no_airline_tag = false;

  const batch = {
    id: batchId, source: input.source || 'Airline DCS', file_name: input.fileName || 'tags.csv', rows_ok: ok, rows_rejected: rejected.length,
    rejected_rows: rejected, imported_by: ctx.user.id, status: ok ? (rejected.length ? 'Partial' : 'Completed') : 'Rejected', at: nowIso(ctx),
  };
  state.tagImportBatches.push(batch);
  audit(state, ctx, { action: 'tag.import', entity: 'TagImportBatch', entityId: batchId, after: { ok, rejected: rejected.length, file: batch.file_name } });
  return batch;
}

/** Bags of a flight that Backend can tag: Data Verified, no airline tag yet. */
function untaggedBags(state, flightId) {
  return state.bags.filter((b) => b.flight_id === flightId && b.status === 'Data Verified' && !b.airline_tag_no && !b.withdrawn);
}

/**
 * Auto-assign imported LPNs to the declared (Data Verified) bags of a flight.
 * A tag pre-bound to a traveler (via booking_ref) goes to that traveler's bags first.
 * @returns {{ assigned: number, shortage: number }}
 */
export function assignTags(state, flightId, ctx) {
  assertCan(ctx.user, 'tag:assign');
  const flight = findFlight(state, flightId);
  if (!flight) throw new ServiceError('FLIGHT_NOT_FOUND', 'Flight not found.');
  const bags = untaggedBags(state, flight.id).sort((a, b) => String(a.traveler_id).localeCompare(String(b.traveler_id)) || a.id.localeCompare(b.id));
  const pool = () => state.bagTags.filter((t) => t.tag_type === 'IATA_LPN' && t.flight_id === flight.id && t.status === 'Imported' && !t.bag_id);
  let assigned = 0;
  for (const bag of bags) {
    const free = pool();
    const tag = free.find((t) => t.traveler_id === bag.traveler_id) || free.find((t) => !t.traveler_id);
    if (!tag) continue;
    tag.bag_id = bag.id;
    tag.traveler_id = bag.traveler_id;
    tag.collection_area_id = bag.collection_area_id ?? null;
    tag.status = 'Assigned';
    bag.airline_tag_no = tag.lpn; // STRING, leading zeros kept
    assigned++;
  }
  audit(state, ctx, { action: 'tag.assign', entity: 'Flight', entityId: flight.id, after: { assigned, shortage: bags.length - assigned } });
  return { assigned, shortage: bags.length - assigned };
}

/** Release assigned tags to check-in staff: bags Data Verified → Tag Assigned. @returns {{released:number}} */
export function releaseTags(state, flightId, ctx) {
  assertCan(ctx.user, 'tag:release');
  const flight = findFlight(state, flightId);
  if (!flight) throw new ServiceError('FLIGHT_NOT_FOUND', 'Flight not found.');
  let released = 0;
  for (const tag of state.bagTags.filter((t) => t.tag_type === 'IATA_LPN' && t.flight_id === flight.id && t.status === 'Assigned')) {
    const bag = state.bags.find((b) => b.id === tag.bag_id);
    if (!bag || bag.status !== 'Data Verified') continue;
    advanceBag(state, bag.id, 'Tag Assigned', { user: ctx.user, now: ctx.now, note: `Airline tag ${tag.lpn} released` });
    tag.status = 'Released';
    released++;
  }
  audit(state, ctx, { action: 'tag.release', entity: 'Flight', entityId: flight.id, after: { released } });
  return { released };
}

/** The airline could not tag these bags: the flight is flagged "No airline tag" and Ops told (once per flight). */
function flagNoAirlineTag(state, flight, ctx) {
  flight.no_airline_tag = true;
  const title = `No airline tags for ${flightLabel(flight)}`;
  if (!state.notifications.some((n) => n.title === title)) {
    notify(state, { role: 'ops_manager', title, body: 'Its bags wait at Data Verified until the airline\'s documents file brings their tags. Please follow up with the airline.', severity: 'warning', link: null }, ctx);
  }
}

/** Ask the airline feed for one tag per booking ref and store them as an Imported batch (same validation as a CSV import). */
function requestAirlineTags(state, flight, bookingRefs, ctx) {
  const rows = integrations().airlineFeed.issueTags(state, flight, bookingRefs)
    .map((r, i) => ({ line: i + 1, cells: { booking_ref: r.booking_ref || '', flight: flight.id, lpn: r.lpn } }));
  return importTagBatch(state, { source: 'Airline DCS', fileName: `${flightLabel(flight)} airline feed`, rows }, ctx);
}

/**
 * Tag a verified traveler's bags with no manual step — called by Match & verify. The airline's tag is requested from the
 * airline feed, assigned to the bag and released, so the bag becomes Tag Assigned and check-in can scan it. A bag the
 * airline has no tag for stays "Data Verified": the flight is flagged and Ops is told.
 * @returns {{ mode: 'airline'|'waiting'|'none', tagged: number, waiting: number }} `waiting` = bags the airline could not tag
 */
export function tagVerifiedTraveler(state, travelerId, ctx) {
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  if (!t.data_verified) throw new ServiceError('NOT_VERIFIED', 'Verify the traveler’s data first.');
  const flight = state.flights.find((f) => f.id === t.flight_id);
  const bags = flight ? untaggedBags(state, flight.id).filter((b) => b.traveler_id === t.id) : [];
  if (!bags.length) return { mode: 'none', tagged: 0, waiting: 0 };

  if (integrations().airlineFeed.canIssueTags(state, flight)) {
    const have = state.bagTags.filter((x) => x.tag_type === 'IATA_LPN' && x.flight_id === flight.id && x.status === 'Imported' && !x.bag_id && x.traveler_id === t.id).length;
    if (bags.length > have) requestAirlineTags(state, flight, Array(bags.length - have).fill(t.booking_ref), ctx);
  }
  assignTags(state, flight.id, ctx);
  releaseTags(state, flight.id, ctx);
  const tagged = bags.filter((b) => b.status === 'Tag Assigned' && b.airline_tag_no).length;
  const waiting = bags.length - tagged;
  if (waiting) flagNoAirlineTag(state, flight, ctx);
  return { mode: waiting ? 'waiting' : 'airline', tagged, waiting };
}

/**
 * Damaged tag: void the old LPN and release a replacement — a spare from the SAME batch when one is left,
 * otherwise a fresh tag requested from the airline feed.
 */
export function voidAndReplace(state, tagId, reason, ctx) {
  assertCan(ctx.user, 'tag:void');
  if (!reason?.trim()) throw new ServiceError('REASON_REQUIRED', 'A reason is required to void a tag.');
  const tag = state.bagTags.find((t) => t.id === tagId && t.tag_type === 'IATA_LPN');
  if (!tag) throw new ServiceError('NOT_FOUND', 'Tag not found.');
  if (tag.status === 'Void') throw new ServiceError('ALREADY_VOID', 'Tag is already void.');
  if (tag.status === 'Unused') throw new ServiceError('TAG_UNUSED', 'This tag was left unused, so no bag needs a replacement. Mark it returned instead.');
  const bag = state.bags.find((b) => b.id === tag.bag_id) || null;
  const free = (t) => t.tag_type === 'IATA_LPN' && t.flight_id === tag.flight_id && t.status === 'Imported' && !t.bag_id;
  let spare = state.bagTags.find((t) => free(t) && t.batch_id === tag.batch_id)
    || state.bagTags.find((t) => free(t) && t.traveler_id && t.traveler_id === tag.traveler_id);
  tag.status = 'Void';
  tag.void_reason = reason.trim();
  audit(state, ctx, { action: 'tag.void', entity: 'BagTag', entityId: tag.id, before: { lpn: tag.lpn }, note: tag.void_reason });
  const flight = state.flights.find((f) => f.id === tag.flight_id);
  if (!spare && flight && integrations().airlineFeed.canIssueTags(state, flight)) {
    const ref = tag.booking_ref || state.travelers.find((x) => x.id === tag.traveler_id)?.booking_ref || '';
    const batch = requestAirlineTags(state, flight, [ref], ctx);
    spare = state.bagTags.find((t) => t.batch_id === batch.id && !t.bag_id) || undefined;
  }
  if (!spare) {
    state.exceptions.push({ id: `EXC-${pad(nextCounter(state, 'exception'), 6)}`, type: 'Damaged Tag', severity: 'Medium', status: 'Open', flight_id: tag.flight_id, bag_id: bag?.id ?? null, notes: `Tag ${tag.lpn} voided; the airline could not supply a replacement.`, time: nowIso(ctx) });
    throw new ServiceError('NO_SPARE', 'Tag voided, but the airline could not supply a replacement. Try again, or ask the airline.', { persist: true });
  }
  spare.bag_id = bag?.id ?? null;
  spare.traveler_id = tag.traveler_id;
  spare.collection_area_id = tag.collection_area_id ?? null;
  spare.status = 'Released';
  if (bag) { bag.airline_tag_no = spare.lpn; bag.tag_verified = false; }
  audit(state, ctx, { action: 'tag.replace', entity: 'BagTag', entityId: spare.id, after: { lpn: spare.lpn, replaces: tag.lpn } });
  // close the check-in staff's replacement request(s) for this tag
  for (const e of state.exceptions.filter((x) => x.type === 'Damaged Tag' && x.status === 'Open' && x.tag_id === tag.id)) {
    e.status = 'Resolved';
    e.resolved_at = nowIso(ctx);
    e.resolution_notes = `Replaced by ${spare.lpn}`;
  }
  return { voided: tag, replacement: spare };
}

/**
 * One row per bag that has an airline tag: the tag and where the bag is now. What the Backend Tags page lists.
 * @param {any} state @param {{ flightId?: string|null }} [opts]
 */
export function taggedBags(state, { flightId = null } = {}) {
  const rows = [];
  for (const bag of state.bags.filter((b) => b.airline_tag_no && !b.legacy && !b.withdrawn && (!flightId || b.flight_id === flightId))) {
    const traveler = state.travelers.find((t) => t.id === bag.traveler_id) || null;
    const flight = state.flights.find((f) => f.id === bag.flight_id) || null;
    const mine = state.bags.filter((b) => b.traveler_id === bag.traveler_id && !b.withdrawn).sort((a, b) => a.id.localeCompare(b.id));
    rows.push({ bag, traveler, flight, bag_no: mine.findIndex((b) => b.id === bag.id) + 1, airline_tag_no: bag.airline_tag_no });
  }
  return rows.sort((a, b) => (a.flight?.code || '').localeCompare(b.flight?.code || '') || (a.traveler?.name || '').localeCompare(b.traveler?.name || '') || a.bag.id.localeCompare(b.bag.id));
}

/**
 * Tags left over at the door (the traveler brought fewer bags) that Backend has not got back yet, oldest first.
 * `inProgress` = the collector is still at the door, so a re-count may bring the bag, and its tag, back.
 */
export function unusedTagsToReturn(state) {
  return state.bagTags.filter((x) => x.status === 'Unused' && !x.returned_at)
    .sort((a, b) => String(a.unused_at || '').localeCompare(String(b.unused_at || '')) || a.lpn.localeCompare(b.lpn))
    .map((tag) => ({
      tag,
      traveler: state.travelers.find((t) => t.id === tag.traveler_id) || null,
      flight: state.flights.find((f) => f.id === tag.flight_id) || null,
      collector: state.users.find((u) => u.id === tag.unused_by) || null,
      inProgress: state.collectionAssignments.find((a) => a.id === tag.unused_assignment_id)?.status === 'Arrived',
    }));
}

/** Backend has the left-over tag in hand. It stays Unused, so it can never be scanned onto a bag. */
export function returnUnusedTag(state, tagId, ctx) {
  assertCan(ctx.user, 'tag:void');
  const tag = state.bagTags.find((x) => x.id === tagId);
  if (!tag) throw new ServiceError('NOT_FOUND', 'Tag not found.');
  if (tag.status !== 'Unused') throw new ServiceError('INVALID_STATE', 'Only an unused tag can be marked returned.');
  if (tag.returned_at) throw new ServiceError('ALREADY_RETURNED', 'This tag is already marked returned.');
  tag.returned_at = nowIso(ctx);
  tag.returned_by = ctx.user.id;
  audit(state, ctx, { action: 'tag.returned', entity: 'BagTag', entityId: tag.id, after: { lpn: tag.lpn } });
  return tag;
}

/** Verified travelers with bags the airline could not tag yet. Backend issues them once it can. */
export function waitingForTag(state) {
  const rows = [];
  for (const t of state.travelers.filter((x) => x.data_verified && !x.legacy)) {
    const bags = state.bags.filter((b) => b.traveler_id === t.id && b.status === 'Data Verified' && !b.airline_tag_no && !b.withdrawn && !b.legacy);
    if (bags.length) rows.push({ traveler: t, bags, flight: state.flights.find((f) => f.id === t.flight_id) });
  }
  return rows;
}

/**
 * Scans that did not go through — invalid format, duplicate, wrong flight, not released, unknown — newest first.
 * Shown at the bottom of the Backend Tags page when there are any.
 * @param {any} state @param {{ limit?: number }} [opts]
 */
export function problemScans(state, { limit = 50 } = {}) {
  return state.scanEvents.filter((e) => e.result !== 'OK').slice(-limit).reverse()
    .map((e) => ({ at: e.at, raw_value: e.raw_value, result: e.result, step: e.step || '' }));
}

/** Travelers (data already verified) who have declared bags still waiting for a tag — e.g. extra bags requested at the residence. */
export function extraBagRequests(state) {
  const rows = [];
  for (const t of state.travelers.filter((x) => x.data_verified && !x.legacy)) {
    const bags = state.bags.filter((b) => b.traveler_id === t.id && b.status === 'Declared' && !b.withdrawn && !b.legacy);
    if (bags.length) rows.push({ traveler: t, bags, flight: state.flights.find((f) => f.id === t.flight_id) });
  }
  return rows;
}

/**
 * Bags Ops has rebooked onto another flight that still carry the OLD flight's tag, grouped by traveler.
 * This is Backend's queue: each needs a NEW tag before the warehouse can release it to loading.
 * @returns {{ traveler: any, bags: any[], flight: any, fromFlight: any }[]}
 */
export function rebookedAwaitingTag(state) {
  const rows = [];
  for (const t of state.travelers.filter((x) => !x.legacy)) {
    const bags = state.bags.filter((b) => b.traveler_id === t.id && b.status === 'Rebooked' && !b.legacy);
    if (!bags.length) continue;
    const flight = state.flights.find((f) => f.id === bags[0].flight_id) || null;
    const fromFlight = state.flights.find((f) => f.id === bags[0].previous_flight_id) || null;
    rows.push({ traveler: t, bags, flight, fromFlight });
  }
  return rows;
}

/**
 * Backend answers a rebooking: every `Rebooked` bag of the traveler gets a NEW airline tag for the flight it now
 * belongs to (requested from the airline feed; a bag the airline cannot tag stays `Rebooked` and Ops is told), the
 * old tags are voided, and the bag re-enters the line at "Tag Assigned" through `bagService.retagRebooked`. The warehouse then releases it back onto the line.
 * @returns {{ issued: number, waiting: number }} `waiting` = bags the airline could not tag yet (still `Rebooked`)
 */
export function issueRebookTags(state, travelerId, ctx) {
  assertCan(ctx.user, 'tag:assign');
  assertCan(ctx.user, 'tag:release');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const bags = state.bags.filter((b) => b.traveler_id === t.id && b.status === 'Rebooked' && !b.legacy);
  if (!bags.length) throw new ServiceError('NOTHING_TO_TAG', 'This traveler has no rebooked bag waiting for a new tag.');
  let issued = 0;
  let waiting = 0;
  for (const flightId of [...new Set(bags.map((b) => b.flight_id))]) {
    const flight = state.flights.find((f) => f.id === flightId);
    if (!flight) throw new ServiceError('FLIGHT_NOT_FOUND', 'The flight these bags were rebooked to no longer exists.');
    const group = bags.filter((b) => b.flight_id === flight.id);
    const feedOk = integrations().airlineFeed.canIssueTags(state, flight);
    const freeTags = () => state.bagTags.filter((x) => x.tag_type === 'IATA_LPN' && x.flight_id === flight.id && x.status === 'Imported' && !x.bag_id);
    if (feedOk) {
      const free = freeTags().filter((x) => x.traveler_id === t.id || !x.traveler_id).length;
      if (group.length > free) requestAirlineTags(state, flight, Array(group.length - free).fill(t.booking_ref), ctx);
    }
    for (const bag of group) {
      const free = freeTags();
      const lpnTag = free.find((x) => x.traveler_id === t.id) || free.find((x) => !x.traveler_id) || null;
      if (!lpnTag) { waiting++; continue; }
      for (const old of state.bagTags.filter((x) => x.bag_id === bag.id && x.status !== 'Void')) { old.status = 'Void'; old.void_reason = 'Flight rebooked — new tag issued'; }
      retagRebooked(state, bag.id, { airlineTagNo: lpnTag.lpn }, { user: ctx.user, now: ctx.now, note: `New airline tag ${lpnTag.lpn} for ${flightLabel(flight)}` });
      Object.assign(lpnTag, { bag_id: bag.id, traveler_id: t.id, collection_area_id: bag.collection_area_id ?? null, status: 'Released' });
      issued++;
    }
    if (waiting) flagNoAirlineTag(state, flight, ctx);
  }
  if (issued) notify(state, { role: 'warehouse_manager', title: `${issued} rebooked bag(s) re-tagged`, body: `${t.name}'s bag(s) have a new tag and can be released back onto the line.`, severity: 'info' }, ctx);
  audit(state, ctx, { action: 'tag.rebook_retag', entity: 'Traveler', entityId: t.id, after: { issued, waiting } });
  return { issued, waiting };
}

/**
 * Backend answers an extra-bag tag request: Declared → Data Verified, then the airline's tag (from the pool, else
 * requested from the airline feed), released → Tag Assigned.
 * @returns {{ issued: number, waiting: number }}
 */
export function issueExtraBagTags(state, travelerId, ctx) {
  assertCan(ctx.user, 'tag:assign');
  assertCan(ctx.user, 'tag:release');
  const t = state.travelers.find((x) => x.id === travelerId);
  if (!t) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  if (!t.data_verified) throw new ServiceError('NOT_VERIFIED', 'Verify the traveler’s data first.');
  const extraBags = state.bags.filter((b) => b.traveler_id === t.id && b.status === 'Declared' && !b.withdrawn && !b.legacy);
  for (const bag of extraBags) advanceBag(state, bag.id, 'Data Verified', { user: ctx.user, now: ctx.now, note: 'Extra bag requested at the residence' });
  tagVerifiedTraveler(state, t.id, ctx);
  const issued = extraBags.filter((b) => b.airline_tag_no).length;
  const waiting = extraBags.length - issued;
  audit(state, ctx, { action: 'tag.extra_bag', entity: 'Traveler', entityId: t.id, after: { issued, waiting } });
  return { issued, waiting };
}
