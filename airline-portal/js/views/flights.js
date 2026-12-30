/**
 * My flights (home): one row per departure of this airline, the ones needing action first. Counts only — passengers,
 * boarding passes and tags received of expected. The airline never sees where the bags are.
 */
import { S, user } from '../data.js';
import { myFlights, mySummary } from '../../../shared/services/airlinePortalService.js';
import { leadHours } from '../../../shared/services/airlineDocsService.js';
import { nextCardHtml } from '../../../shared/ui/dashboard.js';
import { esc, fmtDateTime } from '../ui.js';
import { unreadMessages } from '../../../shared/services/airlineMessageService.js';
import { packText, statusChip } from './status.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function draw() {
  if (!el) return;
  let rows = [];
  let sum;
  try { rows = myFlights(S(), user(), Date.now()); sum = mySummary(S(), user(), Date.now()); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  const unread = unreadMessages(S(), user());
  const first = (st) => rows.find((r) => r.status === st);
  const toSend = rows.find((r) => r.status === 'pack' && !r.packSentAt);
  el.innerHTML = `
    <header class="page-header"><div><h1 class="fs-xl">My flights</h1>
      <p class="muted fs-sm">Send the boarding passes and bag tags for each flight ${leadHours()} h before its baggage cut-off: their numbers on Uploads, and the printed pack to Check In's Backend Team. Open a flight to see what is still missing, passenger by passenger.</p></div></header>
    ${nextCardHtml([
    { count: sum.overdue, headline: (n) => `${n} flight(s) past the documents deadline`, detail: first('overdue') ? `${first('overdue').label}: ${first('overdue').packReceivedAt ? 'the printed pack is in, its numbers are not.' : 'nothing received yet.'}` : '', href: '#/uploads', label: 'Upload documents' },
    { count: unread.count, headline: (n) => `${n} new message${n === 1 ? '' : 's'} from Check In`, detail: unread.first ? `About ${unread.first.label}.` : '', href: unread.first ? `#/messages/${encodeURIComponent(unread.first.flightId)}` : '#/messages', label: 'Read and answer' },
    { count: sum.short, headline: (n) => `${n} flight(s) with documents still missing`, detail: first('short') ? `${first('short').label}: see who is missing.` : '', href: first('short') ? `#/f/${encodeURIComponent(first('short').id)}` : '#/', label: 'See what is missing' },
    { count: sum.packToSend, headline: (n) => `${n} flight(s) waiting for the printed pack`, detail: toSend ? `${toSend.label}: every number is in. Send the pack, then mark it as sent.` : '', href: toSend ? `#/f/${encodeURIComponent(toSend.id)}` : '#/', label: 'Open the flight' },
    { count: sum.due, headline: (n) => `${n} flight(s) waiting for documents`, detail: first('due')?.dueAt ? `${first('due').label} is due ${fmtDateTime(first('due').dueAt)}.` : '', href: '#/uploads', label: 'Upload documents' },
  ], { idle: rows.length ? 'Every flight has its documents.' : 'No flights yet. Send your flight schedule on Uploads.' })}
    ${rows.length ? `<div class="table-wrap"><table class="data-table" id="my-flights"><thead><tr><th>Flight</th><th>Baggage cut-off</th><th>Documents due</th><th class="num">Passengers</th><th class="num">Boarding passes</th><th class="num">Bag tags</th><th>Printed pack</th><th>Status</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-flight="${esc(r.id)}"><td><a href="#/f/${encodeURIComponent(r.id)}"><strong>${esc(r.label)}</strong></a>${r.cut_off_provisional ? '<div class="fs-xs muted">Cut-off not confirmed yet</div>' : ''}</td>
        <td>${r.cut_off_at ? esc(fmtDateTime(r.cut_off_at)) : '—'}</td>
        <td>${r.dueAt ? esc(fmtDateTime(r.dueAt)) : '—'}</td>
        <td class="num">${r.passengers}</td>
        <td class="num">${r.boardingPasses.received} of ${r.boardingPasses.expected}</td>
        <td class="num">${r.tags.received} of ${r.tags.expected}</td>
        <td>${r.status === 'cancelled' ? '—' : esc(packText(r.packSentAt, r.packReceivedAt))}</td>
        <td>${statusChip(r)}</td></tr>`).join('')}
    </tbody></table></div>` : ''}`;
}
