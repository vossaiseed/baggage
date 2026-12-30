/** The words for one flight's airline documents, the same on Backend's board and in the airline portal. */
import { esc, fmtDateTime } from './format.js';

/** "in 5 h 20 min" / "3 h ago". @param {number} min */
const inOrAgo = (min) => {
  const a = Math.abs(min); const h = Math.floor(a / 60); const m = a % 60;
  const t = h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
  return min >= 0 ? `in ${t}` : `${t} ago`;
};

/** @param {{ status: string, minutesLeft: number|null, packSentAt?: string|null }} r @returns {[string, string]} text, chip colour */
export function docsStatusWord(r) {
  const past = r.minutesLeft != null && r.minutesLeft < 0;
  switch (r.status) {
    case 'cancelled': return ['Cancelled', 'grey'];
    case 'received': return ['Received on time', 'green'];
    case 'received_late': return ['Received late', 'amber'];
    case 'short': return ['Some still missing', 'amber'];
    case 'overdue': return ['Overdue', 'red'];
    case 'pack': return past ? ['Printed pack overdue', 'red'] : [r.packSentAt ? 'Printed pack on its way' : 'Printed pack to come', 'amber'];
    default: return [r.minutesLeft == null ? 'No cut-off yet' : `Due ${inOrAgo(r.minutesLeft)}`, 'grey'];
  }
}
export const docsStatusChip = (r) => { const [text, tone] = docsStatusWord(r); return `<span class="chip chip-${tone}">${esc(text)}</span>`; };

/** Where the printed pack is: "Received 30 Dec 2026, 10:00" · "Sent …" · "Not sent". */
export const packText = (sentAt, receivedAt) => (receivedAt ? `Received ${fmtDateTime(receivedAt)}` : sentAt ? `Sent ${fmtDateTime(sentAt)}` : 'Not sent');
