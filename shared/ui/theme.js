/**
 * Light / Dark mode for every console. The choice is one localStorage value shared by all the apps
 * (same origin), applied as `data-theme` on <html>; `shared/ui/theme.css` does the rest and
 * `shared/ui/theme-init.js` applies it before first paint. Light is the default.
 *
 * Use: put `themeToggleHtml()` in the top bar, then call `mountThemeToggle()` after the shell is rendered.
 */
export const THEME_KEY = 'checkin_theme';

/** @param {unknown} v @returns {'light'|'dark'|null} */
export function normalizeTheme(v) { return v === 'dark' || v === 'light' ? v : null; }

/** @returns {'light'|'dark'|null} the saved choice, if any */
export function storedTheme() {
  try { return normalizeTheme(localStorage.getItem(THEME_KEY)); } catch { return null; }
}

/** @returns {'light'|'dark'} what is showing now */
export function currentTheme() {
  return normalizeTheme(document.documentElement.dataset.theme) || storedTheme() || 'light';
}

/** Paints a theme (no saving) and tints the browser UI to match. @param {'light'|'dark'} theme */
export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = /** @type {HTMLMetaElement|null} */ (document.querySelector('meta[name="theme-color"]'));
  if (meta) {
    if (!meta.dataset.light) meta.dataset.light = meta.content;
    meta.content = theme === 'dark' ? '#0B1220' : meta.dataset.light;
  }
}

/** Saves and applies a theme. @param {'light'|'dark'} theme */
export function setTheme(theme) {
  const t = normalizeTheme(theme) || 'light';
  try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode: it still applies for this visit */ }
  applyTheme(t);
}

const SVG = 'viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

/** @returns {string} the toggle button: a moon in Light mode, a sun in Dark mode (CSS swaps them) */
export function themeToggleHtml() {
  return `<button type="button" class="btn btn-ghost btn-icon theme-toggle" id="theme-btn" aria-label="Dark mode" aria-pressed="false" title="Switch to dark mode">
    <svg class="theme-ico theme-ico-moon" ${SVG}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
    <svg class="theme-ico theme-ico-sun" ${SVG}><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
  </button>`;
}

let teardown = null;

/**
 * Wires the button from themeToggleHtml(). Safe to call again after the shell is rebuilt; another open
 * tab or console changing the theme is followed too.
 */
export function mountThemeToggle() {
  teardown?.();
  const ac = new AbortController();
  teardown = () => ac.abort();
  const btn = document.getElementById('theme-btn');
  if (!btn) return;
  const paint = () => {
    const dark = currentTheme() === 'dark';
    btn.setAttribute('aria-pressed', String(dark));
    btn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  };
  btn.addEventListener('click', () => { setTheme(currentTheme() === 'dark' ? 'light' : 'dark'); paint(); }, { signal: ac.signal });
  window.addEventListener('storage', (e) => {
    if (e.key !== THEME_KEY) return;
    applyTheme(normalizeTheme(e.newValue) || 'light');
    paint();
  }, { signal: ac.signal });
  paint();
}
