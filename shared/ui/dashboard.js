/**
 * Dashboard building blocks: "Do this next", and tiles that say nothing when there is nothing.
 * docs/ui-dashboard-plan.md Phase E. Presentation only — callers pass in the numbers their
 * services already compute; nothing here reads state or changes a rule.
 */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * @typedef {object} NextCandidate
 * @property {number} count        how many things are waiting
 * @property {(n: number) => string} headline   the sentence, given the count
 * @property {string} [detail]     one quieter line under it
 * @property {string} [href]       where the button goes
 * @property {string} [scroll]     or a CSS selector to scroll to (a screen that IS the action)
 * @property {string} label        the button's words
 */

/**
 * The first candidate that has work waiting, in the order given (most important first), or null.
 * Pure — unit-tested.
 * @param {NextCandidate[]} candidates
 * @returns {(NextCandidate & { n: number }) | null}
 */
export function pickNext(candidates) {
  for (const c of candidates) if (Number(c.count) > 0) return { ...c, n: Number(c.count) };
  return null;
}

/**
 * The card at the top of a home screen. One sentence and one button when there is work; a calm
 * "all caught up" line when there is not, so an empty screen reads as good news, not a bug.
 * @param {NextCandidate[]} candidates
 * @param {{ idle?: string }} [opts] what to say when nothing is waiting
 */
export function nextCardHtml(candidates, { idle = 'Nothing is waiting for you right now.' } = {}) {
  const next = pickNext(candidates);
  if (!next) {
    return `<section class="next-card is-idle" aria-label="What to do next"><span class="next-icon" aria-hidden="true">✓</span>
      <div class="next-body"><strong class="next-title">You're all caught up</strong><span class="next-detail">${esc(idle)}</span></div></section>`;
  }
  const action = next.scroll
    ? `<button type="button" class="btn btn-primary" data-next-scroll="${esc(next.scroll)}">${esc(next.label)}</button>`
    : `<a class="btn btn-primary" href="${esc(next.href || '#/')}">${esc(next.label)}</a>`;
  return `<section class="next-card" aria-label="What to do next"><span class="next-icon" aria-hidden="true">→</span>
    <div class="next-body"><span class="next-kicker">Do this next</span><strong class="next-title">${esc(next.headline(next.n))}</strong>${next.detail ? `<span class="next-detail">${esc(next.detail)}</span>` : ''}</div>
    ${action}</section>`;
}

/** Wire the card's scroll buttons (call after the screen's HTML is in the page). */
export function wireNextCard(root) {
  root.querySelectorAll('[data-next-scroll]').forEach((b) => b.addEventListener('click', () => {
    const target = root.querySelector(b.dataset.nextScroll);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

/**
 * Tiles with work in them are shown as tiles; the ones at zero fold into ONE quiet line. Six zero
 * tiles were six boxes of noise (and an orphaned half-row); the line says the same in one glance
 * and keeps each name a link.
 * @template {{ n: number, label: string, href?: string }} T
 * @param {T[]} items
 * @param {(item: T) => string} renderTile   the app's own tile markup
 * @returns {string}
 */
export function tilesHtml(items, renderTile) {
  const live = items.filter((i) => Number(i.n) > 0);
  const idle = items.filter((i) => !(Number(i.n) > 0));
  const grid = live.length ? `<div class="kpi-grid kpi-live">${live.map(renderTile).join('')}</div>` : '';
  const line = idle.length
    ? `<p class="quiet-line"><span class="quiet-label">${live.length ? 'Also clear:' : 'Nothing waiting:'}</span> ${idle.map((i) => (i.href
      ? `<a href="${esc(i.href)}">${esc(i.label)} <b>0</b></a>`
      : `<span>${esc(i.label)} <b>0</b></span>`)).join('')}</p>`
    : '';
  return grid + line;
}
