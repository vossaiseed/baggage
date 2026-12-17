import { describe, it, expect } from 'vitest';
import { resolveNavState, primarySplit } from '../../shared/ui/nav.js';

describe('resolveNavState', () => {
  it('is the rail on every tablet and phone, whatever was saved', () => {
    for (const w of [390, 767, 768, 900, 1023]) {
      expect(resolveNavState(w, null)).toBe('collapsed');
      expect(resolveNavState(w, 'expanded')).toBe('collapsed');
    }
  });
  it('defaults to expanded on a wide desktop and the rail on a laptop', () => {
    expect(resolveNavState(1440, null)).toBe('expanded');
    expect(resolveNavState(1280, null)).toBe('expanded');
    expect(resolveNavState(1279, null)).toBe('collapsed');
    expect(resolveNavState(1024, null)).toBe('collapsed');
  });
  it('honours a saved choice on a desktop-size screen', () => {
    expect(resolveNavState(1100, 'expanded')).toBe('expanded');
    expect(resolveNavState(1600, 'collapsed')).toBe('collapsed');
  });
  it('ignores a value it does not know', () => {
    expect(resolveNavState(1600, 'sideways')).toBe('expanded');
  });
});

describe('primarySplit', () => {
  const n = (k) => Array.from({ length: k }, (_, i) => i + 1);
  it('keeps up to five items on the bar', () => {
    for (const k of [0, 1, 3, 5]) expect(primarySplit(n(k))).toEqual({ primary: n(k), more: [] });
  });
  it('moves everything past the fourth behind "More" when there are six or more', () => {
    expect(primarySplit(n(6))).toEqual({ primary: [1, 2, 3, 4], more: [5, 6] });
    expect(primarySplit(n(11)).more).toHaveLength(7);
  });
  it('never loses an item', () => {
    for (const k of [2, 5, 6, 8, 11]) {
      const { primary, more } = primarySplit(n(k));
      expect([...primary, ...more]).toEqual(n(k));
    }
  });
});
