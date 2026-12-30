/**
 * securityCheckService — prohibited items found while screening (docs/prohibited-items-plan.md). The only place that
 * writes `bag.security_check` and `state.prohibitedItems`.
 *
 *   scanBagForCheck (which bag is it?) → setAside → addItem → removeItem (each item, saying where it went) → clearBag (→ Screened)
 *   refuseBag (may not travel → Refused at Screening) → returnRefused or handToAuthorities
 *   itemRecords / itemLedger   every record, searchable by tag; giveBack   a stored item leaves the store
 *
 * "Set aside" is no bag status: it is worked out by `securityBlock`, which `advanceBag` also asks. The bag's tag is
 * scanned before an item is recorded (owner's request): the one bag-tag scan outside Check-in. It only says which bag
 * it is, never moves it. A tag that cannot be read is typed or picked, and logged as MANUAL. Ops sees every scan.
 * A record is never deleted: a wrong one is marked "Recorded by mistake" and stays.
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { ITEM_OUTCOMES, LEFT_BEHIND_STATUSES, ROLE, SIDE_STATUSES, WINDOW } from '../constants.js';
import { itemsOf, isSetAside, securityBlock } from '../securityBlock.js';
import { withdrawVoucher } from '../transportVoucher.js';
import { windowFor } from '../time/window.js';
import { advanceBag, refuseAtScreening, returnToTraveler, tagOf } from './bagService.js';
import { itemTypes } from './itemTypeService.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { integrations } from '../integrations/index.js';
import { ServiceError } from './errors.js';
import { flightLabel } from '../flight.js';
import { recordScan } from './scanService.js';
import { validateLpn } from '../tags/validateLpn.js';

/** Bags still inside the warehouse: here a problem can be found, or found out about late. */
const HERE = ['Received at Warehouse', 'Screened', 'Loaded to Airport Truck'];
/** Before the airport truck: where a problem is normally found. */
const CHECKABLE = ['Received at Warehouse', 'Screened'];
/** The ScanEvent step of the bag tag scanned before an item is recorded. */
export const BAG_SCAN_STEP = 'WAREHOUSE_SECURITY_TAG';
const text = (v) => String(v ?? '').trim();
const flightOf = (state, bag) => (state.flights || []).find((f) => f.id === bag.flight_id) || null;

function findBag(state, bagId, ctx) {
  const bag = (state.bags || []).find((b) => b.id === bagId);
  if (!bag) throw new ServiceError('NOT_FOUND', `Bag ${bagId} not found.`);
  assertCan(ctx.user, 'security:check', bag);
  return bag;
}

/** The bag, only when it is set aside and still here. */
function setAsideBag(state, bagId, ctx) {
  const bag = findBag(state, bagId, ctx);
  if (!isSetAside(state, bag)) throw new ServiceError('NOT_SET_ASIDE', `${tagOf(bag)} is not set aside. Use “Problem found” first.`);
  if (!HERE.includes(bag.status)) throw new ServiceError('INVALID_STATE', `${tagOf(bag)} is "${bag.status}".`);
  return bag;
}

function findItem(state, itemId, ctx) {
  const item = (state.prohibitedItems || []).find((i) => i.id === itemId);
  if (!item) throw new ServiceError('NOT_FOUND', `Record ${itemId} not found.`);
  return { item, bag: setAsideBag(state, item.bag_id, ctx) };
}

/** @param {any} bag @param {any} ctx @param {string} [since] the first item this check covers, when it was found before the check */
function openCheck(bag, ctx, since) {
  const { previous = [], ...last } = bag.security_check || {};
  bag.security_check = {
    status: 'Open', opened_by: ctx.user?.id ?? null, opened_at: nowIso(ctx), since: since || nowIso(ctx), closed_by: null, closed_at: null, result: null,
    note: null, witness: null, weight_after_kg: null, previous: last.status ? [...previous, last] : previous,
  };
}

/**
 * What stops this bag from being cleared, in words; null = it can be. Only the Warehouse Manager's own work: every
 * item out of the bag. Nothing waits for Ops (owner's request) — Ops is told, and sees the records, but approves nothing.
 */
function notReady(state, items) {
  const inside = items.filter((i) => i.status === 'Found');
  if (inside.length) return `Not removed yet: ${inside.map((i) => i.type).join(', ')}.`;
  return null;
}

/* ───────────────────────── read ───────────────────────── */

function rowOf(state, bag) {
  const all = itemsOf(state, bag.id);
  // an earlier check's items are finished; they stay in the records, not in the work of this one
  const since = bag.security_check?.since || '';
  const items = all.filter((i) => i.status === 'Found' || i.found_at >= since);
  const live = items.filter((i) => i.status !== 'Recorded by mistake');
  const flight = flightOf(state, bag);
  return {
    scan: scanOf(state, bag), bag, flight, traveler: (state.travelers || []).find((t) => t.id === bag.traveler_id) || null, check: bag.security_check || null,
    items, live, removed: live.filter((i) => i.status === 'Removed').length, setAside: isSetAside(state, bag),
    blocked: bag.security_check?.status === 'Refused' ? 'This bag was refused. Take it out and refuse it again.' : notReady(state, items),
    /** refused, and still in our hands */
    refused: isWaitingForOwner(bag), noReturn: noReturn(state, items),
    /** the last moment an airport truck can leave for this flight */
    leaveBy: flight?.cut_off_at ? new Date(windowFor(flight.cut_off_at).drive.start).getTime() : null,
  };
}

/** Refused and still here: nobody has taken the bag yet. */
const isWaitingForOwner = (bag) => bag.status === SIDE_STATUSES.REFUSED && !bag.security_check?.handed_at;

/** Why a refused bag may not go back to its traveler, or null. */
function noReturn(state, items) {
  if (items.some((i) => i.dangerous && i.status === 'Found')) return 'A dangerous item is still in the bag. Only the authorities may take it.';
  return null;
}

/** One bag's check, or null when it is not in my warehouse. */
export function bagCheck(state, user, bagId) {
  assertCan(user, 'security:check');
  const bag = scopeFilter(user, 'bags', state.bags).find((b) => b.id === bagId);
  return bag ? rowOf(state, bag) : null;
}

/** Bags set aside in my warehouse, the least time left first. A cancelled flight's bags are in Holding instead. */
export function setAsideQueue(state, user) {
  assertCan(user, 'security:check');
  return asideRows(state, user);
}

const asideRows = (state, user) => scopeFilter(user, 'bags', state.bags)
  .filter((b) => HERE.includes(b.status) && isSetAside(state, b) && flightOf(state, b)?.status !== 'Cancelled')
  .map((b) => rowOf(state, b))
  .sort((a, b) => (a.leaveBy ?? Infinity) - (b.leaveBy ?? Infinity) || a.bag.id.localeCompare(b.bag.id));

/**
 * Bags here that a prohibited item can be recorded against: received or screened, not yet on a truck, flight not cancelled.
 * Set-aside ones included (another item may be found). For "Record prohibited item", when the tag cannot be scanned.
 */
export function checkableBags(state, user) {
  assertCan(user, 'security:check');
  return scopeFilter(user, 'bags', state.bags)
    .filter((b) => CHECKABLE.includes(b.status) && !b.legacy && flightOf(state, b)?.status !== 'Cancelled')
    .map((b) => ({ bag: b, traveler: (state.travelers || []).find((t) => t.id === b.traveler_id) || null, flight: flightOf(state, b), setAside: isSetAside(state, b) }))
    .sort((a, b) => String(a.bag.airline_tag_no || a.bag.id).localeCompare(String(b.bag.airline_tag_no || b.bag.id)));
}

/**
 * How long a set-aside bag still has: whole minutes until the last truck leaves, and `soon` (Ops is told) or `late`.
 * @param {{ leaveBy: number|null }} row @param {number} now @returns {{ minutes: number|null, level: 'soon'|'late'|null }}
 */
export function timeLeft(row, now) {
  if (!row.leaveBy) return { minutes: null, level: null };
  const minutes = Math.floor((row.leaveBy - now) / 60e3);
  return { minutes, level: minutes < 0 ? 'late' : minutes <= WINDOW.setAsideWarnMin ? 'soon' : null };
}

/** Set-aside bags whose last truck leaves within 30 minutes, or has left. For the Ops home page and `warnLate`. */
export function lateSetAside(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'security:read');
  return asideRows(state, user).filter((r) => r.flight?.status !== 'Completed' && timeLeft(r, now).level);
}

/** Refused bags waiting in my warehouse for their traveler or the authorities, the longest-waiting first. */
export function refusedBags(state, user) {
  assertCan(user, 'security:check');
  return scopeFilter(user, 'bags', state.bags).filter(isWaitingForOwner).map((b) => rowOf(state, b))
    .sort((a, b) => a.check.closed_at.localeCompare(b.check.closed_at));
}

/** An item waiting in the store for its owner. Nothing removes one by itself, however long it has been there. */
export const isInStore = (i) => i.status === 'Removed' && i.outcome === ITEM_OUTCOMES[0] && !i.returned_at;

/** Where an item is, or went, in one line. */
export function whereIsIt(i) {
  if (i.status === 'Recorded by mistake') return `Recorded by mistake: ${i.mistake_reason}`;
  if (i.status === 'Found') return 'Still in the bag';
  if (i.returned_at) return `Given back to ${i.returned_to}`;
  return `${i.outcome}: ${i.place || i.given_to || i.note || `${i.officer}, ref. ${i.reference}`}`;
}

/**
 * Every record this person may see, newest first; with `inStore`, only what is in the store, the longest-stored first.
 * `query` is a tag number (or part of it), a traveler's name or a record number. A bag whose tag was replaced is found by both.
 * @param {any} state @param {any} user @param {{ query?: string, flightId?: string, type?: string, inStore?: boolean }} [filters]
 */
export function itemRecords(state, user, { query = '', flightId = '', type = '', inStore = false } = {}) {
  assertCan(user, 'security:read');
  const q = text(query).toUpperCase();
  const by = (list) => new Map((list || []).map((x) => [x.id, x]));
  const [bags, travelers, flights] = [by(state.bags), by(state.travelers), by(state.flights)];
  return scopeFilter(user, 'prohibitedItems', state.prohibitedItems)
    .map((item) => ({ item, bag: bags.get(item.bag_id) || null, traveler: travelers.get(item.traveler_id) || null, flight: flights.get(item.flight_id) || null }))
    .filter((r) => (!flightId || r.item.flight_id === flightId) && (!type || r.item.type === type) && (!inStore || isInStore(r.item))
      && (!q || [r.item.airline_tag_no, r.bag?.airline_tag_no, r.item.id, r.traveler?.name].some((v) => String(v || '').toUpperCase().includes(q))))
    .sort((a, b) => (inStore ? a.item.removed_at.localeCompare(b.item.removed_at) : b.item.found_at.localeCompare(a.item.found_at) || b.item.id.localeCompare(a.item.id)));
}

export const ITEM_COLUMNS = Object.freeze(['id', 'airline_tag_no', 'current_tag_no', 'bag_id', 'traveler', 'nusuk_id', 'flight', 'flight_date', 'type', 'dangerous', 'description', 'quantity',
  'status', 'outcome', 'place', 'given_to', 'officer', 'reference', 'note', 'found_at', 'found_by', 'bag_scanned_at', 'bag_scan_method', 'bag_scanned_by', 'removed_at', 'removed_by', 'witness', 'photos', 'returned_to', 'returned_at', 'returned_by', 'mistake_reason']);

/** The same records as flat rows, ready for CSV. */
export function itemLedger(state, user, filters = {}) {
  return itemRecords(state, user, filters).map(({ item, bag, traveler, flight }) => ({
    ...item, bag_scanned_at: item.bag_scan?.at || '', bag_scan_method: item.bag_scan?.method || '', bag_scanned_by: item.bag_scan?.by || '', photos: String(item.photos?.length || 0), dangerous: item.dangerous ? 'yes' : 'no', current_tag_no: bag?.airline_tag_no || '', traveler: traveler?.name || '', nusuk_id: traveler?.nusuk_id || '', flight: flight?.code || '', flight_date: flight?.flight_date || '',
  }));
}

/** What the traveler is shown for a bag: normal items taken out in a finished check. Never while a check is open, never a dangerous item. */
export function takenFrom(state, bag) {
  const open = isSetAside(state, bag) && bag.security_check?.status !== 'Refused' ? bag.security_check?.since || '' : null;
  return itemsOf(state, bag.id).filter((i) => i.status === 'Removed' && !i.dangerous && (open === null || i.found_at < open));
}

/** A dangerous item was recorded in this bag: what the traveler is told is for Ops to decide. */
const isDangerous = (state, bag) => itemsOf(state, bag.id).some((i) => i.dangerous && i.status !== 'Recorded by mistake');

/** The status a traveler sees. A bag refused over a dangerous item keeps showing its last normal one. */
export function shownStatus(state, bag) {
  return bag.status === SIDE_STATUSES.REFUSED && isDangerous(state, bag) ? bag.security_check?.refused_from || bag.status : bag.status;
}

/* ───────────────────────── which bag is it? ───────────────────────── */

/** The accepted scan this bag's present check stands on: the newest since its last finished check, or null. */
export function scanOf(state, bag) {
  const { previous = [], ...now } = bag.security_check || {};
  const after = (now.status && now.status !== 'Open' ? now.closed_at : previous.at(-1)?.closed_at) || '';
  return (state.scanEvents || []).filter((e) => e.step === BAG_SCAN_STEP && e.result === 'OK' && e.bag_id === bag.id && e.at > after)
    .reduce((last, e) => (!last || e.at > last.at ? e : last), null);
}

/**
 * The first step of recording an item: scan the airline tag of the bag it was found in. Records the scan, accepted or
 * refused with the exact reason, and changes nothing on the bag.
 * @param {{ value: string, method: string, symbology?: string|null, device_id?: string }} scan
 * @param {any} ctx
 * @param {{ bagId?: string }} [expected]  `bagId`: the bag already open on the screen, any other one is refused
 * @returns {{ ok: boolean, result: string, message: string, bag: any }}
 */
export function scanBagForCheck(state, scan, ctx, expected = {}) {
  const { bagId = '' } = expected;
  assertCan(ctx.user, 'security:check');
  const value = text(scan.value);
  const mine = new Set(scopeFilter(ctx.user, 'bags', state.bags).map((b) => b.id));
  const canCheck = (b) => mine.has(b.id) && (CHECKABLE.includes(b.status) || (HERE.includes(b.status) && isSetAside(state, b)));
  const found = value ? (state.bags || []).filter((b) => !b.legacy && (b.airline_tag_no === value || (!b.airline_tag_no && b.id === value))) : [];
  const bag = found.find(canCheck) || found[0] || null;
  const refusal = () => {
    if (!bag) {
      const verdict = validateLpn(value, { mode: 'scan', tags: state.bagTags });
      if (['INVALID_FORMAT', 'VOID'].includes(verdict.code)) return [verdict.result, verdict.message];
      return ['UNKNOWN', `No bag has tag ${value}.`];
    }
    if (bagId && bag.id !== bagId) return ['WRONG_STEP', `This is bag ${value}, not the bag that is open (${tagOf(state.bags.find((b) => b.id === bagId) || { id: bagId })}).`];
    if (!mine.has(bag.id)) return ['WRONG_STEP', `Bag ${value} is not in your warehouse.`];
    if (flightOf(state, bag)?.status === 'Cancelled') return ['WRONG_STEP', `The flight of bag ${value} is cancelled. Move the bag to Holding.`];
    if (!canCheck(bag)) return ['WRONG_STEP', `Bag ${value} is "${bag.status}". A bag is checked after it is received and before it is loaded.`];
    return null;
  };
  const no = refusal();
  const result = no ? no[0] : 'OK';
  recordScan(state, {
    step: 'WAREHOUSE_SECURITY_TAG', method: scan.method, symbology: scan.symbology || undefined, device_id: scan.device_id, raw_value: value, result,
    bag_id: bag?.id, traveler_id: bag?.traveler_id, flight_id: bag?.flight_id, note: no ? no[1] : null,
  }, ctx);
  return { ok: !no, result, message: no ? no[1] : `Bag ${tagOf(bag)} found.`, bag: no ? null : bag };
}

/** How the bag was identified, in words: one wording for the warehouse and Ops. */
export const scanMethodText = (method) => (method === 'MANUAL' ? 'number typed, not scanned' : method === 'CAMERA' ? 'scanned with the camera' : 'scanned with the handheld');

/**
 * Every bag scanned for a check, newest first, with what came of it: for Ops, who must see which bag was scanned even
 * when nothing was recorded.
 * @param {any} state @param {any} user @param {{ query?: string, flightId?: string }} [filters]
 */
export function bagScans(state, user, { query = '', flightId = '' } = {}) {
  assertCan(user, 'security:read');
  const q = text(query).toUpperCase();
  const by = (list) => new Map((list || []).map((x) => [x.id, x]));
  const [bags, travelers, flights] = [by(scopeFilter(user, 'bags', state.bags)), by(state.travelers), by(state.flights)];
  return (state.scanEvents || [])
    .filter((e) => e.step === BAG_SCAN_STEP && (user.warehouse_id ? e.user_id === user.id || bags.has(e.bag_id) : true))
    .map((scan) => {
      const bag = bags.get(scan.bag_id) || null;
      const items = bag && scan.result === 'OK' ? itemsOf(state, bag.id).filter((i) => i.bag_scan?.at === scan.at && i.status !== 'Recorded by mistake') : [];
      const outcome = scan.result !== 'OK' ? `Not accepted: ${scan.note}`
        : items.length ? `Recorded: ${items.map((i) => `${i.type} × ${i.quantity}`).join(', ')}` : 'No item recorded';
      return { scan, bag, items, outcome, traveler: travelers.get(scan.traveler_id) || null, flight: flights.get(scan.flight_id) || null };
    })
    .filter((r) => (!flightId || r.scan.flight_id === flightId)
      && (!q || [r.scan.raw_value, r.bag?.airline_tag_no, r.traveler?.name, ...r.items.map((i) => i.id)].some((v) => String(v || '').toUpperCase().includes(q))))
    .sort((a, b) => b.scan.at.localeCompare(a.scan.at) || b.scan.id.localeCompare(a.scan.id));
}

/** The check an item belongs to (a bag can be checked more than once), so its outcome can be shown with it. */
export function checkOf(item, bag) {
  const { previous = [], ...now } = bag?.security_check || {};
  return [...previous, ...(now.status ? [now] : [])].filter((c) => (c.since || c.opened_at) <= item.found_at).at(-1) || null;
}

/* ───────────────────────── the work ───────────────────────── */

/** "Problem found": the bag stops here until it is cleared. Its status does not change. */
export function setAside(state, bagId, ctx) {
  const bag = findBag(state, bagId, ctx);
  if (isSetAside(state, bag)) throw new ServiceError('ALREADY_SET_ASIDE', `${tagOf(bag)} is already set aside.`);
  if (!['Received at Warehouse', 'Screened'].includes(bag.status)) throw new ServiceError('INVALID_STATE', `${tagOf(bag)} is "${bag.status}". A bag is set aside at screening, before it is on the truck.`);
  if (flightOf(state, bag)?.status === 'Cancelled') throw new ServiceError('FLIGHT_CANCELLED', 'This flight is cancelled. Move the bag to Holding.');
  openCheck(bag, ctx);
  audit(state, ctx, { action: 'security.set_aside', entity: 'Bag', entityId: bag.id, after: { airline_tag_no: bag.airline_tag_no, status: bag.status } });
  return bag;
}

/**
 * Record one kind of item found in a set-aside bag. The airline tag is copied, so the record keeps the number the bag
 * had even if the tag is replaced; so are the facts of the scan that found the bag. Ops is told of every item (a message,
 * nothing for Ops to resolve): a dangerous one as a warning, which the Warehouse Manager hands to the authorities.
 * @param {{ type?: string, description?: string, quantity?: number|string, photo?: string }} input  `photo`: optional, see addItemPhoto
 */
export function addItem(state, bagId, input, ctx) {
  const bag = setAsideBag(state, bagId, ctx);
  const { kind, quantity, description } = checkItem(state, input);
  if (bag.security_check?.status !== 'Open') openCheck(bag, ctx);

  const scan = scanOf(state, bag);
  const item = {
    id: `PRH-${String(nextCounter(state, 'prohibitedItem')).padStart(6, '0')}`, bag_id: bag.id, airline_tag_no: bag.airline_tag_no,
    traveler_id: bag.traveler_id, flight_id: bag.flight_id, warehouse_id: bag.warehouse_id, type: kind.name, dangerous: !!kind.dangerous,
    description, quantity, status: 'Found', found_by: ctx.user.id, found_at: nowIso(ctx), exception_id: null,
    outcome: null, place: null, given_to: null, officer: null, reference: null, note: null, removed_by: null, removed_at: null, witness: null, mistake_reason: null,
    photos: [], bag_scan: scan ? { at: scan.at, by: scan.user_id, method: scan.method } : null,
  };
  state.prohibitedItems = state.prohibitedItems || [];
  state.prohibitedItems.push(item);
  const owner = (state.travelers || []).find((x) => x.id === bag.traveler_id)?.name;
  const what = `${item.type} × ${quantity}${description ? ` (${description})` : ''} in bag ${tagOf(bag)}${owner ? ` of ${owner}` : ''}, ${flightLabel(flightOf(state, bag)) || 'unknown flight'}.`;
  const seen = scan ? ` Bag ${scanMethodText(scan.method)}.` : '';
  notify(state, {
    role: ROLE.OPS_MANAGER, title: `${kind.dangerous ? 'Dangerous item' : 'Prohibited item'}: ${item.type}`, link: '#/items', ...(kind.dangerous ? { severity: 'warning' } : {}),
    body: `${what}${seen} ${kind.dangerous ? 'The warehouse is handing it to the authorities.' : 'The bag is set aside until the item is removed.'}`,
  }, ctx);
  audit(state, ctx, { action: 'security.item_found', entity: 'ProhibitedItem', entityId: item.id, after: { bag_id: bag.id, airline_tag_no: item.airline_tag_no, type: item.type, quantity } });
  if (input?.photo) addItemPhoto(state, item.id, input.photo, ctx);
  return item;
}

/** The typed item, checked before anything is saved (a photo too, so a refused one leaves no record behind). */
function checkItem(state, input) {
  const kind = itemTypes(state).find((t) => t.name === input?.type && !t.hidden);
  if (!kind) throw new ServiceError('INVALID', 'Choose the type of item.');
  const quantity = Number(input?.quantity);
  if (text(input?.quantity) === '' || !Number.isInteger(quantity) || quantity < 1) throw new ServiceError('INVALID', 'Type how many were found.');
  const description = text(input?.description);
  if (!description && (kind.dangerous || kind.name === 'Other')) throw new ServiceError('INVALID', 'Describe the item.');
  if (input?.photo) checkPhoto(input.photo);
  return { kind, quantity, description };
}

/**
 * "Record prohibited item" in one step, from Monitor or Screening: the item is checked first, then the bag is set aside
 * (unless it already is) and the item recorded. A refused form changes nothing.
 * @param {{ type?: string, description?: string, quantity?: number|string, photo?: string }} input
 */
export function recordItem(state, bagId, input, ctx) {
  const bag = findBag(state, bagId, ctx);
  checkItem(state, input);
  if (!isSetAside(state, bag)) setAside(state, bag.id, ctx);
  return addItem(state, bag.id, input, ctx);
}

/** A photo is a small JPEG (the screen shrinks it first): at most this many characters of data URL, about 60 KB. */
export const MAX_PHOTO_CHARS = 80_000;
/** Photos kept per item record. They are evidence: none is ever removed. */
export const MAX_PHOTOS = 3;

/** @returns {string} the photo, when it is an image data URL small enough to keep */
export function checkPhoto(photo) {
  const data = String(photo || '');
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) throw new ServiceError('INVALID', 'That file is not a photo.');
  if (data.length > MAX_PHOTO_CHARS) throw new ServiceError('INVALID', 'The photo is too large. Take it again.');
  return data;
}

/**
 * Add a photo of the item (or of the open bag) to its record, as proof. Allowed at any time while the record stands —
 * also after the item was removed — but never on a record marked as a mistake.
 * @param {string} photo a `data:image/jpeg;base64,…` URL
 */
export function addItemPhoto(state, itemId, photo, ctx) {
  const item = (state.prohibitedItems || []).find((i) => i.id === itemId);
  if (!item) throw new ServiceError('NOT_FOUND', `Record ${itemId} not found.`);
  assertCan(ctx.user, 'security:check', item);
  if (item.status === 'Recorded by mistake') throw new ServiceError('INVALID_STATE', `${item.id} is marked as a mistake.`);
  const data = checkPhoto(photo);
  item.photos = item.photos || [];
  if (item.photos.length >= MAX_PHOTOS) throw new ServiceError('INVALID', `${item.id} already has ${MAX_PHOTOS} photos.`);
  const shot = { data, by: ctx.user.id, at: nowIso(ctx) };
  item.photos.push(shot);
  audit(state, ctx, { action: 'security.item_photo', entity: 'ProhibitedItem', entityId: item.id, after: { bag_id: item.bag_id, photos: item.photos.length } });
  return item;
}

/**
 * The item is out of the bag: say where it went, with the proof that place asks for, and a second member of staff
 * who saw it (the witness, never the person recording it).
 * @param {{ outcome?: string, place?: string, givenTo?: string, idChecked?: boolean, note?: string, officer?: string, reference?: string, witness?: string }} input
 */
export function removeItem(state, itemId, input, ctx) {
  const { item, bag } = findItem(state, itemId, ctx);
  if (item.status !== 'Found') throw new ServiceError('INVALID_STATE', `${item.id} is already "${item.status}".`);
  const outcome = input?.outcome || '';
  const [store, traveler, destroyed, authorities] = ITEM_OUTCOMES;
  if (!ITEM_OUTCOMES.includes(outcome)) throw new ServiceError('INVALID', 'Say where the item went.');
  if (item.dangerous && outcome !== authorities) throw new ServiceError('AUTHORITIES_ONLY', `${item.type} can only be handed to the authorities.`);
  const need = (value, message) => { const v = text(value); if (!v) throw new ServiceError('INVALID', message); return v; };
  /** @type {Record<string, string>} */ let proof = {};
  if (outcome === store) proof = { place: need(input.place, 'Record the box or shelf number.') };
  if (outcome === traveler) {
    proof = { given_to: need(input.givenTo, 'Record who took the item.') };
    if (!input.idChecked) throw new ServiceError('INVALID', 'Check the ID of the person who takes the item.');
  }
  if (outcome === destroyed) proof = { note: need(input.note, 'Write a short note on how it was destroyed.') };
  if (outcome === authorities) proof = { officer: need(input.officer, "Record the officer's name."), reference: need(input.reference, 'Record the reference number.') };
  const witness = need(input.witness, 'Record the name of the witness: a second member of staff who saw it.');
  const same = (a, b) => String(a || '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (same(witness, ctx.user.name) || same(witness, ctx.user.id)) throw new ServiceError('INVALID', 'The witness must be someone else, not you.');
  if (bag.security_check?.status !== 'Open') openCheck(bag, ctx, item.found_at); // it must be screened again, whoever closed the check
  Object.assign(item, proof, { status: 'Removed', outcome, witness, removed_by: ctx.user.id, removed_at: nowIso(ctx) });
  audit(state, ctx, { action: 'security.item_removed', entity: 'ProhibitedItem', entityId: item.id, after: { bag_id: bag.id, outcome, ...proof, witness } });
  return item;
}

/**
 * A stored item goes back to its owner, or to someone they sent. The record stays, with who took it.
 * @param {{ givenTo?: string, idChecked?: boolean }} input
 */
export function giveBack(state, itemId, input, ctx) {
  const item = (state.prohibitedItems || []).find((i) => i.id === itemId);
  if (!item) throw new ServiceError('NOT_FOUND', `Record ${itemId} not found.`);
  assertCan(ctx.user, 'security:check', item);
  if (item.returned_at) throw new ServiceError('INVALID_STATE', `${item.id} was already given back to ${item.returned_to}.`);
  if (!isInStore(item)) throw new ServiceError('INVALID_STATE', `${item.id} is not in the store.`);
  const givenTo = text(input?.givenTo);
  if (!givenTo) throw new ServiceError('INVALID', 'Record who took the item.');
  if (!input?.idChecked) throw new ServiceError('INVALID', 'Check the ID of the person who takes the item.');
  Object.assign(item, { returned_to: givenTo, returned_by: ctx.user.id, returned_at: nowIso(ctx) });
  notify(state, { traveler_id: item.traveler_id, title: 'Item given back', body: `${item.type} × ${item.quantity} was given to ${givenTo}. If you did not agree to this, contact support.` }, ctx);
  audit(state, ctx, { action: 'security.item_given_back', entity: 'ProhibitedItem', entityId: item.id, after: { bag_id: item.bag_id, returned_to: givenTo } });
  return item;
}

/** A wrong record stays in the list, marked, with the reason. */
export function markMistake(state, itemId, reason, ctx) {
  const { item, bag } = findItem(state, itemId, ctx);
  if (item.status === 'Recorded by mistake') throw new ServiceError('INVALID_STATE', `${item.id} is already marked as a mistake.`);
  const why = text(reason);
  if (why.length < 4) throw new ServiceError('REASON_REQUIRED', 'Write why this record is wrong.');
  if (bag.security_check?.status !== 'Open') openCheck(bag, ctx, item.found_at);
  const before = { status: item.status };
  item.status = 'Recorded by mistake';
  item.mistake_reason = why;
  audit(state, ctx, { action: 'security.item_mistake', entity: 'ProhibitedItem', entityId: item.id, before, after: { status: item.status, bag_id: bag.id }, note: why });
  return item;
}

/**
 * The bag is closed, its tag is still on it, and it passed screening again: it may go on. Refused while an item is
 * inside. With no item recorded this is "Nothing found", and a note is required.
 * @param {{ tagAttached?: boolean, rescreened?: boolean, note?: string, witness?: string, weightAfter?: number|string }} input
 */
export function clearBag(state, bagId, input, ctx) {
  const bag = setAsideBag(state, bagId, ctx);
  assertCan(ctx.user, 'bag:advance:Screened', bag);
  const flight = flightOf(state, bag);
  if (flight?.status === 'Cancelled') throw new ServiceError('FLIGHT_CANCELLED', 'This flight is cancelled. Move the bag to Holding.');
  const row = rowOf(state, bag);
  if (row.blocked) throw new ServiceError('NOT_READY', row.blocked);
  if (!input?.tagAttached) throw new ServiceError('INVALID', 'Check that the bag is closed and its airline tag is still on it.');
  if (!input?.rescreened) throw new ServiceError('INVALID', 'Screen the bag again before clearing it.');
  const note = text(input.note);
  if (!row.live.length && !note) throw new ServiceError('INVALID', 'Nothing was recorded. Write a short note on what was checked.');
  const weight = text(input.weightAfter) === '' ? null : Number(input.weightAfter);
  if (weight !== null && !(weight > 0)) throw new ServiceError('INVALID', 'The new weight must be a number above 0.');

  const at = nowIso(ctx);
  Object.assign(bag.security_check, {
    status: 'Clear', closed_by: ctx.user.id, closed_at: at, result: row.live.length ? 'items_removed' : 'nothing_found',
    note: note || null, witness: text(input.witness) || null, weight_after_kg: weight,
  });
  if (bag.status === 'Received at Warehouse') {
    advanceBag(state, bag.id, 'Screened', { user: ctx.user, now: ctx.now, note: row.live.length ? `Cleared: ${row.live.length} prohibited item record(s) removed` : 'Checked: nothing found' });
    bag.screened_at = at;
    bag.screening_started_at = bag.screening_started_at || at;
  }
  const taken = row.live.filter((i) => !i.dangerous); // the traveler is never told about a dangerous item
  if (taken.length) {
    const list = taken.map((i) => `${i.type} × ${i.quantity}`).join(', ');
    const stored = taken.some(isInStore) ? ' Items kept in our store can be given back: contact support.' : '';
    const message = `We removed ${list} from bag ${tagOf(bag)}: not allowed on the flight. The bag continues its journey.${stored}`;
    notify(state, { traveler_id: bag.traveler_id, title: 'Items removed from your bag', body: message, severity: 'warning' }, ctx);
    integrations().sms.send(state, { traveler_id: bag.traveler_id, text: `Check In: ${message}` }, ctx);
  }
  const truckHere = (state.trips || []).some((t) => t.type === 'Airport' && t.warehouse_id === bag.warehouse_id && t.status === 'Dispatched');
  if (bag.status === 'Screened' && !truckHere) {
    notify(state, { role: 'transport_manager', title: 'A checked bag needs an airport truck', body: `Bag ${tagOf(bag)} (${flightLabel(flight) || 'unknown flight'}) was set aside at screening and is now cleared.`, link: '#/' }, ctx);
  }
  audit(state, ctx, { action: 'security.clear', entity: 'Bag', entityId: bag.id, after: { result: bag.security_check.result, items: row.live.length, witness: bag.security_check.witness, weight_after_kg: weight }, note: note || undefined });
  return bag;
}

/** Out of an airport truck that has not left. A closed one was opened for it: its voucher is cancelled and the rest is counted again. */
function takeOffTruck(state, bag, ctx) {
  for (const trip of (state.trips || []).filter((t) => t.type === 'Airport' && ['Dispatched', 'Loaded'].includes(t.status) && t.bag_ids.includes(bag.id))) {
    trip.bag_ids = trip.bag_ids.filter((id) => id !== bag.id);
    if (trip.status === 'Loaded') withdrawVoucher(state, trip, { reason: `Bag ${tagOf(bag)} was taken off`, reopen: true, recount: trip.bag_ids.length > 0, newSeal: true }, ctx);
    notify(state, { role: 'transport_manager', title: `Bag taken off ${trip.truck_id}`, body: `Bag ${tagOf(bag)} may not travel. ${trip.bag_ids.length} bag(s) on board.` }, ctx);
    audit(state, ctx, { action: 'security.off_truck', entity: 'Trip', entityId: trip.id, after: { bag_id: bag.id, on_board: trip.bag_ids.length } });
  }
}

/**
 * This bag may not travel at all. It leaves the line as "Refused at Screening", which counts as accounted for, so its
 * flight can close. Items may still be inside. The traveler is told, except about a dangerous item.
 * @param {{ reason?: string, place?: string }} input
 */
export function refuseBag(state, bagId, input, ctx) {
  const bag = setAsideBag(state, bagId, ctx);
  const flight = flightOf(state, bag);
  if (flight?.status === 'Cancelled') throw new ServiceError('FLIGHT_CANCELLED', 'This flight is cancelled. Move the bag to Holding.');
  const reason = text(input?.reason);
  const place = text(input?.place);
  if (reason.length < 4) throw new ServiceError('REASON_REQUIRED', 'Write why this bag may not travel.');
  if (!place) throw new ServiceError('INVALID', 'Record where the bag is kept.');
  if (!bag.security_check) openCheck(bag, ctx);
  const from = bag.status;
  refuseAtScreening(state, bag.id, { user: ctx.user, now: ctx.now, note: reason });
  Object.assign(bag.security_check, { status: 'Refused', result: 'refused', closed_by: ctx.user.id, closed_at: nowIso(ctx), note: reason, place, refused_from: from });
  takeOffTruck(state, bag, ctx);

  const dangerous = isDangerous(state, bag);
  const code = flightLabel(flight) || 'unknown flight';
  const told = dangerous ? ' The traveler has not been told: a dangerous item was found.' : '';
  notify(state, { role: ROLE.OPS_MANAGER, title: `Bag refused on ${code}`, body: `Bag ${tagOf(bag)} may not travel: ${reason}. Kept at ${place}.${told}`, severity: 'warning', link: '#/items' }, ctx);
  notify(state, { role: ROLE.BACKEND, title: `Tag ${tagOf(bag)} will not fly on ${code}`, body: `The bag was refused at screening. Tell the airline not to expect this tag.${told}`, severity: 'warning' }, ctx);
  if (!dangerous) {
    const message = `Bag ${tagOf(bag)} cannot travel on flight ${code}. We are keeping it safe in our warehouse. Contact support to get it back.`;
    notify(state, { traveler_id: bag.traveler_id, title: 'Your bag cannot travel', body: message, severity: 'warning' }, ctx);
    integrations().sms.send(state, { traveler_id: bag.traveler_id, text: `Check In: ${message}` }, ctx);
  }
  audit(state, ctx, { action: 'security.refuse', entity: 'Bag', entityId: bag.id, before: { status: from }, after: { status: bag.status, place }, note: reason });
  return bag;
}

/** A refused bag that nobody has taken yet. */
function refusedBag(state, bagId, ctx) {
  const bag = findBag(state, bagId, ctx);
  if (!isWaitingForOwner(bag)) throw new ServiceError('INVALID_STATE', bag.status === SIDE_STATUSES.REFUSED ? `${tagOf(bag)} was already handed to the authorities.` : `${tagOf(bag)} is "${bag.status}", not refused.`);
  return { bag, items: itemsOf(state, bag.id) };
}

/** Whatever is still inside goes with the bag. */
function itemsGoWith(items, proof, ctx) {
  for (const i of items.filter((x) => x.status === 'Found')) Object.assign(i, proof, { status: 'Removed', removed_by: ctx.user.id, removed_at: nowIso(ctx) });
}

/**
 * The traveler takes the refused bag, with the items still in it. Never while a dangerous item is inside.
 * @param {{ idChecked?: boolean, signature?: string }} input
 */
export function returnRefused(state, bagId, input, ctx) {
  const { bag, items } = refusedBag(state, bagId, ctx);
  const why = noReturn(state, items);
  if (why) throw new ServiceError('NOT_READY', why);
  const signature = text(input?.signature);
  returnToTraveler(state, bag.id, { user: ctx.user, now: ctx.now, idChecked: !!input?.idChecked, signature });
  itemsGoWith(items, { outcome: ITEM_OUTCOMES[1], given_to: signature }, ctx);
  Object.assign(bag.security_check, { handed_at: nowIso(ctx), handed_by: ctx.user.id, handed_to: signature });
  notify(state, { traveler_id: bag.traveler_id, title: 'Bag returned', body: `Bag ${tagOf(bag)} was handed back at the warehouse to ${signature}. If you did not agree to this, contact support.` }, ctx);
  return bag;
}

/**
 * The authorities take the refused bag, with everything still in it. The status stays "Refused at Screening".
 * @param {{ officer?: string, reference?: string }} input
 */
export function handToAuthorities(state, bagId, input, ctx) {
  const { bag, items } = refusedBag(state, bagId, ctx);
  const officer = text(input?.officer);
  const reference = text(input?.reference);
  if (!officer) throw new ServiceError('INVALID', "Record the officer's name.");
  if (!reference) throw new ServiceError('INVALID', 'Record the reference number.');
  itemsGoWith(items, { outcome: ITEM_OUTCOMES[3], officer, reference }, ctx);
  Object.assign(bag.security_check, { handed_at: nowIso(ctx), handed_by: ctx.user.id, handed_to: `${officer}, ref. ${reference}` });
  notify(state, { role: ROLE.OPS_MANAGER, title: 'Refused bag handed to the authorities', body: `Bag ${tagOf(bag)}: ${officer}, ref. ${reference}.`, link: '#/items' }, ctx);
  audit(state, ctx, { action: 'security.bag_to_authorities', entity: 'Bag', entityId: bag.id, after: { officer, reference } });
  return bag;
}

/**
 * Tells Ops once about each set-aside bag that is about to miss, or has missed, the last truck. Asked every few seconds
 * by the Warehouse app only, so two apps never send it twice. A moved cut-off is a new deadline and warns again.
 * @returns {number} how many bags were new
 */
export function warnLate(state, ctx) {
  assertCan(ctx.user, 'security:check');
  const now = new Date(ctx.now ?? Date.now()).getTime();
  const rows = lateSetAside(state, ctx.user, { now }).filter((r) => r.check && r.check.warned_for !== r.leaveBy);
  for (const r of rows) {
    r.bag.security_check.warned_for = r.leaveBy;
    const { minutes, level } = timeLeft(r, now);
    const left = level === 'late' ? 'The last truck for this flight should already have left.' : `The last truck for this flight must leave in ${minutes} min.`;
    notify(state, {
      role: ROLE.OPS_MANAGER, severity: 'warning', title: `Bag may miss ${flightLabel(r.flight)}`, link: `#/flights/${r.flight.id}`,
      body: `Bag ${tagOf(r.bag)} is still set aside at screening. ${left}`,
    }, ctx);
  }
  return rows.length;
}

/**
 * Last look before an airport truck's load is closed or driven away. Two devices can cross (one clears and loads the
 * bag while the other records an item in it): the truck then stays until the Warehouse Manager clears the bag or
 * takes it off. Ops approves nothing here.
 * A bag refused or handed back meanwhile is no longer on the truck, and leaves its list.
 */
export function assertLoadClear(state, trip, ctx) {
  for (const b of (state.bags || []).filter((x) => trip.bag_ids.includes(x.id) && LEFT_BEHIND_STATUSES.includes(x.status))) takeOffTruck(state, b, ctx);
  if (!trip.bag_ids.length) throw new ServiceError('NOTHING_LOADED', 'There are no bags on this truck.', { persist: true });
  const bad = (state.bags || []).filter((b) => trip.bag_ids.includes(b.id) && isSetAside(state, b));
  if (!bad.length) return;
  throw new ServiceError('BAG_NOT_CLEARED', `${bad.map(tagOf).join(', ')} must be cleared first (Warehouse → Screening → Set aside). ${bad.map((b) => securityBlock(state, b)).join(' ')}`, { persist: true });
}
