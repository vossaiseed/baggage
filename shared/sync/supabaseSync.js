/**
 * Keeps the shared store in step with the tables in Supabase (one row per record, see `tables.js` and
 * `docs/supabase-schema.sql`), over the plain REST API: no library, no build step.
 *
 * The app keeps reading and writing its local copy exactly as before, so screens stay fast and work
 * offline; this runs behind it. Only records that changed are sent. Two database functions do the work:
 *   app_pull(since)   -> every row changed or deleted after version `since`
 *   app_push(changes) -> saves all of them in one transaction, or none if any was based on an old copy
 *                        (then: pull, merge field by field with `merge.js`, send again)
 *
 * DEMO SECURITY ONLY: anyone who has the site can read and change everything. Use test data.
 */
import { recountSlots, renumberClashes } from './clashes.js';
import { APPEND_ONLY, deepEqual, keyOf, mergeCounters, mergeRecord, mergeSimulated, mergeStates } from './merge.js';
import { META_KEYS, META_TABLE, TABLES } from './tables.js';

export const SYNC_META_KEY = 'checkin_sync_v2';
/** The data version of rows written before the version itself was shared. */
const UNVERSIONED = 3;

const clone = (v) => JSON.parse(JSON.stringify(v));
const KEY_OF_TABLE = new Map(TABLES.map(([key, table]) => [table, key]));

/**
 * Does this copy of the app know the record? A tab left open from before a table was added does not: it must leave such
 * rows alone. Counting them as "agreed" while its own state lacks them would send them back as deletions.
 */
const isKnown = (t, id) => (t === META_TABLE ? META_KEYS.includes(id) || id === '*' : KEY_OF_TABLE.has(t));

/** The state as `table/id -> record`: what is compared with the database. */
function records(state) {
  const out = new Map();
  for (const [key, table] of TABLES) {
    for (const rec of state[key] || []) {
      const id = keyOf(rec);
      if (id != null) out.set(`${table}/${id}`, { t: table, id: String(id), data: rec });
    }
  }
  for (const key of META_KEYS) if (state[key] != null) out.set(`${META_TABLE}/${key}`, { t: META_TABLE, id: key, data: state[key] });
  return out;
}

/** Same records with the same content? */
function sameRecords(a, b) {
  return a.size === b.size && [...a].every(([k, r]) => b.has(k) && deepEqual(r.data, b.get(k).data));
}

/** Every list, empty: a state rebuilt from rows must have them all, or "no records" looks like "unknown". */
const emptyLists = () => Object.fromEntries(TABLES.map(([key]) => [key, []]));

/** Puts one record into the state (`data` undefined removes it). New records go to the end of their list. */
function put(state, t, id, data) {
  if (t === META_TABLE) {
    if (data !== undefined) state[id] = data;
    return;
  }
  const key = KEY_OF_TABLE.get(t);
  if (!key) return;
  const list = state[key] || (state[key] = []);
  const at = list.findIndex((x) => String(keyOf(x)) === id);
  if (data === undefined) { if (at >= 0) list.splice(at, 1); } else if (at >= 0) list[at] = data;
  else list.push(data);
}

/**
 * @param {{
 *   url: string, key: string,
 *   store: { get: () => any, adopt: (next: any) => any, onChange: (fn: (kind: string) => void) => (() => void) },
 *   storage?: { getItem: Function, setItem: Function } | null,
 *   fetch?: typeof fetch,
 *   onRemote?: () => void,
 *   onStatus?: (status: string, detail?: string) => void,
 *   debounceMs?: number
 * }} o
 */
export function createSync(o) {
  const http = o.fetch || ((/** @type {string} */ input, /** @type {RequestInit} */ init) => fetch(input, init));
  const storage = o.storage || null;
  const debounceMs = o.debounceMs ?? 600;
  const rpc = `${o.url.replace(/\/+$/, '')}/rest/v1/rpc/`;
  const headers = { apikey: o.key, 'Content-Type': 'application/json' };
  if (o.key.startsWith('eyJ')) headers.Authorization = `Bearer ${o.key}`; // older "anon" keys are JWTs

  const meta = readMeta();
  let dirty = !!meta.dirty;
  let force = !!meta.force;
  /** Until the first pull succeeds: the copy this tab started from, the common ancestor for that merge. */
  let start = dirty && meta.base ? meta.base : clone(o.store.get());
  /** `table/id -> { v, data }`: what this tab and the database last agreed on. */
  const known = new Map();
  let since = 0;
  let joined = false;
  let status = 'idle';
  let timer = null;
  let queue = Promise.resolve();

  function readMeta() {
    try { return JSON.parse(storage?.getItem(SYNC_META_KEY) || '{}'); } catch { return {}; }
  }
  /** Remember unsent changes across a reload (the ancestor is only needed while something is unsent). */
  function writeMeta() {
    try {
      const base = joined ? baseState() : start;
      storage?.setItem(SYNC_META_KEY, JSON.stringify(dirty ? { dirty, force, base } : {}));
    } catch { /* storage full: still syncing from memory */ }
  }
  /** The last agreed data, in the shape of the state. */
  function baseState() {
    const s = emptyLists();
    for (const [k, row] of known) {
      const at = k.indexOf('/');
      put(s, k.slice(0, at), k.slice(at + 1), row.data);
    }
    return s;
  }
  function setStatus(next, detail) {
    status = next;
    o.onStatus?.(next, detail);
  }

  async function call(fn, body) {
    const res = await http(`${rpc}${fn}`, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store' });
    if (res.ok) return res.json();
    const info = await res.json().catch(() => ({}));
    const err = new Error(info.message || `Supabase answered ${res.status}`);
    /** @type {any} */ (err).status = res.status;
    /** @type {any} */ (err).code = info.code;
    throw err;
  }

  /** Rows and deletions after `since`, oldest change first. */
  async function fetchChanges() {
    const res = await call('app_pull', { since });
    return [...res.rows, ...res.gone].sort((a, b) => a.v - b.v);
  }
  const remember = (c) => {
    since = Math.max(since, c.v);
    const k = `${c.t}/${c.id}`;
    if (c.id === '*') { for (const key of [...known.keys()]) if (key.startsWith(`${c.t}/`) && known.get(key).v < c.v) known.delete(key); } else if (c.data === undefined) known.delete(k); else known.set(k, { v: c.v, data: clone(c.data) });
  };

  /** The first pull of this tab. An empty database is filled with my copy; otherwise the database wins,
   *  keeping what I have not sent yet. */
  async function join() {
    const res = await call('app_pull', { since: 0 });
    const rows = res.rows.filter((c) => isKnown(c.t, c.id)).sort((a, b) => a.s - b.s); // the order the records were created in
    for (const c of [...res.gone, ...res.rows]) since = Math.max(since, c.v);
    for (const c of rows) known.set(`${c.t}/${c.id}`, { v: c.v, data: clone(c.data) });
    joined = true;
    if (!rows.length) { dirty = true; return false; } // a new database: everything local goes up
    if (force) return false; // "reset": my copy replaces theirs
    const before = o.store.get();
    const local = clone(before);
    const remote = emptyLists();
    for (const c of rows) put(remote, c.t, c.id, clone(c.data));
    const theirs = { ...local, ...remote, __v: remote.__v ?? UNVERSIONED, counters: mergeCounters(local.counters, remote.counters) };
    const slots = new Set();
    if (dirty) {
      const agreed = records(start);
      const inDb = records(theirs);
      for (const side of [records(local), inDb]) {
        for (const [k, r] of side) if (r.t === 'collection_assignments' && !deepEqual(r.data, agreed.get(k)?.data)) slots.add(r.data.slot_id);
      }
      renumberClashes(local, agreed, inDb);
    }
    const next = dirty ? mergeStates({ ...local, ...start }, local, theirs) : theirs;
    recountSlots(next, slots);
    const changed = !sameRecords(records(next), records(before));
    if (changed) {
      o.store.adopt(clone(next));
      if (o.store.get().__v > theirs.__v) dirty = true; // older data was upgraded on the way in: send that back
    }
    return changed;
  }

  /** Apply what others did since the last look. @returns {Promise<boolean>} did my copy change? */
  async function pull() {
    const changes = await fetchChanges();
    if (!changes.length) return false;
    const next = clone(o.store.get());
    // Before comparing anything by id: two different new records may have drawn the same one.
    const incoming = new Map(changes.filter((c) => c.data !== undefined).map((c) => [`${c.t}/${c.id}`, c]));
    let touched = dirty && !force && renumberClashes(next, known, incoming).length > 0;
    const mine = records(next);
    const slots = new Set();
    for (const c of changes) {
      if (!isKnown(c.t, c.id)) { since = Math.max(since, c.v); continue; }
      const k = `${c.t}/${c.id}`;
      const was = known.get(k);
      if (c.id === '*') { // the whole table was emptied in Supabase
        for (const [key, rec] of mine) if (key.startsWith(`${c.t}/`) && known.has(key)) { put(next, rec.t, rec.id, undefined); mine.delete(key); touched = true; }
        remember(c);
        continue;
      }
      if (was && was.v === c.v) { since = Math.max(since, c.v); continue; } // my own save coming back
      const local = mine.get(k)?.data;
      if (c.t === 'collection_assignments') for (const rec of [c.data, was?.data, local]) if (rec) slots.add(rec.slot_id);
      if (!force) {
        let value;
        if (c.data === undefined) value = local !== undefined && was && !deepEqual(local, was.data) ? local : undefined;
        else if (c.t === META_TABLE && c.id === 'counters') value = mergeCounters(local, c.data);
        else if (c.t === META_TABLE && c.id === '__v') value = Math.max(local ?? 0, c.data);
        else if (local === undefined) value = was && deepEqual(was.data, c.data) ? undefined : c.data; // I deleted it, not sent yet
        else if (!was && !deepEqual(local, c.data) && APPEND_ONLY.has(KEY_OF_TABLE.get(c.t) || '')) {
          put(next, c.t, `${c.id}-b`, { ...local, id: `${c.id}-b` }); // both wrote a new log row with this id: keep both
          value = c.data;
        } else if (was ? deepEqual(local, was.data) : !dirty) value = c.data;
        else if (c.t === META_TABLE && c.id === 'simulated') value = mergeSimulated(was?.data, local, c.data);
        else value = mergeRecord(was?.data, local, c.data);
        if (!deepEqual(value, local)) {
          const copy = value === undefined ? undefined : clone(value);
          put(next, c.t, c.id, copy);
          if (copy === undefined) mine.delete(k); else mine.set(k, { t: c.t, id: c.id, data: copy });
          touched = true;
        }
      }
      remember(c);
    }
    if (!force && recountSlots(next, slots)) { touched = true; dirty = true; }
    if (touched) o.store.adopt(next);
    return touched;
  }

  /** What differs from the database, as `app_push` wants it. */
  function changesToSend() {
    const local = records(o.store.get());
    const out = [];
    for (const [k, r] of local) {
      const row = known.get(k);
      if (!row) out.push({ t: r.t, id: r.id, data: clone(r.data), base: null });
      else if (!deepEqual(r.data, row.data)) out.push({ t: r.t, id: r.id, data: clone(r.data), base: row.v });
    }
    for (const [k, row] of known) {
      if (local.has(k)) continue;
      const at = k.indexOf('/');
      out.push({ t: k.slice(0, at), id: k.slice(at + 1), data: null, base: row.v });
    }
    return out;
  }

  async function cycle() {
    let changed = false;
    if (!joined) changed = await join();
    else changed = await pull();
    for (let attempt = 0; dirty || force; attempt += 1) {
      const changes = changesToSend();
      if (!changes.length) { dirty = false; force = false; writeMeta(); break; }
      const res = await call('app_push', { changes });
      if (res.ok) {
        const sent = new Map(changes.map((c) => [`${c.t}/${c.id}`, c]));
        for (const d of res.done) {
          const k = `${d.t}/${d.id}`;
          if (d.v == null) known.delete(k); else known.set(k, { v: d.v, data: sent.get(k).data });
        }
        force = false;
        dirty = changesToSend().length > 0; // something was saved while the request was in flight
        writeMeta();
        break;
      }
      if (attempt >= 3) break; // busy database: the next poll tries again
      changed = (await pull()) || changed; // someone saved in between: fetch, merge, send again
    }
    if (changed) { writeMeta(); o.onRemote?.(); }
  }

  /** One round trip at a time; failures are reported and retried by the next call. */
  function syncNow() {
    queue = queue.then(async () => {
      try {
        await cycle();
        setStatus('ok');
      } catch (err) {
        const e = /** @type {any} */ (err);
        const notSetUp = e.code === 'PGRST202' || e.code === 'PGRST205' || e.code === '42P01';
        const refused = e.status === 401 || e.status === 403 || e.code === '42501';
        setStatus(notSetUp ? 'no-table' : refused ? 'refused' : 'offline', e.message);
      }
    });
    return queue;
  }

  const unsubscribe = o.store.onChange((kind) => {
    dirty = true;
    if (kind === 'reset') force = true; // "Reset" deliberately replaces everyone's copy
    writeMeta();
    clearTimeout(timer);
    timer = setTimeout(syncNow, debounceMs);
  });

  return {
    syncNow,
    get status() { return status; },
    get pending() { return dirty; },
    stop() { clearTimeout(timer); unsubscribe(); },
  };
}
