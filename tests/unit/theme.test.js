import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { THEME_KEY, normalizeTheme } from '../../shared/ui/theme.js';

describe('light / dark mode', () => {
  it('only "light" and "dark" are themes; anything else means "not chosen"', () => {
    expect(normalizeTheme('dark')).toBe('dark');
    expect(normalizeTheme('light')).toBe('light');
    for (const v of [null, undefined, '', 'auto', 'DARK', 1, {}]) expect(normalizeTheme(v)).toBeNull();
  });

  it('the early head script reads the same storage key as the module, and defaults to light', () => {
    const init = readFileSync(new URL('../../shared/ui/theme-init.js', import.meta.url), 'utf8');
    expect(init).toContain(`'${THEME_KEY}'`);
    expect(init).toMatch(/=== 'dark' \? 'dark' : 'light'/);
  });
});
