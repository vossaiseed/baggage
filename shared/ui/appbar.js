/**
 * Top-bar identity cluster — shared by every Check In role app.
 *
 * Gives each shell the three pieces it was missing: a quick light/dark button,
 * an initials avatar naming who is signed in, and one menu holding the role,
 * the employee id, the three-way theme control and Sign out. Sign out lives in
 * the menu so the bar's right-hand side is one tidy cluster instead of a
 * full-weight destructive button competing with the page's own actions.
 *
 * Usage from an app shell:
 *   <header class="topbar">
 *     <div class="topbar-identity">…badges, name, workstation…</div>
 *     <div class="topbar-actions">
 *       …app-specific extras (shift timer, bell)…
 *       ${themeToggleHtml()}
 *       ${userChipHtml({ name, roleLabel })}
 *     </div>
 *   </header>
 * then once, after the shell is in the DOM:
 *   mountAppbar({ name, roleLabel, employeeId, onLogout: () => … });
 */

import { getThemeMode, setThemeMode, toggleTheme, resolvedTheme, initTheme, onThemeChange, THEME_MODES, themeModeLabel } from './theme.js';

/** @param {unknown} s @returns {string} escaped for innerHTML text nodes */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** @param {string} name @param {number} [size] @returns {string} lucide placeholder markup */
function icon(name, size = 20) {
  return `<i data-lucide="${esc(name)}" style="width:${size}px;height:${size}px;display:inline-block" aria-hidden="true"></i>`;
}

/** The apps draw icons with the lucide UMD bundle, which has no types here. */
const renderIcons = () => /** @type {any} */ (window).lucide?.createIcons?.();

/**
 * Up to two initials from a person's name. Falls back to a dash so the circle
 * is never empty for a session with no name on it.
 * @param {string} name
 * @returns {string}
 */
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  const letters = parts.length === 1 ? parts[0].slice(0, 2) : `${parts[0][0]}${parts[parts.length - 1][0]}`;
  return letters.toUpperCase();
}

/** @param {string} name @param {{large?:boolean}} [opts] @returns {string} */
export function avatarHtml(name, opts = {}) {
  return `<span class="avatar ${opts.large ? 'avatar-lg' : ''}" aria-hidden="true">${esc(initials(name))}</span>`;
}

/** The quick light⇄dark button. Its glyph is re-rendered on every theme change. @returns {string} */
export function themeToggleHtml() {
  const dark = resolvedTheme() === 'dark';
  return `<button type="button" class="btn btn-ghost btn-icon" id="theme-toggle"
    aria-label="${dark ? 'Switch to light theme' : 'Switch to dark theme'}" title="${dark ? 'Light theme' : 'Dark theme'}"
    >${icon(dark ? 'sun' : 'moon', 20)}</button>`;
}

/**
 * The avatar + name button that opens the menu.
 * @param {{name?:string, roleLabel?:string}} opts
 * @returns {string}
 */
export function userChipHtml(opts = {}) {
  const name = opts.name || '';
  return `
    <div class="user-menu-wrap">
      <button type="button" class="user-chip" id="user-chip" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu for ${esc(name || 'this session')}">
        ${avatarHtml(name)}
        <span class="user-chip-text">
          <span class="user-chip-name">${esc(name)}</span>
          ${opts.roleLabel ? `<span class="user-chip-role">${esc(opts.roleLabel)}</span>` : ''}
        </span>
        <span class="user-chip-caret">${icon('chevron-down', 16)}</span>
      </button>
    </div>`;
}

/* ===================== Mounting ===================== */

let openMenu = null;
let docHandlersBound = false;
let themeOnlyBound = false;

/** @returns {void} */
export function closeUserMenu() {
  openMenu?.remove();
  openMenu = null;
  document.getElementById('user-chip')?.setAttribute('aria-expanded', 'false');
}

/**
 * The "Theme  [Light|Dark|Sys]" row, for an app that keeps its own account
 * dropdown (the shells that also carry demo-mode tooling) rather than the
 * menu `mountAppbar` builds. Pair it with `wireThemeRow`.
 * @returns {string}
 */
export function themeRowHtml() {
  return `<div class="menu-row" data-theme-row>
      <span class="menu-row-label">${icon('sun-moon', 18)} Theme</span>
      ${themeSegHtml()}
    </div>`;
}

/**
 * Wires a `themeRowHtml()` inside an app-owned dropdown. Clicks on the segment
 * are swallowed so the host dropdown's own handler doesn't close the menu —
 * picking a theme should let you see the result without reopening.
 * @param {Element|null} root the dropdown element holding the row
 * @returns {void}
 */
export function wireThemeRow(root) {
  root?.querySelectorAll('[data-theme-mode]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setThemeMode(/** @type {any} */ (b.getAttribute('data-theme-mode')));
    root.querySelectorAll('[data-theme-mode]').forEach((other) => {
      other.setAttribute('aria-pressed', String(other.getAttribute('data-theme-mode') === getThemeMode()));
    });
  }));
}

function themeSegHtml() {
  const mode = getThemeMode();
  return `<div class="theme-seg" role="group" aria-label="Theme">${THEME_MODES.map((m) => `
    <button type="button" data-theme-mode="${m}" aria-pressed="${m === mode}" title="${themeModeLabel(m)} theme">${themeModeLabel(m).slice(0, m === 'system' ? 3 : 5)}</button>`).join('')}</div>`;
}

/** Repaints the quick toggle's glyph and the menu's segment after any theme change. */
function syncThemeControls() {
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    const dark = resolvedTheme() === 'dark';
    btn.innerHTML = icon(dark ? 'sun' : 'moon', 20);
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    btn.setAttribute('title', dark ? 'Light theme' : 'Dark theme');
  }
  openMenu?.querySelectorAll('[data-theme-mode]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-mode') === getThemeMode()));
  });
  renderIcons();
}

/**
 * Wires just the theme button, for the bare screens that have no account menu —
 * the login views. Without this a night-shift operator would be stuck in whatever
 * theme the device last resolved until they were signed in.
 * @returns {void}
 */
export function mountThemeToggle() {
  initTheme();
  syncThemeControls();
  document.getElementById('theme-toggle')?.addEventListener('click', (e) => { e.stopPropagation(); toggleTheme(); });
  if (!themeOnlyBound) { themeOnlyBound = true; onThemeChange(() => syncThemeControls()); }
}

/** @returns {string} the toggle, parked in the corner of a bare screen */
export function bareThemeToggleHtml() {
  return `<div class="bare-theme-toggle">${themeToggleHtml()}</div>`;
}

/**
 * Wires the theme button and the account menu into a shell that is already in the DOM.
 * Call once per shell mount; calling it again after a re-mount is safe.
 *
 * @param {{
 *   name?: string,
 *   roleLabel?: string,
 *   employeeId?: string,
 *   meta?: string,
 *   extraItemsHtml?: string,
 *   onItem?: (action: string) => void,
 *   onLogout: () => void,
 * }} opts
 *   `extraItemsHtml` lets an app add its own `.menu-item` buttons (each with a
 *   `data-act`) above the separator — the Admin console's "Reset demo data", say;
 *   their clicks arrive on `onItem`.
 * @returns {void}
 */
export function mountAppbar(opts) {
  initTheme();
  syncThemeControls();

  document.getElementById('theme-toggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleTheme();
  });

  const chip = document.getElementById('user-chip');
  chip?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (openMenu) { closeUserMenu(); return; }
    openUserMenu(opts);
  });

  if (!docHandlersBound) {
    docHandlersBound = true;
    document.addEventListener('click', (e) => {
      if (!(/** @type {Element} */ (e.target)).closest?.('.user-menu, #user-chip')) closeUserMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeUserMenu(); });
    onThemeChange(() => syncThemeControls());
  }
}

/** @param {Parameters<typeof mountAppbar>[0]} opts */
function openUserMenu(opts) {
  const chip = document.getElementById('user-chip');
  if (!chip) return;
  chip.setAttribute('aria-expanded', 'true');
  const metaLine = [opts.roleLabel, opts.employeeId, opts.meta].filter(Boolean).join(' · ');

  const menu = document.createElement('div');
  menu.className = 'user-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <div class="user-menu-head">
      ${avatarHtml(opts.name || '', { large: true })}
      <span class="who">
        <span class="who-name">${esc(opts.name || 'Signed in')}</span>
        ${metaLine ? `<span class="who-meta">${esc(metaLine)}</span>` : ''}
      </span>
    </div>
    <div class="menu-row">
      <span class="menu-row-label">${icon('sun-moon', 18)} Theme</span>
      ${themeSegHtml()}
    </div>
    ${opts.extraItemsHtml || ''}
    <div class="user-menu-sep"></div>
    <button type="button" class="menu-item menu-item-danger" role="menuitem" data-act="logout">${icon('log-out', 18)} Sign out</button>`;

  chip.parentElement.appendChild(menu);
  openMenu = menu;
  renderIcons();

  menu.addEventListener('click', (e) => {
    const target = /** @type {Element} */ (e.target);
    const mode = target.closest('[data-theme-mode]')?.getAttribute('data-theme-mode');
    if (mode) { setThemeMode(/** @type {any} */ (mode)); return; }
    const act = target.closest('[data-act]')?.getAttribute('data-act');
    if (!act) return;
    if (act === 'logout') { closeUserMenu(); opts.onLogout(); return; }
    closeUserMenu();
    opts.onItem?.(act);
  });

  menu.querySelector('button')?.focus();
}
