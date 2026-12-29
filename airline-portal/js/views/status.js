/** The documents status words, the same as Backend's "From the airline" board. */
import { chip } from '../data.js';

/** "in 5 h 20 min" / "3 h ago". @param {number} min */
export const inOrAgo = (min) => {
  const a = Math.abs(min); const h = Math.floor(a / 60); const m = a % 60;
  const t = h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
  return min >= 0 ? `in ${t}` : `${t} ago`;
};

/** @param {{ status: string, minutesLeft: number|null }} r */
export function statusChip(r) {
  if (r.status === 'cancelled') return chip('Cancelled', 'grey');
  if (r.status === 'received') return chip('Received on time', 'green');
  if (r.status === 'received_late') return chip('Received late', 'amber');
  if (r.status === 'short') return chip('Some still missing', 'amber');
  if (r.status === 'overdue') return chip('Overdue', 'red');
  return chip(r.minutesLeft == null ? 'No cut-off yet' : `Due ${inOrAgo(r.minutesLeft)}`, 'grey');
}
