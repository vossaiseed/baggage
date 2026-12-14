/**
 * Theme preference — shared by every Check In role app.
 *
 * Three modes: 'light', 'dark' and 'system' (the default, which follows the OS
 * and keeps following it as it changes). The chosen mode is stamped on
 * `<html data-theme="light|dark">`, which is what `shared/ui/theme.css` keys off.
 *
 * This is a per-device display preference, not demo data, so it lives in its own
 * localStorage key rather than in `shared/store.js` — "Reset demo data" must not
 * throw the operator back into a theme they did not pick, and the login screen
 * needs the right theme before there is any session to read.
 *
 * Each app's `index.html` applies the stored mode in a tiny inline script before
 * first paint; this module owns every change after that.
 */

/** @typedef {'light'|'dark'|'system'} ThemeMode */

/** @type {readonly ThemeMode[]} */
export const THEME_MODES = Object.freeze(['light', 'dark', 'system']);

const STORAGE_KEY = 'rabel_theme';
const DEFAULT_MODE = 'system';

/** @type {Set<(mode: ThemeMode, resolved: 'light'|'dark') => void>} */
const listeners = new Set();
let mediaQuery = null;

/** Private browsing and file:// can both throw on localStorage; the theme is never worth a crash. */
function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return THEME_MODES.includes(/** @type {ThemeMode} */ (raw)) ? /** @type {ThemeMode} */ (raw) : null;
  } catch { return null; }
}

function writeStored(mode) {
  try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* preference simply won't persist */ }
}

/** @returns {ThemeMode} the mode the user picked, or 'system' if they never did */
export function getThemeMode() {
  return readStored() || DEFAULT_MODE;
}

/** @returns {boolean} whether the OS currently asks for dark */
export function prefersDark() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

/**
 * The theme actually on screen: 'system' resolved against the OS setting.
 * @param {ThemeMode} [mode]
 * @returns {'light'|'dark'}
 */
export function resolvedTheme(mode = getThemeMode()) {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return prefersDark() ? 'dark' : 'light';
}

/** Stamps the resolved theme on <html> and keeps the browser chrome in step. @param {ThemeMode} mode */
function apply(mode) {
  const resolved = resolvedTheme(mode);
  const root = document.documentElement;
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0B1120' : '#FFFFFF');
  listeners.forEach((fn) => fn(mode, resolved));
}

/**
 * Stores a mode and applies it immediately.
 * @param {ThemeMode} mode
 * @returns {'light'|'dark'} the theme now on screen
 */
export function setThemeMode(mode) {
  const next = THEME_MODES.includes(mode) ? mode : DEFAULT_MODE;
  writeStored(next);
  apply(next);
  return resolvedTheme(next);
}

/** Flips light ⇄ dark. An explicit flip always lands on an explicit mode, never back on 'system'. @returns {'light'|'dark'} */
export function toggleTheme() {
  return setThemeMode(resolvedTheme() === 'dark' ? 'light' : 'dark');
}

/**
 * Applies the stored mode and starts following the OS while the mode is 'system'.
 * Safe to call more than once (each app shell calls it on boot).
 * @returns {'light'|'dark'}
 */
export function initTheme() {
  const mode = getThemeMode();
  apply(mode);
  if (!mediaQuery && typeof window !== 'undefined' && window.matchMedia) {
    mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onOsChange = () => { if (getThemeMode() === 'system') apply('system'); };
    // Safari < 14 only has the deprecated form.
    if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', onOsChange);
    else mediaQuery.addListener?.(onOsChange);
  }
  return resolvedTheme(mode);
}

/**
 * Subscribes to theme changes (so an open menu can restyle its own control).
 * @param {(mode: ThemeMode, resolved: 'light'|'dark') => void} fn
 * @returns {() => void} unsubscribe
 */
export function onThemeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** @param {ThemeMode} mode @returns {string} the label shown in the menu */
export function themeModeLabel(mode) {
  return { light: 'Light', dark: 'Dark', system: 'System' }[mode] || 'System';
}
