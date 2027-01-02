/**
 * The ⋯ overflow menu — where rare, advanced and destructive actions live.
 *
 * It exists to serve one rule from the UI plan: a screen has exactly one primary action, and
 * `Cancel flight` / `Void` / `Re-scan` / `Reject` are never one stray tap away from it. Five
 * flight cards on a screen used to mean five visible `Cancel flight` buttons; now it means five
 * ⋯ buttons and no accidents.
 *
 * It renders markup and owns open/close only. **Items keep whatever `data-*` attribute the view
 * already wires**, so moving a button into the menu is a markup move, not a rewiring job:
 *
 *   overflowHtml({ items: [{ label: 'Cancel flight', data: { act: 'cancel' }, danger: true }] })
 *   // → <button class="overflow-item danger" data-act="cancel">Cancel flight</button>
 *
 * Call `mountOverflows(root)` after every render; it is idempotent per node.
 * Styling is in shared/ui/actions.css.
 */
import { esc, icon } from './format.js';

/**
 * @typedef {object} OverflowItem
 * @property {string} label           Visible text.
 * @property {Record<string,string>} [data]  `data-*` attributes — how the view wires it.
 * @property {string} [detail]         A quieter second line: what the item does or holds.
 * @property {string} [iconName]      Lucide name (verify it exists in shared/vendor/lucide.min.js).
 * @property {boolean} [danger]       Renders in the danger hue. Pair it with a confirm step.
 * @property {boolean} [disabled]
 */

/**
 * @param {OverflowItem|'-'} it  `'-'` renders a separator.
 * @returns {string}
 */
function itemHtml(it) {
  if (it === '-') return '<div class="overflow-sep" role="separator"></div>';
  const attrs = Object.entries(it.data || {})
    .map(([k, v]) => ` data-${esc(k)}="${esc(v)}"`)
    .join('');
  return `<button type="button" role="menuitem" class="overflow-item${it.danger ? ' danger' : ''}"${attrs}${it.disabled ? ' disabled' : ''}>`
    + `${it.iconName ? icon(it.iconName, 16) : ''}<span>${esc(it.label)}${it.detail ? `<span class="overflow-detail">${esc(it.detail)}</span>` : ''}</span></button>`;
}

/**
 * Markup for one ⋯ menu.
 *
 * Falsy entries are dropped, so a view can write `cond && { label: … }` inline and never guard;
 * the string `'-'` renders a separator. Returns `''` when no real item survives, so a card with
 * nothing in its menu shows no ⋯ at all.
 * @param {object} opts
 * @param {(OverflowItem|'-'|false|null|undefined)[]} opts.items
 * @param {string} [opts.label] Accessible name of the trigger.
 * @param {string} [opts.text] A button with this word instead of the ⋯ (a "Download" menu).
 * @returns {string}
 */
export function overflowHtml({ items, label = 'More actions', text = '' }) {
  const kept = (items || []).filter(Boolean);
  if (!kept.some((i) => i !== '-')) return '';
  return `<div class="overflow" data-overflow>
    <button type="button" class="overflow-btn${text ? ' with-text btn btn-secondary' : ''}" aria-haspopup="true" aria-expanded="false" aria-label="${esc(label)}" title="${esc(label)}">${text ? `${esc(text)}${icon('chevron-down', 16)}` : icon('more-horizontal', 18)}</button>
    <div class="overflow-menu" role="menu" hidden>${kept.map(itemHtml).join('')}</div>
  </div>`;
}

/** @param {Element} wrap @returns {{btn: HTMLElement, menu: HTMLElement}|null} */
function parts(wrap) {
  const btn = /** @type {HTMLElement|null} */ (wrap.querySelector('.overflow-btn'));
  const menu = /** @type {HTMLElement|null} */ (wrap.querySelector('.overflow-menu'));
  return btn && menu ? { btn, menu } : null;
}

/** Close every open ⋯ menu in the document. */
export function closeAllOverflows() {
  openPair = null;
  document.querySelectorAll('[data-overflow]').forEach((wrap) => {
    const p = parts(wrap);
    if (!p) return;
    p.menu.hidden = true;
    p.btn.setAttribute('aria-expanded', 'false');
  });
}

/**
 * Place an open menu against its trigger. The menu is `position: fixed`, so it is immune to a
 * clipping ancestor; the cost is that we place it ourselves — below the trigger when there is
 * room, flipped above when there is not, and always clamped inside the viewport.
 * @param {HTMLElement} btn @param {HTMLElement} menu
 */
function place(btn, menu) {
  const gap = 4;
  const pad = 8;
  const r = btn.getBoundingClientRect();
  const { offsetHeight: mh, offsetWidth: mw } = menu;
  let top = r.bottom + gap;
  if (top + mh > window.innerHeight - pad) top = Math.max(pad, r.top - gap - mh);
  const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
  let left = rtl ? r.left : r.right - mw;
  left = Math.min(Math.max(pad, left), Math.max(pad, window.innerWidth - mw - pad));
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

/** The one menu currently open, so a scroll can move it instead of dismissing it. */
let openPair = null;

let docWired = false;
function wireDocument() {
  if (docWired) return;
  docWired = true;
  // Outside press closes. Presses inside an .overflow are handled by the trigger itself,
  // so ignoring them here is what stops a close-then-reopen flicker.
  document.addEventListener('pointerdown', (e) => {
    const t = /** @type {Element|null} */ (e.target);
    if (t && t.closest && t.closest('[data-overflow]')) return;
    closeAllOverflows();
  });
  // Placement is a snapshot, so a scroll or resize invalidates it. Re-place rather than close:
  // clicking an item can itself scroll the page, and dismissing the menu on that scroll makes
  // the item unclickable. Only a trigger that has left the viewport closes its menu.
  const reposition = () => {
    if (!openPair) return;
    const r = openPair.btn.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) { closeAllOverflows(); return; }
    place(openPair.btn, openPair.menu);
  };
  document.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('[data-overflow] .overflow-btn[aria-expanded="true"]');
    if (!open) return;
    closeAllOverflows();
    /** @type {HTMLElement} */ (open).focus({ preventScroll: true });
  });
}

/**
 * Wire every ⋯ menu inside `root`. Safe to call after each render — already-wired nodes are
 * skipped, and nodes thrown away by a re-render simply stop existing.
 * @param {ParentNode|null} root
 */
export function mountOverflows(root) {
  if (!root) return;
  wireDocument();
  root.querySelectorAll('[data-overflow]').forEach((wrap) => {
    const el = /** @type {HTMLElement} */ (wrap);
    if (el.dataset.overflowWired) return;
    el.dataset.overflowWired = '1';
    const p = parts(el);
    if (!p) return;
    p.btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = p.btn.getAttribute('aria-expanded') === 'true';
      closeAllOverflows();
      if (wasOpen) return;
      p.menu.hidden = false;
      place(p.btn, p.menu);
      openPair = p;
      p.btn.setAttribute('aria-expanded', 'true');
      /** @type {HTMLElement|null} */ (p.menu.querySelector('.overflow-item:not(:disabled)'))?.focus({ preventScroll: true });
    });
    // An item's own handler lives on the view, which listens for its data-* attribute. Closing
    // here does not remove the node, so that handler still runs on the same click.
    p.menu.addEventListener('click', (e) => {
      const t = /** @type {Element|null} */ (e.target);
      if (t && t.closest && t.closest('.overflow-item')) closeAllOverflows();
    });
  });
}
