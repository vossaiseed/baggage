import { describe, it, expect } from 'vitest';
import { pickNext, nextCardHtml, tilesHtml } from '../../shared/ui/dashboard.js';

const c = (count, label = 'Go') => ({ count, headline: (n) => `${n} thing(s)`, href: '#/x', label });

describe('pickNext', () => {
  it('takes the first candidate that has work, in the order given', () => {
    expect(pickNext([c(0, 'a'), c(3, 'b'), c(9, 'c')])?.label).toBe('b');
    expect(pickNext([c(3, 'b'), c(9, 'c')])?.n).toBe(3);
  });
  it('is null when nothing is waiting', () => {
    expect(pickNext([c(0), c(0)])).toBeNull();
    expect(pickNext([])).toBeNull();
  });
});

describe('nextCardHtml', () => {
  it('shows one sentence and one primary button when there is work', () => {
    const html = nextCardHtml([c(2)]);
    expect(html).toContain('Do this next');
    expect(html).toContain('2 thing(s)');
    expect(html.match(/btn-primary/g)).toHaveLength(1);
  });
  it('reads as good news when there is none', () => {
    const html = nextCardHtml([c(0)], { idle: 'All clear.' });
    expect(html).toContain("You're all caught up");
    expect(html).toContain('All clear.');
    expect(html).not.toContain('btn-primary');
  });
  it('escapes what it is given', () => {
    expect(nextCardHtml([{ count: 1, headline: () => '<b>x</b>', href: '#/a"b', label: '<i>' }])).not.toContain('<b>x</b>');
  });
  it('can scroll instead of navigate', () => {
    expect(nextCardHtml([{ ...c(1), href: undefined, scroll: '.board-row' }])).toContain('data-next-scroll=".board-row"');
  });
});

describe('tilesHtml', () => {
  const items = [{ n: 4, label: 'A', href: '#/a' }, { n: 0, label: 'B', href: '#/b' }, { n: 0, label: 'C' }];
  const tile = (i) => `<i>${i.label}</i>`;
  it('draws only the tiles with work and folds the zeros into one quiet line', () => {
    const html = tilesHtml(items, tile);
    expect(html).toContain('<i>A</i>');
    expect(html).not.toContain('<i>B</i>');
    expect(html).toContain('Also clear:');
    expect(html).toContain('href="#/b"');
  });
  it('when everything is zero there are no tiles at all', () => {
    const html = tilesHtml(items.map((i) => ({ ...i, n: 0 })), tile);
    expect(html).not.toContain('kpi-live');
    expect(html).toContain('Nothing waiting:');
  });
});
