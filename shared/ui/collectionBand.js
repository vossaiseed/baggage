/**
 * How a flight's collection band is shown (`collectionPriority` in shared/time/window.js decides it). Used by Backend →
 * Check-in and the Check-in Staff home, so the two read the same.
 */
import { esc, fmtDuration, fmtTime } from './format.js';

export const BAND = Object.freeze({
  overdue: { label: 'Overdue', color: 'red' },
  at_risk: { label: 'At risk', color: 'amber' },
  open: { label: 'Open', color: 'blue' },
  upcoming: { label: 'Coming up', color: 'grey' },
  done: { label: 'Done', color: 'green' },
});

export const bandChip = (band) => `<span class="chip chip-${BAND[band]?.color || 'grey'}">${esc(BAND[band]?.label || band)}</span>`;
export const provisionalChip = (flight) => (flight?.cut_off_provisional ? '<span class="chip chip-amber" title="A guess made by the import, 24 hours ahead. Ops enters the real time.">Provisional cut-off</span>' : '');
/** P1, P2… ; a finished flight has no number. */
export const priorityBadge = (n) => `<span class="prio p${n && n <= 3 ? n : 99}">${n && n < 99 ? `P${n}` : '—'}</span>`;

/** "Collection closes in 1 h 40 min" / "Collection closed at 14:05". Plain text. */
export function closesText(closesAt, now = Date.now()) {
  if (!closesAt) return 'No cut-off yet';
  return new Date(closesAt).getTime() > now ? `Collection closes in ${fmtDuration(closesAt)}` : `Collection closed at ${fmtTime(closesAt)}`;
}
