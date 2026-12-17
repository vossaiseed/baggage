/**
 * Shared navigation chrome for the departure apps that have a sidebar.
 *
 * The apps still render their own `#nav-list` (each has its own menu and wiring); this module
 * enhances whatever is there, so a menu item is declared in exactly one place:
 *
 *   • desktop (≥1024px)  a collapse/expand button; the choice is remembered per device in its
 *                        OWN key `rabel_nav`, not in `rabel_v7`, so "Reset demo data" cannot
 *                        change it (same reason as `rabel_theme`). Default: expanded ≥1280px,
 *                        icon rail below that.
 *   • tablet (768–1023)  always the icon rail; the button opens the full menu as an overlay
 *                        (scrim, Esc closes) that is never saved.
 *   • phone  (≤767)      the sidebar is replaced by a bottom tab bar: the first four items plus
 *                        "More" (a bottom sheet) when there are more than five.
 *
 * Call `mountNav()` after the shell has been written to the page. Call `setNavBadges()` any time
 * to put a count on a menu item. `docs/ui-dashboard-plan.md` Phases B and C.
 */

export const NAV_KEY = 'rabel_nav';
/** Widths where the layout changes (kept in step with `sidebar.css`). */
export const BREAKPOINT_PHONE = 768;
export const BREAKPOINT_DESKTOP = 1024;
export const BREAKPOINT_WIDE = 1280;

/**
 * What the sidebar looks like at a given width. A saved choice only counts on a desktop-size
 * screen: a tablet is always the rail, so a choice made on a big monitor never opens a menu over
 * a small screen. Pure — unit-tested.
 * @param {number} width
 * @param {string|null} pref
 * @returns {'expanded'|'collapsed'}
 */
export function resolveNavState(width, pref) {
  if (width >= BREAKPOINT_DESKTOP) {
    if (pref === 'expanded' || pref === 'collapsed') return pref;
    return width >= BREAKPOINT_WIDE ? 'expanded' : 'collapsed';
  }
  return 'collapsed';
}

/**
 * Which menu items sit on the phone tab bar and which go behind "More". Up to five items all
 * fit; more than that and the first four stay, the rest move into the sheet. Pure — unit-tested.
 * @template T
 * @param {T[]} items
 * @param {number} [slots]
 * @returns {{ primary: T[], more: T[] }}
 */
export function primarySplit(items, slots = 4) {
  if (items.length <= slots + 1) return { primary: items.slice(), more: [] };
  return { primary: items.slice(0, slots), more: items.slice(slots) };
}

/* ── saved choice ─────────────────────────────────────────────────────────── */
function readPref() {
  try { const v = localStorage.getItem(NAV_KEY); return v === 'expanded' || v === 'collapsed' ? v : null; } catch { return null; }
}
function writePref(v) { try { localStorage.setItem(NAV_KEY, v); } catch { /* private mode: the choice just isn't kept */ } }

/* ── badges ───────────────────────────────────────────────────────────────── */
/** @type {Record<string, number>} menu href → count, survives the menu being re-rendered */
let badges = {};
let refresh = () => {};

/**
 * Put a count on menu items. Keys are the item's `href` (`'#/exceptions'`); a missing key or 0
 * clears the badge. Replaces the whole map, so pass every badge each time.
 * @param {Record<string, number>} map
 */
export function setNavBadges(map) {
  if (!adoptBadges(map)) return;
  refresh();
}

/** Keep only positive counts; true when they differ from what is shown now. */
function adoptBadges(map) {
  /** @type {Record<string, number>} */
  const next = {};
  for (const [k, v] of Object.entries(map || {})) if (Number(v) > 0) next[k] = Number(v);
  if (JSON.stringify(next) === JSON.stringify(badges)) return false;
  badges = next;
  return true;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badgeText = (n) => (n > 99 ? '99+' : String(n));

const CHEVRON = '<svg class="nav-toggle-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const MORE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>';

/** @type {null | (() => void)} */
let teardown = null;

/**
 * Enhance the freshly mounted shell. Safe to call again after the shell is rebuilt (login →
 * logout → login): it removes its previous listeners first. Does nothing on a page without a
 * sidebar (the Window Monitor).
 *
 * @param {{ badges?: () => Record<string, number> }} [opts] `badges` is asked for the menu counts
 *   (`{ '#/exceptions': 3 }`) each time the menu is drawn and every few seconds, so a count follows
 *   the data without the app wiring its own timer.
 */
export function mountNav({ badges: source } = {}) {
  if (teardown) { teardown(); teardown = null; }
  const shell = document.getElementById('app-shell');
  const side = shell?.querySelector('.sidebar');
  const list = document.getElementById('nav-list');
  if (!shell || !side || !list) return;

  const cleanups = [];
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); };

  /* ── sidebar head: brand + collapse button ─────────────────────────────── */
  const head = document.createElement('div');
  head.className = 'sidebar-head';
  const brand = side.querySelector('.brand');
  side.insertBefore(head, side.firstChild);
  if (brand) head.appendChild(brand);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nav-toggle';
  toggle.id = 'nav-toggle';
  toggle.setAttribute('aria-controls', 'nav-list');
  toggle.innerHTML = CHEVRON;
  head.appendChild(toggle);

  /* ── the logo on the phone top bar (the sidebar's lockup is gone there) ── */
  const identity = shell.querySelector('.topbar-identity');
  const mark = document.createElement('span');
  mark.className = 'topbar-mark';
  mark.setAttribute('aria-hidden', 'true');
  if (identity) identity.insertBefore(mark, identity.firstChild);

  /* ── tab bar, "More" sheet, tablet scrim, keyboard tooltip ─────────────── */
  const tabbar = document.createElement('nav');
  tabbar.className = 'tabbar';
  tabbar.setAttribute('aria-label', 'Primary');
  const scrim = document.createElement('div');
  scrim.className = 'nav-scrim';
  const sheet = document.createElement('div');
  sheet.className = 'more-sheet';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'More');
  const tip = document.createElement('div');
  tip.className = 'nav-tip';
  tip.setAttribute('aria-hidden', 'true');
  tip.hidden = true;
  shell.append(scrim);
  document.body.append(tabbar, sheet, tip);
  cleanups.push(() => { tabbar.remove(); sheet.remove(); tip.remove(); scrim.remove(); });

  const isRail = () => shell.dataset.nav === 'collapsed' && !shell.hasAttribute('data-nav-open');

  /** The menu's own links, in order. */
  const links = () => /** @type {HTMLAnchorElement[]} */ (Array.from(list.querySelectorAll('a.nav-item')));
  const labelOf = (a) => (a.querySelector('.nav-label-text')?.textContent || a.getAttribute('title') || a.textContent || '').trim();

  function applyState() {
    const w = window.innerWidth;
    const state = resolveNavState(w, readPref());
    shell.dataset.nav = state;
    // the overlay only exists on a tablet
    if (w >= BREAKPOINT_DESKTOP || w < BREAKPOINT_PHONE) shell.removeAttribute('data-nav-open');
    const open = state === 'expanded' || shell.hasAttribute('data-nav-open');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Collapse menu' : 'Expand menu');
    toggle.title = open ? 'Collapse menu  ( [ )' : 'Expand menu  ( [ )';
    toggle.hidden = w < BREAKPOINT_PHONE;
  }

  function pullBadges() {
    if (!source) return false;
    try { return adoptBadges(source()); } catch { return false; } // a count that cannot be read is simply not shown
  }

  function syncMenu() {
    pullBadges();
    const items = links();
    items.forEach((a) => {
      a.dataset.tip = labelOf(a);
      const n = badges[a.getAttribute('href') || ''] || 0;
      let b = /** @type {HTMLElement|null} */ (a.querySelector(':scope > .nav-badge'));
      if (n > 0) {
        if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; a.appendChild(b); }
        b.textContent = badgeText(n);
        b.setAttribute('aria-label', `${n} waiting`);
      } else if (b) b.remove();
    });
    renderTabs(items);
  }

  function tabHtml(a) {
    const href = a.getAttribute('href') || '#/';
    const n = badges[href] || 0;
    const cur = a.getAttribute('aria-current') === 'page';
    return `<a class="tab-item" href="${esc(href)}" data-for="${esc(href)}"${cur ? ' aria-current="page"' : ''}>`
      + `<span class="tab-icon">${a.querySelector('svg')?.outerHTML || ''}${n > 0 ? `<span class="nav-badge" aria-label="${n} waiting">${badgeText(n)}</span>` : ''}</span>`
      + `<span class="tab-label">${esc(labelOf(a))}</span></a>`;
  }

  function renderTabs(items) {
    const { primary, more } = primarySplit(items);
    const moreCur = more.some((a) => a.getAttribute('aria-current') === 'page');
    const moreCount = more.reduce((s, a) => s + (badges[a.getAttribute('href') || ''] || 0), 0);
    tabbar.innerHTML = primary.map(tabHtml).join('')
      + (more.length ? `<button type="button" class="tab-item tab-more" aria-haspopup="dialog" aria-expanded="${!sheet.hidden}"${moreCur ? ' aria-current="page"' : ''}>`
        + `<span class="tab-icon">${MORE_ICON}${moreCount > 0 ? `<span class="nav-badge" aria-label="${moreCount} waiting">${badgeText(moreCount)}</span>` : ''}</span><span class="tab-label">More</span></button>` : '');
    sheet.innerHTML = `<div class="more-sheet-panel"><div class="more-sheet-grip" aria-hidden="true"></div>`
      + `<div class="more-sheet-title">More</div>`
      + `<div class="more-sheet-list">${more.map((a) => {
        const href = a.getAttribute('href') || '#/';
        const n = badges[href] || 0;
        return `<a class="more-item" href="${esc(href)}" data-for="${esc(href)}"${a.getAttribute('aria-current') === 'page' ? ' aria-current="page"' : ''}>`
          + `${a.querySelector('svg')?.outerHTML || ''}<span>${esc(labelOf(a))}</span>${n > 0 ? `<span class="nav-badge">${badgeText(n)}</span>` : ''}</a>`;
      }).join('')}</div></div>`;
    /** @type {any} */ (window).lucide?.createIcons?.();
  }

  refresh = syncMenu;

  /* ── interactions ──────────────────────────────────────────────────────── */
  function toggleNav() {
    const w = window.innerWidth;
    if (w < BREAKPOINT_PHONE) return;
    if (w >= BREAKPOINT_DESKTOP) {
      writePref(shell.dataset.nav === 'expanded' ? 'collapsed' : 'expanded');
    } else if (shell.hasAttribute('data-nav-open')) shell.removeAttribute('data-nav-open');
    else shell.setAttribute('data-nav-open', '');
    applyState();
  }

  let sheetOpener = null;
  function openSheet(opener) {
    sheetOpener = opener || null;
    sheet.hidden = false;
    tabbar.querySelector('.tab-more')?.setAttribute('aria-expanded', 'true');
    /** @type {HTMLElement|null} */ (sheet.querySelector('.more-item'))?.focus();
  }
  function closeSheet(restore = true) {
    if (sheet.hidden) return;
    sheet.hidden = true;
    tabbar.querySelector('.tab-more')?.setAttribute('aria-expanded', 'false');
    if (restore) /** @type {HTMLElement|null} */ (sheetOpener)?.focus?.();
  }

  on(toggle, 'click', toggleNav);
  on(scrim, 'click', () => { shell.removeAttribute('data-nav-open'); applyState(); });
  on(document, 'keydown', (e) => {
    const ev = /** @type {KeyboardEvent} */ (e);
    if (ev.key === 'Escape') {
      if (!sheet.hidden) closeSheet();
      else if (shell.hasAttribute('data-nav-open')) { shell.removeAttribute('data-nav-open'); applyState(); toggle.focus(); }
      return;
    }
    const t = /** @type {HTMLElement|null} */ (ev.target);
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (ev.key === '[' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !typing) { ev.preventDefault(); toggleNav(); }
  });
  on(window, 'resize', () => { applyState(); closeSheet(false); });

  // a menu link on a tablet overlay closes it
  on(list, 'click', (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest('a.nav-item') && shell.hasAttribute('data-nav-open')) { shell.removeAttribute('data-nav-open'); applyState(); }
  });

  // tab bar and sheet: hand the click to the real menu link, so each app's own wiring still runs
  const forward = (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const more = el.closest('.tab-more');
    if (more) { e.preventDefault(); if (sheet.hidden) openSheet(more); else closeSheet(); return; }
    const a = /** @type {HTMLElement|null} */ (el.closest('a[data-for]'));
    if (!a) return;
    e.preventDefault();
    closeSheet(false);
    const real = links().find((x) => x.getAttribute('href') === a.dataset.for);
    if (real) real.click(); else location.hash = a.dataset.for || '#/';
  };
  on(tabbar, 'click', forward);
  on(sheet, 'click', (e) => {
    if (/** @type {HTMLElement} */ (e.target) === sheet) { closeSheet(); return; }
    forward(e);
  });

  // keyboard users get the label the rail hides (a mouse user has the native title tooltip)
  on(side, 'focusin', (e) => {
    const a = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest?.('a.nav-item'));
    if (!a || !isRail() || !a.matches(':focus-visible')) return;
    const r = a.getBoundingClientRect();
    tip.textContent = a.dataset.tip || '';
    tip.style.top = `${Math.round(r.top + r.height / 2)}px`;
    tip.style.insetInlineStart = `${Math.round(r.right + 10)}px`;
    tip.hidden = false;
  });
  on(side, 'focusout', () => { tip.hidden = true; });

  // the apps re-render the menu on every route change: keep tabs, badges and tips in step
  const observer = new MutationObserver(syncMenu);
  observer.observe(list, { childList: true });
  cleanups.push(() => observer.disconnect());

  if (source) {
    const timer = setInterval(() => { if (pullBadges()) syncMenu(); }, 5000);
    cleanups.push(() => clearInterval(timer));
  }

  applyState();
  syncMenu();
  teardown = () => { cleanups.forEach((fn) => fn()); refresh = () => {}; };
}
