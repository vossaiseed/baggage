/**
 * Uploads: the flight schedule (waits for Check In's Ops to accept it), the passenger list and the boarding passes +
 * tags (both checked line by line and imported at once). Every upload is kept below, with its refused lines.
 */
import { S, act, user } from '../data.js';
import { PORTAL_COLUMNS, SUBMISSION_KINDS, submissionsFor } from '../../../shared/services/airlinePortalService.js';
import { showRefused, uploadsTableHtml, wireUploadsTable } from '../../../shared/ui/airlineUploads.js';
import { esc, openDrawer, closeDrawer, toast } from '../ui.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

const CARDS = {
  schedule: {
    note: 'Your departures with their baggage cut-off (Riyadh time, HH:MM). Check In\'s Operations team accepts or refuses it; no flight changes until then.',
    help: 'One line per departure. flight_date is YYYY-MM-DD; times are HH:MM, 24 h, Riyadh time. A cut-off later than the departure means the day before. airport is JED or MED.',
    send: 'submitSchedule', ok: (r) => `Flight schedule sent (${r.rows} line(s)). Check In will accept or refuse it.`,
  },
  passengers: {
    note: 'The passengers on each flight: booking ref, passport, name, boarding pass number. Imported at once.',
    help: 'One line per passenger. flight_date is needed when the flight number flies on more than one date.',
    send: 'submitAirlineFile', ok: (r) => `Passenger list imported: ${r.result.created} new, ${r.result.updated} updated${r.refused.length ? `, ${r.refused.length} line(s) refused` : ''}.`,
  },
  documents: {
    note: 'The boarding passes and bag tags you printed: one line per tag. Every line is checked and imported at once.',
    help: 'One line per bag tag: a passenger with 2 bags has 2 lines, with the same boarding pass. booking_ref or passport finds the passenger. tag_no is the 10-digit tag number.',
    send: 'submitDocuments', ok: (r) => `Documents: ${r.result.accepted} tag(s) accepted${r.result.already ? `, ${r.result.already} already on file` : ''}${r.refused.length ? `, ${r.refused.length} line(s) refused` : ''}.`,
  },
};

function draw() {
  if (!el) return;
  let list = [];
  try { list = submissionsFor(S(), user()); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  el.innerHTML = `
    <header class="page-header"><div><h1 class="fs-xl">Uploads</h1>
      <p class="muted fs-sm">Send only your own flights: a line for another airline's flight is refused.</p></div></header>
    <div class="upload-cards">${Object.entries(CARDS).map(([k, c]) => `<section class="upload-card"><h2>${esc(SUBMISSION_KINDS[k])}</h2><p class="fs-sm muted">${esc(c.note)}</p>
      <button type="button" class="btn ${k === 'documents' ? 'btn-primary' : ''}" data-upload="${k}">Upload ${esc(SUBMISSION_KINDS[k].toLowerCase())}</button></section>`).join('')}</div>
    <h2 class="fs-lg">History</h2>
    ${list.length ? uploadsTableHtml(list) : '<p class="muted">Nothing sent yet.</p>'}`;
  el.querySelectorAll('[data-upload]').forEach((b) => b.addEventListener('click', () => openUpload(b.dataset.upload)));
  wireUploadsTable(el, list);
}

function openUpload(kind) {
  const c = CARDS[kind];
  const cols = PORTAL_COLUMNS[kind];
  const blank = `data:text/csv;charset=utf-8,${encodeURIComponent(`${cols.join(',')}\r\n`)}`;
  let fileName = '';
  const d = openDrawer({ title: `Upload ${SUBMISSION_KINDS[kind].toLowerCase()}`, bodyHtml: `
    <p class="fs-sm muted">CSV columns: <span class="mono">${cols.join(', ')}</span>. ${esc(c.help)}</p>
    <p class="fs-sm"><a href="${blank}" download="${kind}.csv">Download a blank file</a>, fill it in (Excel can save it as CSV) and choose it below.</p>
    <div class="field"><label for="f">File</label><input id="f" type="file" accept=".csv,text/csv" /></div>
    <div class="field"><label for="t">…or paste CSV</label><textarea id="t" class="mono-area"></textarea></div>`,
  footerHtml: `<button type="button" class="btn btn-primary" id="go">Send</button>` });
  d.el.querySelector('#f').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) { fileName = f.name; d.el.querySelector('#t').value = await f.text(); } });
  d.el.querySelector('#go').addEventListener('click', async (e) => {
    const go = /** @type {HTMLButtonElement} */ (e.currentTarget);
    const csv = d.el.querySelector('#t').value;
    if (!csv.trim()) { toast('Choose a file or paste CSV.', 'error'); return; }
    go.disabled = true; // one press, one upload, however slow the line
    const res = await act(c.send, [csv, fileName], c.ok);
    go.disabled = false;
    if (!res) { draw(); return; }
    closeDrawer();
    draw();
    if (res.refused?.length) showRefused(res.refused);
  });
}
