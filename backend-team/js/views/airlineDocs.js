/**
 * From the airline: the pre-printed boarding passes and bag tags, flight by flight. Check In prints neither and makes no
 * tag number — the airline prints them and sends their numbers in its documents file, which must reach Backend 48 h
 * before the cut-off. Backend imports the file; every line is verified, a wrong one is refused with its reason, and the
 * tags tag the verified travelers' bags at once. Ops is told; Ops and Backend are warned when it is late or short
 * (shared/services/airlineDocsService.js).
 */
import { S, run, user } from '../data.js';
import { docsBoard, leadHours, importAirlineDocsFile, receivePack, undoPackReceived } from '../../../shared/services/airlineDocsService.js';
import { submissionsFor } from '../../../shared/services/airlinePortalService.js';
import { uploadsTableHtml, wireUploadsTable } from '../../../shared/ui/airlineUploads.js';
import { unreadMessages } from '../../../shared/services/airlineMessageService.js';
import { messageLinkText } from '../../../shared/ui/airlineMessages.js';
import { docsStatusChip } from '../../../shared/ui/airlineDocsStatus.js';
import { confirmDialog, esc, fmtDateTime, openDrawer, closeDrawer, openModal, toast } from '../ui.js';
import { sectionHeaderHtml } from '../tagsSection.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

/** The latest uploads shown under the flights. */
const UPLOADS_SHOWN = 50;
const COLUMNS = ['booking_ref', 'passport', 'flight', 'flight_date', 'boarding_pass_no', 'tag_no'];

function draw() {
  if (!el) return;
  let rows = [];
  let uploads = [];
  try { rows = docsBoard(S(), user(), Date.now()); uploads = submissionsFor(S(), user()).slice(0, UPLOADS_SHOWN); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  const unread = unreadMessages(S(), user());
  const msgHref = (id) => `#/airline-docs/messages/${encodeURIComponent(id)}`;
  el.innerHTML = `
    ${sectionHeaderHtml('airline', `The airline prints the boarding passes and bag tags, sends their numbers in its documents file and delivers the printed pack, both due ${leadHours()} h before the cut-off. Import the file here: every line is checked, and the tags tag the verified travelers' bags. Mark the pack when it arrives. Ops and Backend are warned when it is late or short.`)}
    <div class="action-bar"><button type="button" class="btn btn-primary" id="docs-import">Import airline documents file</button><span class="action-alt"><a class="btn" id="docs-messages" href="#/airline-docs/messages">${unread.count ? messageLinkText(unread.count) : 'Messages with airlines'}</a></span></div>
    ${rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Flight</th><th>Cut-off</th><th>Due from the airline</th><th class="num">Boarding passes</th><th class="num">Bag tags</th><th>Printed pack</th><th>Status</th><th>Messages</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-flight="${esc(r.flight.id)}"><td><strong>${esc(r.label)}</strong>${r.flight.cut_off_provisional ? '<div class="fs-xs muted">Cut-off not confirmed yet</div>' : ''}</td>
        <td>${r.flight.cut_off_at ? esc(fmtDateTime(r.flight.cut_off_at)) : '—'}</td>
        <td>${r.dueAt ? esc(fmtDateTime(r.dueAt)) : '—'}</td>
        <td class="num">${r.received ? `${r.received.boarding_passes} of ` : ''}${r.expected.boardingPasses}</td>
        <td class="num">${r.received ? `${r.received.tags} of ` : ''}${r.expected.tags}</td>
        <td>${packHtml(r)}</td>
        <td>${docsStatusChip(r)}${r.received ? `<div class="fs-xs muted">${esc(fmtDateTime(r.received.received_at))}</div>` : ''}</td>
        <td><a href="${msgHref(r.flight.id)}">${unread.byFlight[r.flight.id] ? messageLinkText(unread.byFlight[r.flight.id]) : 'Open'}</a></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">No flights with travelers yet. Import the Nusuk and airline files on Data collection.</p>'}
    ${uploads.length ? `<section class="mt"><h2 class="fs-lg">Uploads from airlines</h2><p class="fs-sm muted">What the airlines sent through their portal, newest first. The airline sees the same refused lines.</p>${uploadsTableHtml(uploads, { id: 'airline-uploads', airline: true })}</section>` : ''}`;
  wireUploadsTable(el, uploads, 'These lines were not imported. The airline sees the same list in its portal.');
  el.querySelectorAll('[data-pack]').forEach((b) => b.addEventListener('click', () => takePack(rows.find((r) => r.flight.id === b.dataset.pack))));
  el.querySelectorAll('[data-pack-undo]').forEach((b) => b.addEventListener('click', () => run((s, c) => undoPackReceived(s, b.dataset.packUndo, c), 'The pack is awaited again. The airline has been told.', draw)));
  el.querySelector('#docs-import').addEventListener('click', openImport);
}

/** The box of printed boarding passes and tags: the airline may mark it sent, Backend marks it received. */
function packHtml(r) {
  if (r.packReceivedAt) return `Received<div class="fs-xs muted">${esc(fmtDateTime(r.packReceivedAt))}</div><button type="button" class="btn btn-ghost btn-sm" data-pack-undo="${esc(r.flight.id)}" aria-label="${esc(`Undo: the pack for ${r.label} is not received`)}">Undo</button>`;
  return `<button type="button" class="btn btn-secondary btn-sm" data-pack="${esc(r.flight.id)}" aria-label="${esc(`Printed pack received for ${r.label}`)}">Mark received</button><div class="fs-xs muted">${r.packSentAt ? `Sent ${esc(fmtDateTime(r.packSentAt))}` : 'Not marked as sent'}</div>`;
}

async function takePack(r) {
  const ok = await confirmDialog({ title: `Printed pack received: ${r.label}`, body: `Check the box first. It should hold ${r.expected.boardingPasses} boarding pass(es) and ${r.expected.tags} bag tag(s). If something is missing, write to the airline instead.`, confirmLabel: 'Pack received' });
  if (ok) run((s, c) => receivePack(s, r.flight.id, c), 'Printed pack received. The airline has been told.', draw);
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
