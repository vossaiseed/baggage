/**
 * Browser side of the Supabase sync: when to poll, when to redraw, and a small warning if it is not
 * working. Does nothing until `getConfig().supabase` has both a URL and a publishable key.
 */
import { getConfig } from '../config.js';
import { createSync } from './supabaseSync.js';

const POLL_MS = 4000;

const MESSAGES = {
  offline: 'Not syncing: no connection. Your changes are kept on this device.',
  'no-table': 'Not syncing: the Supabase tables are not set up yet (run docs/supabase-schema.sql).',
  refused: 'Not syncing: Supabase refused the key or the table permissions.',
};

/** Redrawing would throw away what someone is in the middle of. */
function isBusy() {
  if (document.querySelector('.overlay, .drawer-overlay, .bell-dropdown')) return true;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) return true;
  const fields = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#app input, #app textarea'));
  return Array.from(fields).some((f) => (f.type === 'checkbox' || f.type === 'radio' ? f.checked !== f.defaultChecked : f.value !== f.defaultValue));
}

let redrawWanted = false;

/** Every app's router redraws the current screen on `hashchange`; keep the reader where they were. */
function redraw() {
  const y = window.scrollY;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.scrollTo(0, y);
  setTimeout(() => window.scrollTo(0, y), 60); // screens that paint a skeleton first
}

function showStatus(status) {
  let note = document.getElementById('sync-note');
  const message = MESSAGES[status];
  if (!message) { note?.remove(); return; }
  if (!note) {
    note = document.createElement('div');
    note.id = 'sync-note';
    note.setAttribute('role', 'status');
    note.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:999;max-width:92vw;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:600;background:#7C2D12;color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.25)';
  }
  note.textContent = message;
  document.body.appendChild(note);
}

/** New data is in: show it, now or once nobody is in the middle of something. */
function redrawIfFree() {
  if (!redrawWanted || isBusy() || location.hash.startsWith('#/login')) return;
  redrawWanted = false;
  redraw();
}

function wantRedraw() {
  redrawWanted = true;
  setTimeout(redrawIfFree, 0);
}

/**
 * Tabs of one browser share one saved copy, and each holds it in memory. Without this, a tab's next
 * save would write over what another tab saved since. Needed with or without Supabase.
 * @param {{ follow: (raw: string|null) => boolean }} store @param {string} key the store's storage key
 */
export function followOtherTabs(store, key) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.addEventListener('storage', (e) => { if (e.key === key && store.follow(e.newValue)) wantRedraw(); });
  window.addEventListener('focus', redrawIfFree);
}

/**
 * @param {Parameters<typeof createSync>[0]['store']} store
 * @returns {ReturnType<typeof createSync>|null}
 */
export function startBrowserSync(store) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  const { url, publishableKey } = getConfig().supabase;
  if (!url || !publishableKey) return null;
  // The airline portal with its own server never holds the shared data.
  if (getConfig().airlineServer && location.pathname.includes('/airline-portal/')) return null;
  // Automated browser tests must never write to the real database unless a test points them somewhere.
  if (navigator.webdriver && !(/** @type {any} */ (window).CHECKIN_CONFIG?.supabase)) return null;

  const sync = createSync({
    url,
    key: publishableKey,
    store,
    storage: window.localStorage,
    onRemote: wantRedraw,
    onStatus: (status, detail) => {
      if (status !== 'ok') console.warn(`[sync] ${status}: ${detail || ''}`);
      showStatus(status);
    },
  });

  const tick = () => {
    if (document.visibilityState !== 'visible') return;
    sync.syncNow().then(redrawIfFree);
  };
  setInterval(tick, POLL_MS);
  window.addEventListener('focus', tick);
  window.addEventListener('online', tick);
  setTimeout(tick, 0); // after the app has finished its own start-up
  return sync;
}
