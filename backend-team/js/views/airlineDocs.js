/**
 * From the airline: the pre-printed boarding passes and bag tags, flight by flight. Check In prints neither and makes no
 * tag number — the airline prints them and sends their numbers in its documents file, which must reach Backend 48 h
 * before the cut-off. Backend imports the file; every line is verified, a wrong one is refused with its reason, and the
 * tags tag the verified travelers' bags at once. Ops is told; Ops and Backend are warned when it is late or short
 * (shared/services/airlineDocsService.js).
 */
import { S, run, chip, user } from '../data.js';
import { docsBoard, leadHours, importAirlineDocsFile } from '../../../shared/services/airlineDocsService.js';
import { submissionsFor } from '../../../shared/services/airlinePortalService.js';
import { uploadsTableHtml, wireUploadsTable } from '../../../shared/ui/airlineUploads.js';
import { unreadMessages } from '../../../shared/services/airlineMessageService.js';
import { messageLinkText } from '../../../shared/ui/airlineMessages.js';
import { esc, fmtDateTime, openDrawer, closeDrawer, openModal, toast } from '../ui.js';
import { sectionHeaderHtml } from '../tagsSection.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

/** The latest uploads shown under the flights. */
const UPLOADS_SHOWN = 50;
const COLUMNS = ['booking_ref', 'passport', 'flight', 'flight_date', 'boarding_pass_no', 'tag_no'];

/** "in 5 h 20 min" / "3 h ago". @param {number} min */
const inOrAgo = (min) => {
  const a = Math.abs(min); const h = Math.floor(a / 60); const m = a % 60;
  const t = h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
  return min >= 0 ? `in ${t}` : `${t} ago`;
};

/** The one status chip of a row. */
export function docsChip(r) {
  if (r.status === 'received') return chip('Received on time', 'green');
  if (r.status === 'received_late') return chip('Received late', 'amber');
  if (r.status === 'short') return chip('Some still missing', 'amber');
  if (r.status === 'overdue') return chip('Overdue', 'red');
  return chip(r.minutesLeft == null ? 'No cut-off yet' : `Due ${inOrAgo(r.minutesLeft)}`, 'grey');
}

function draw() {
  if (!el) return;
  let rows = [];
  let uploads = [];
  try { rows = docsBoard(S(), user(), Date.now()); uploads = submissionsFor(S(), user()).slice(0, UPLOADS_SHOWN); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  const unread = unreadMessages(S(), user());
  const msgHref = (id) => `#/airline-docs/messages/${encodeURIComponent(id)}`;
  el.innerHTML = `
    ${sectionHeaderHtml('airline', `The airline prints the boarding passes and bag tags and sends their numbers in its documents file, due ${leadHours()} h before the cut-off. Import it here: every line is checked, and the tags tag the verified travelers' bags. Ops and Backend are warned when it is late or short.`)}
    <div class="action-bar"><button type="button" class="btn btn-primary" id="docs-import">Import airline documents file</button><span class="action-alt"><a class="btn" id="docs-messages" href="#/airline-docs/messages">${unread.count ? messageLinkText(unread.count) : 'Messages with airlines'}</a></span></div>
    ${rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Flight</th><th>Cut-off</th><th>Due from the airline</th><th class="num">Boarding passes</th><th class="num">Bag tags</th><th>Status</th><th>Messages</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-flight="${esc(r.flight.id)}"><td><strong>${esc(r.label)}</strong>${r.flight.cut_off_provisional ? '<div class="fs-xs muted">Cut-off not confirmed yet</div>' : ''}</td>
        <td>${r.flight.cut_off_at ? esc(fmtDateTime(r.flight.cut_off_at)) : '—'}</td>
        <td>${r.dueAt ? esc(fmtDateTime(r.dueAt)) : '—'}</td>
        <td class="num">${r.received ? `${r.received.boarding_passes} of ` : ''}${r.expected.boardingPasses}</td>
        <td class="num">${r.received ? `${r.received.tags} of ` : ''}${r.expected.tags}</td>
        <td>${docsChip(r)}${r.received ? `<div class="fs-xs muted">${esc(fmtDateTime(r.received.received_at))}</div>` : ''}</td>
        <td><a href="${msgHref(r.flight.id)}">${unread.byFlight[r.flight.id] ? messageLinkText(unread.byFlight[r.flight.id]) : 'Open'}</a></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">No flights with travelers yet. Import the Nusuk and airline files on Data collection.</p>'}
    ${uploads.length ? `<section class="mt"><h2 class="fs-lg">Uploads from airlines</h2><p class="fs-sm muted">What the airlines sent through their portal, newest first. The airline sees the same refused lines.</p>${uploadsTableHtml(uploads, { id: 'airline-uploads', airline: true })}</section>` : ''}`;
  wireUploadsTable(el, uploads, 'These lines were not imported. The airline sees the same list in its portal.');
  el.querySelector('#docs-import').addEventListener('click', openImport);
}

/** The airline's file: one row per bag tag. A wrong line is refused with its reason; the rest are kept. */
function openImport() {
  const blank = `data:text/csv;charset=utf-8,${encodeURIComponent(`${COLUMNS.join(',')}\r\n`)}`;
  const d = openDrawer({ title: 'Import airline documents file', bodyHtml: `
    <p class="fs-sm muted">CSV columns: <span class="mono">${COLUMNS.join(', ')}</span>. One row per bag tag: a traveler with 2 bags has 2 rows, with the same boarding pass. booking_ref or passport finds the traveler; flight_date (YYYY-MM-DD) is needed when the flight number flies on more than one date. Leave boarding_pass_no empty when the airline gave none.</p>
    <p class="fs-sm"><a href="${blank}" download="airline-documents.csv">Download a blank file</a>, fill it in (Excel can save it as CSV) and choose it below.</p>
    <div class="field"><label for="f">File</label><input id="f" type="file" accept=".csv,text/csv" /></div>
    <div class="field"><label for="t">…or paste CSV</label><textarea id="t" class="mono-area"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="go">Import and verify</button>' });
  d.el.querySelector('#f').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) d.el.querySelector('#t').value = await f.text(); });
  d.el.querySelector('#go').addEventListener('click', () => {
    const csv = d.el.querySelector('#t').value;
    if (!csv.trim()) { toast('Choose a file or paste CSV.', 'error'); return; }
    const res = run((s, c) => importAirlineDocsFile(s, csv, c), (r) => `Airline documents: ${r.accepted} tag(s) accepted${r.already ? `, ${r.already} already on file` : ''}${r.rejected.length ? `, ${r.rejected.length} line(s) refused` : ''}. ${r.tagged} bag(s) tagged.`);
    if (!res) return;
    closeDrawer();
    draw();
    if (res.rejected.length) showRefused(res.rejected);
  });
}

/** The lines the check refused, with why, so Backend can send them back to the airline. */
function showRefused(rejected) {
  openModal({
    title: `${rejected.length} line(s) refused`,
    bodyHtml: `<p class="fs-sm muted">These lines were not imported. Ask the airline to correct them and send them again.</p>
      <div class="table-wrap"><table class="data-table" id="docs-refused"><thead><tr><th class="num">Line</th><th>Why</th></tr></thead><tbody>
      ${rejected.map((x) => `<tr><td class="num">${esc(x.line)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div>`,
  });
}
