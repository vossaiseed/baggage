import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * `shared/ui/theme.js` is the only place the theme preference is read or written.
 * It runs in the browser, so these tests stand up the small slice of DOM it touches:
 * one <html> element, a localStorage, and a matchMedia whose answer we control.
 */

/** @type {{ stored: Record<string, string>, osDark: boolean, osListeners: Function[], throwOnStorage: boolean }} */
let env;

function installDom() {
  const root = {
    attrs: /** @type {Record<string, string>} */ ({}),
    style: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; },
  };
  globalThis.document = /** @type {any} */ ({
    documentElement: root,
    querySelector: () => null,
  });
  globalThis.window = /** @type {any} */ ({
    matchMedia: (q) => ({
      matches: q.includes('dark') && env.osDark,
      addEventListener: (_evt, fn) => env.osListeners.push(fn),
    }),
  });
  globalThis.localStorage = /** @type {any} */ ({
    getItem: (k) => { if (env.throwOnStorage) throw new Error('blocked'); return env.stored[k] ?? null; },
    setItem: (k, v) => { if (env.throwOnStorage) throw new Error('blocked'); env.stored[k] = v; },
  });
  return root;
}

/** Each test gets a fresh module: theme.js caches its OS subscription at module scope. */
async function load() {
  vi.resetModules();
  return import('../../shared/ui/theme.js');
}

let root;
beforeEach(() => {
  env = { stored: {}, osDark: false, osListeners: [], throwOnStorage: false };
  root = installDom();
});

describe('theme mode', () => {
  it('defaults to following the OS', async () => {
    const t = await load();
    expect(t.getThemeMode()).toBe('system');
    expect(t.resolvedTheme()).toBe('light');
    env.osDark = true;
    expect(t.resolvedTheme()).toBe('dark');
  });

  it('an explicit mode wins over the OS', async () => {
    const t = await load();
    env.osDark = true;
    expect(t.setThemeMode('light')).toBe('light');
    expect(t.resolvedTheme()).toBe('light');
    env.osDark = false;
    expect(t.setThemeMode('dark')).toBe('dark');
    expect(t.resolvedTheme()).toBe('dark');
  });

  it('stamps the resolved theme on <html>, never the mode', async () => {
    const t = await load();
    t.setThemeMode('system');
    expect(root.getAttribute('data-theme')).toBe('light');
    env.osDark = true;
    t.setThemeMode('system');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
  });

  it('persists the mode under its own key, not the app store', async () => {
    const t = await load();
    t.setThemeMode('dark');
    expect(env.stored).toEqual({ rabel_theme: 'dark' });
    expect(env.stored.rabel_v7).toBeUndefined();
  });

  it('reads a stored mode back, and ignores a junk one', async () => {
    env.stored.rabel_theme = 'dark';
    expect((await load()).getThemeMode()).toBe('dark');
    env.stored.rabel_theme = 'neon';
    expect((await load()).getThemeMode()).toBe('system');
  });

  it('an unknown mode is stored as the default rather than kept', async () => {
    const t = await load();
    t.setThemeMode(/** @type {any} */ ('neon'));
    expect(t.getThemeMode()).toBe('system');
  });

  it('survives storage being blocked — the pick still applies, it just will not persist', async () => {
    env.throwOnStorage = true;
    const t = await load();
    expect(() => t.setThemeMode('dark')).not.toThrow();
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(t.getThemeMode()).toBe('system');
  });
});

describe('toggle', () => {
  it('flips light ⇄ dark and always lands on an explicit mode', async () => {
    const t = await load();
    expect(t.toggleTheme()).toBe('dark');
    expect(t.getThemeMode()).toBe('dark');
    expect(t.toggleTheme()).toBe('light');
    expect(t.getThemeMode()).toBe('light');
  });

  it('flipping away from "system" pins what you see, it does not re-enter system', async () => {
    const t = await load();
    env.osDark = true;
    expect(t.getThemeMode()).toBe('system');
    expect(t.toggleTheme()).toBe('light');
    expect(t.getThemeMode()).toBe('light');
  });
});

describe('following the OS', () => {
  it('initTheme subscribes once and repaints while the mode is "system"', async () => {
    const t = await load();
    t.initTheme();
    t.initTheme();
    expect(env.osListeners).toHaveLength(1);

    env.osDark = true;
    env.osListeners[0]();
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('stops following once the user picks a mode', async () => {
    const t = await load();
    t.initTheme();
    t.setThemeMode('light');
    env.osDark = true;
    env.osListeners[0]();
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('notifies subscribers with both the mode and what it resolved to', async () => {
    const t = await load();
    const seen = [];
    const off = t.onThemeChange((mode, resolved) => seen.push([mode, resolved]));
    t.setThemeMode('dark');
    off();
    t.setThemeMode('light');
    expect(seen).toEqual([['dark', 'dark']]);
  });
});
