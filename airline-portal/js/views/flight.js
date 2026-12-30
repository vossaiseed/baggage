/** One flight: what is still missing, passenger by passenger. Name and booking ref only — the airline has both. */
import { S, run, user, chip } from '../data.js';
import { missingByPassenger, myFlights } from '../../../shared/services/airlinePortalService.js';
import { esc, fmtDateTime } from '../ui.js';
import { unreadMessages } from '../../../shared/services/airlineMessageService.js';
import { messageLinkText } from '../../../shared/ui/airlineMessages.js';
import { markPackSent, undoPackSent } from '../../../shared/services/airlineDocsService.js';
import { packText, statusChip } from './status.js';

let el = null;
let id = null;
export function render(params, app) { el = app; id = params.id; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function draw() {
  if (!el) return;
  let m;
  let row;
  try { m = missingByPassenger(S(), user(), id); row = myFlights(S(), user(), Date.now()).find((r) => r.id === id); } catch (err) {
    el.innerHTML = `<p class="muted">${esc(err.message)}</p><a class="btn" href="#/">Back to my flights</a>`; return;
  }
  const bp = (p) => (p.boardingPass === 'received' ? chip('Received', 'green') : p.boardingPass === 'missing' ? chip('Missing', 'red') : chip('None given', 'grey'));
  el.innerHTML = `
    <p class="fs-sm"><a href="#/">← My flights</a></p>
    <header class="page-header"><div><h1 class="fs-xl">${esc(m.flight.label)}</h1>
      <p class="muted fs-sm">Baggage cut-off ${m.flight.cut_off_at ? esc(fmtDateTime(m.flight.cut_off_at)) : '—'} · documents due ${m.flight.dueAt ? esc(fmtDateTime(m.flight.dueAt)) : '—'} ${row ? statusChip(row) : ''}</p></div>
      <div class="page-actions"><a class="btn" id="flight-messages" href="#/messages/${encodeURIComponent(m.flight.id)}">${esc(messageLinkText(unreadMessages(S(), user()).byFlight[m.flight.id]))}</a><a class="btn btn-primary" href="#/uploads">Upload documents</a></div></header>
    ${row && row.status !== 'cancelled' ? packHtml(row) : ''}
    <p class="fs-sm" id="missing-count">${m.missing ? `<strong>${m.missing}</strong> passenger(s) still missing something.` : m.rows.length ? 'Every number is in.' : 'No passengers on this flight yet.'}</p>
    ${m.rows.length ? `<div class="table-wrap"><table class="data-table" id="missing"><thead><tr><th>Passenger</th><th>Booking ref</th><th class="num">Bag tags</th><th>Boarding pass</th><th>Still missing</th></tr></thead><tbody>
      ${m.rows.map((p) => `<tr><td>${esc(p.name)}</td><td class="mono">${esc(p.booking_ref || '—')}</td><td class="num">${p.tags.received} of ${p.tags.expected}</td><td>${bp(p)}</td><td>${p.complete ? chip('Nothing', 'green') : esc(p.gaps.join('; '))}</td></tr>`).join('')}
    </tbody></table></div>` : ''}`;
  el.querySelector('#pack-sent')?.addEventListener('click', () => run((s, c) => markPackSent(s, id, c), 'Printed pack marked as sent. Check In has been told.', draw));
  el.querySelector('#pack-undo')?.addEventListener('click', () => run((s, c) => undoPackSent(s, id, c), 'The pack is no longer marked as sent.', draw));
}

/** The paper: the airline says it left, Check In says it arrived. */
function packHtml(r) {
  const state = r.packReceivedAt ? 'Check In has it.' : r.packSentAt ? 'Check In will mark it as received when it arrives.' : 'The printed boarding passes and bag tags, sent to Check In\'s Backend Team. Mark it once it has left.';
  return `<section class="upload-card pack-card" id="pack"><h2>Printed pack</h2><p><strong>${esc(packText(r.packSentAt, r.packReceivedAt))}</strong></p><p class="fs-sm muted">${esc(state)}</p>
    ${r.packReceivedAt ? '' : r.packSentAt ? '<button type="button" class="btn btn-secondary" id="pack-undo">Not sent after all</button>' : '<button type="button" class="btn btn-secondary" id="pack-sent">Mark pack sent</button>'}</section>`;
}
