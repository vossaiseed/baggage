/** The one trip card used by both trip lists, so Collection and Airport runs read the same. */
import { esc } from '../../ui.js';
import { navigate } from '../../router.js';
import { ARRIVED_AT_BUILDING, shownTripStatus } from '../../../../shared/tripStatus.js';

export const STATUS_COLOR = Object.freeze({ Dispatched: 'blue', [ARRIVED_AT_BUILDING]: 'green', Loaded: 'amber', 'En Route': 'amber', Arrived: 'green' });

/** @param {string} title @param {string} meta @param {any} trip */
export function tripCard(title, meta, trip) {
  const status = shownTripStatus(trip);
  return `<div class="trip-card" role="button" tabindex="0" data-open="${esc(trip.id)}">
    <div class="trip-top"><strong>${esc(title)}</strong><span class="chip chip-${STATUS_COLOR[status] || 'grey'}">${esc(status)}</span></div>
    <div class="trip-meta">${esc(meta)}</div>
  </div>`;
}

/** Opens the trip detail screen from a card (click or Enter). Call after every render. */
export function wireTripCards(el) {
  el.querySelectorAll('[data-open]').forEach((c) => {
    const go = () => navigate(`#/trips/${c.dataset.open}`);
    c.addEventListener('click', go);
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}
