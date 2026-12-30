/**
 * Two devices that have not seen each other's work draw the same next number for two different things:
 * both book and both get `BAG-000017`. Merged as "one record edited twice", one booking would replace
 * the other. So before merging, the device that saves second gives its own new record the next free
 * number and follows it everywhere it is pointed at. Pure functions, no I/O.
 *
 * `base` is what this device and the database last agreed on, `theirs` what the database has now; both
 * are `table/id -> { data }`.
 */
import { INTERNAL_TAG_PREFIX } from '../constants.js';
import { drawLpn } from '../integrations/airlineFeed.js';
import { deepEqual, mergeCounters, mergeSimulated } from './merge.js';
import { META_TABLE, TABLES } from './tables.js';

/** `[state key, id prefix, counter, digits, fields set at creation and never changed]` — records numbered
 *  from a shared counter, each listed after what it points at.
 *  @type {ReadonlyArray<[string, string, string, number, string[]]>} */
const NUMBERED = [
  ['residences', 'RES', 'residence', 5, ['building', 'street', 'district']],
  ['bags', 'BAG', 'bag', 6, ['traveler_id', 'created_at']],
  ['collectionAssignments', 'ASG', 'assignment', 6, ['traveler_id', 'created_at']],
  ['tagImportBatches', 'TIB', 'tagBatch', 4, ['at', 'imported_by']],
  ['bagTags', 'BTAG', 'bagTag', 6, ['tag_type', 'traveler_id', 'flight_id', 'tag_no', 'lpn']],
  ['trips', 'TRIP', 'trip', 6, ['type', 'dispatched_at']],
  ['rerouteLogs', 'RRT', 'reroute', 6, ['trip_id', 'at']],
  ['handovers', 'HOV', 'handover', 6, ['flight_id', 'created_at']],
  ['sgsVouchers', 'VCH', 'voucher', 6, ['flight_id', 'issued_at']],
  ['prohibitedItems', 'PRH', 'prohibitedItem', 6, ['bag_id', 'type', 'found_at']],
  ['airlineSubmissions', 'ASUB', 'airlineSubmission', 5, ['airline_code', 'kind', 'submitted_at']],
  ['airlineMessages', 'AMSG', 'airlineMessage', 6, ['flight_id', 'at', 'text']],
  ['scanEvents', 'SCN', 'scan', 6, ['at', 'step', 'raw_value', 'user_id']],
  ['exceptions', 'EXC', 'exception', 6, ['type', 'time', 'raised_by']],
  ['notifications', 'NTF', 'notification', 6, ['at', 'title', 'body']],
  ['auditLog', 'AUD', 'audit', 6, ['at', 'action', 'user_id', 'entity_id']],
];

const TABLE_OF = new Map(TABLES.map(([key, table]) => [key, table]));
const pad = (n, digits) => String(n).padStart(digits, '0');
const numberIn = (value, prefix) => (String(value ?? '').startsWith(prefix) ? Number(String(value).slice(prefix.length)) || 0 : 0);

/** Every record of `state` that differs from what was agreed: the only ones that can hold my new numbers. */
function unsent(state, base) {
  return TABLES.flatMap(([key, table]) => (state[key] || []).filter((rec) => {
    const agreed = base.get(`${table}/${rec.id ?? rec.code}`);
    return !agreed || !deepEqual(rec, agreed.data);
  }));
}

/** Writes `to` wherever a string holds `from` as a whole number (ids, labels, `#/trips/…` links). */
function follow(value, pattern, to) {
  if (typeof value === 'string') return value.replace(pattern, to);
  if (value && typeof value === 'object') for (const k of Object.keys(value)) value[k] = follow(value[k], pattern, to);
  return value;
}

function replace(state, base, from, to) {
  const pattern = new RegExp(`(?<![0-9A-Za-z-])${from}(?![0-9A-Za-z-])`, 'g');
  for (const rec of unsent(state, base)) follow(rec, pattern, to);
}

/**
 * Renumbers, in `local`, whatever of mine clashes with theirs.
 * @param {any} local changed in place @param {Map<string,{data:any}>} base @param {Map<string,{data:any}>} theirs
 * @returns {{ from: string, to: string }[]}
 */
export function renumberClashes(local, base, theirs) {
  local.counters = mergeCounters(local.counters, theirs.get(`${META_TABLE}/counters`)?.data);
  const simulated = theirs.get(`${META_TABLE}/simulated`)?.data;
  if (simulated) local.simulated = mergeSimulated(undefined, local.simulated || {}, simulated);
  const theirsIn = (table) => [...theirs].filter(([k]) => k.startsWith(`${table}/`)).map(([, row]) => row.data);
  const done = [];
  const rename = (from, to) => { replace(local, base, from, to); done.push({ from, to }); };

  for (const [key, prefix, counter, digits, fixed] of NUMBERED) {
    const table = TABLE_OF.get(key);
    for (const rec of [...(local[key] || [])]) {
      const k = `${table}/${rec.id}`;
      const other = theirs.get(k)?.data;
      if (base.has(k) || !other || fixed.every((f) => deepEqual(rec[f], other[f]))) continue;
      const used = [...local[key], ...theirsIn(table)].map((x) => numberIn(x.id, `${prefix}-`));
      const next = used.reduce((a, b) => Math.max(a, b), local.counters[counter] || 0) + 1;
      local.counters[counter] = next;
      rename(rec.id, `${prefix}-${pad(next, digits)}`);
    }
  }

  // The printed numbers have counters of their own: the Check In label and the airline's tag.
  const theirTags = theirsIn(TABLE_OF.get('bagTags'));
  for (const tag of local.bagTags || []) {
    if (base.has(`${TABLE_OF.get('bagTags')}/${tag.id}`)) continue;
    const clash = (field) => tag[field] && theirTags.some((t) => t[field] === tag[field] && (t.bag_id !== tag.bag_id || t.traveler_id !== tag.traveler_id));
    if (clash('tag_no')) {
      const used = [...local.bagTags, ...theirTags].map((x) => numberIn(x.tag_no, INTERNAL_TAG_PREFIX));
      const next = used.reduce((a, b) => Math.max(a, b), local.counters.internalTag || 0) + 1;
      local.counters.internalTag = next;
      rename(tag.tag_no, `${INTERNAL_TAG_PREFIX}${pad(next, 6)}`);
    }
    if (clash('lpn')) {
      rename(tag.lpn, drawLpn(local, tag.lpn.slice(0, 3), new Set([...local.bagTags, ...theirTags].map((x) => x.lpn))));
    }
  }
  return done;
}

/**
 * A slot's `booked_count` is every booking in it that was not cancelled. Two devices adding one each
 * write the same number, which no field-by-field merge can add up, so it is counted again.
 * @param {any} state @param {Set<string>} slotIds @returns {boolean} did a count change?
 */
export function recountSlots(state, slotIds) {
  let changed = false;
  for (const slot of state.collectionSlots || []) {
    if (!slotIds.has(slot.id)) continue;
    const n = (state.collectionAssignments || []).filter((a) => a.slot_id === slot.id && a.status !== 'Cancelled').length;
    if (slot.booked_count !== n) { slot.booked_count = n; changed = true; }
  }
  return changed;
}
