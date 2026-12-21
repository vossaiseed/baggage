/**
 * Combining two devices' copies of a record or of the whole state (pure functions, no I/O).
 *
 * `base` is the copy both started from, `local` is mine, `remote` is what the database holds now.
 * Whatever I changed since `base` wins; everything else comes from `remote`. So a phone holding an old
 * copy cannot wipe other people's work just by saving.
 */

/** Lists that are only ever added to and that nothing points at: a clash of ids keeps both rows. */
export const APPEND_ONLY = new Set(['auditLog', 'scanEvents', 'notifications', 'exceptions', 'rerouteLogs']);

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** What identifies a record in a list (airlines are known by their code). @returns {string|null} */
export const keyOf = (x) => (isRecord(x) ? (x.id ?? x.code ?? null) : null);

const isKeyedList = (v) => Array.isArray(v) && v.every((x) => keyOf(x) != null);

/**
 * Deep equality that ignores key order (Postgres `jsonb` re-orders object keys) and treats a missing
 * key and an `undefined` one alike (JSON drops both).
 * @param {any} a @param {any} b @returns {boolean}
 */
export function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => deepEqual(a[k], b[k]));
}

/** Field by field: a field I changed is mine, any other is theirs. */
export function mergeRecord(base, local, remote) {
  const out = {};
  for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    const v = deepEqual(local[k], base?.[k]) ? remote[k] : local[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Id counters only ever go up: take the higher of the two so a number is not handed out twice. */
export function mergeCounters(local, remote) {
  const out = { ...remote };
  for (const [k, v] of Object.entries(local || {})) out[k] = Math.max(v, out[k] ?? 0);
  return out;
}

/** The simulators' state, field by field; tag serials are counters, so the higher one stays. */
export function mergeSimulated(base, local, remote) {
  const out = mergeRecord(base, local, remote);
  if (local.tagSerials || remote.tagSerials) out.tagSerials = mergeCounters(local.tagSerials, remote.tagSerials);
  return out;
}

function mergeList(name, base, local, remote) {
  const byKey = (list) => new Map(list.map((x) => [keyOf(x), x]));
  const b = byKey(base);
  const l = byKey(local);
  const r = byKey(remote);
  const out = [];
  for (const theirs of remote) {
    const mine = l.get(keyOf(theirs));
    const was = b.get(keyOf(theirs));
    if (mine === undefined) {
      if (was === undefined) out.push(theirs); // they added it (if `was` existed, I removed it)
      continue;
    }
    if (was === undefined && !deepEqual(mine, theirs) && APPEND_ONLY.has(name)) {
      out.push(theirs, { ...mine, id: `${mine.id}-b` }); // two different new log rows drew the same number
      continue;
    }
    out.push(mergeRecord(was, mine, theirs));
  }
  for (const mine of local) {
    if (r.has(keyOf(mine))) continue;
    const was = b.get(keyOf(mine));
    if (was === undefined || !deepEqual(mine, was)) out.push(mine); // I added it, or changed one they removed
  }
  return out;
}

/**
 * @param {object} base @param {object} local @param {object} remote
 * @returns {object} a new state; none of the arguments is changed
 */
export function mergeStates(base, local, remote) {
  const out = {};
  for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    let v;
    if (k === 'counters' && isRecord(local[k]) && isRecord(remote[k])) v = mergeCounters(local[k], remote[k]);
    else if (k === 'simulated' && isRecord(local[k]) && isRecord(remote[k])) v = mergeSimulated(base?.[k], local[k], remote[k]);
    else if (k === 'itemTypes' && isRecord(local[k]) && isRecord(remote[k])) v = mergeRecord(base?.[k], local[k], remote[k]);
    else if (deepEqual(local[k], base?.[k])) v = remote[k];
    else if (deepEqual(remote[k], base?.[k])) v = local[k];
    else if (isKeyedList(local[k]) && isKeyedList(remote[k])) v = mergeList(k, isKeyedList(base?.[k]) ? base[k] : [], local[k], remote[k]);
    else v = local[k];
    if (v !== undefined) out[k] = v;
  }
  return JSON.parse(JSON.stringify(out));
}
