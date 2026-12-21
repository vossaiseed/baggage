/**
 * Shared v7 store: ONE localStorage key used by every departure app
 * (same origin), so check-in → transport → warehouse → airport share data.
 * Arrival apps keep their own `rabel_ui_*` stores and are untouched.
 */
import { runMigrations } from './migrations/index.js';
import { ensureBaseAccounts } from './seed/baseAccounts.js';
import { seedDeparture, SEED_VERSION } from './seed/departure.js';
import { followOtherTabs, startBrowserSync } from './sync/browser.js';
import { COLLECTIONS } from './models.js';
import { getConfig } from './config.js';

export const STORE_KEY = 'rabel_v7';

/** @returns {object} an empty, unmigrated state (version 0) */
export function createEmptyState() { return { __v: 0 }; }

/** @param {object|null} existing @param {{storage?:any, baseAccounts?:boolean, demoData?:boolean}} ctx */
function boot(existing, ctx) {
  const state = existing && typeof existing === 'object' ? existing : createEmptyState();
  // without demo data, the old per-app stores (which only ever held demo data) are not imported either
  runMigrations(state, ctx.demoData ? ctx : { ...ctx, storage: null });
  for (const c of COLLECTIONS) if (!Array.isArray(state[c])) state[c] = []; // a list added after this copy was saved
  if (!state.itemTypes) state.itemTypes = {}; // always there, so a reset clears it on every device
  if (!ctx.baseAccounts) return state;
  ensureBaseAccounts(state);
  if (ctx.demoData && (state.seed_version || 0) < SEED_VERSION) seedDeparture(state);
  return state;
}

/**
 * @param {{ storage?: {getItem:Function,setItem:Function}|null, key?: string, baseAccounts?: boolean, demoData?: boolean }} [opts]
 * Storage is injectable so tests (and node) can use an in-memory one.
 * `baseAccounts: true` also upserts the staff logins, areas, drivers and trucks (browser default).
 * `demoData` (default true here; the browser takes it from `getConfig()`) adds the sample pilgrims,
 * flights and bags on top.
 */
export function createStore(opts = {}) {
  const storage = opts.storage ?? null;
  const key = opts.key || STORE_KEY;
  const baseAccounts = !!opts.baseAccounts;
  const demoData = opts.demoData !== false;
  let state = null;
  /** @type {Set<(kind: 'save'|'reset'|'replace') => void>} */
  const listeners = new Set();
  /** @param {'save'|'reset'|'replace'} kind */
  const changed = (kind) => listeners.forEach((fn) => fn(kind));

  function readRaw() {
    try {
      const raw = storage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function writeRaw() {
    try { storage?.setItem(key, JSON.stringify(state)); } catch { /* quota / private mode: keep working in memory */ }
  }

  return {
    /** @returns {object} the live state (loaded + migrated on first call) */
    get() {
      if (!state) {
        let saved = readRaw();
        if (!demoData && saved?.seed_version) saved = null; // this browser still holds the old demo set: start clean
        state = boot(saved, { storage, baseAccounts, demoData });
        writeRaw();
      }
      return state;
    },
    save() { if (state) { writeRaw(); changed('save'); } },
    /** Drops v7 data and rebuilds from scratch (old per-app keys are re-imported, never deleted). */
    reset() { state = boot(null, { storage, baseAccounts, demoData }); writeRaw(); changed('reset'); return state; },
    /** Replace state wholesale (used by the seed). */
    replace(next) { state = next; writeRaw(); changed('replace'); return state; },
    /**
     * Take a copy that came from somewhere else (the sync). It is upgraded like a loaded one and written
     * locally, but is not reported as a change. The state object keeps its identity, so callers holding
     * it see the new data.
     */
    adopt(next) {
      const target = state || createEmptyState();
      for (const k of Object.keys(target)) delete target[k];
      Object.assign(target, next);
      state = boot(target, { storage, baseAccounts, demoData });
      writeRaw();
      return state;
    },
    /**
     * Another tab of this browser saved: take its copy, or the next save here would write an older one
     * over it. Nothing is written back. It is reported as a change, so it still reaches the database if
     * the tab that made it is closed before it could send.
     * @param {string|null} raw the stored text @returns {boolean} did this copy change?
     */
    follow(raw) {
      if (!state || !raw || raw === JSON.stringify(state)) return false;
      let next;
      try { next = JSON.parse(raw); } catch { return false; }
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, next);
      state = boot(state, { storage, baseAccounts, demoData });
      changed('save');
      return true;
    },
    /** @param {(kind: 'save'|'reset'|'replace') => void} fn @returns {() => void} unsubscribe */
    onChange(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/**
 * `?seed=departure` on any departure app rebuilds the demo store — the URL form of the Ops/Admin
 * "Reset demo data" action, for starting a demo from a clean slate.
 * @returns {boolean} is the parameter on this URL?
 */
function hasSeedParam() {
  try {
    if (typeof window === 'undefined' || !window.location) return false;
    return new URL(window.location.href).searchParams.get('seed') === 'departure';
  } catch { return false; }
}

/** Strip it, so a refresh does not wipe the demo a second time. */
function stripSeedParam() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('seed');
    window.history?.replaceState?.(null, '', url.toString());
  } catch { /* no history API: the parameter simply stays in the bar */ }
}

let defaultStore = null;
/** Browser singleton bound to window.localStorage (falls back to memory). */
export function getStore() {
  if (!defaultStore) {
    let storage = null;
    try { storage = typeof window !== 'undefined' ? window.localStorage : null; } catch { storage = null; }
    const fresh = hasSeedParam();
    defaultStore = createStore({ storage, baseAccounts: true, demoData: !!getConfig().demoData });
    defaultStore.get();
    followOtherTabs(defaultStore, STORE_KEY);
    startBrowserSync(defaultStore); // no-op until Supabase is configured; attached before a reset so that is shared too
    if (fresh) { defaultStore.reset(); stripSeedParam(); }
  }
  return defaultStore;
}

// A `?seed=departure` demo link must take effect the moment any departure app loads, even on a
// login screen that would not otherwise read the store. This is the only case where importing
// this module does anything by itself.
if (hasSeedParam()) getStore();
