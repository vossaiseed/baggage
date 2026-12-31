/**
 * Departure update: every flight of one day on one list (docs/printed-documents-plan.md §5), to print or download.
 * Opened from Flights. Everything on it is worked out; only the duty manager and the remark are typed.
 */
import { S, run, read, chip } from '../data.js';
import { departureDays, departureLedger, departureUpdate, dayTitle, DEPARTURE_COLUMNS } from '../../../shared/services/departureUpdateService.js';
import { setFlightNotes } from '../../../shared/services/flightService.js';
import { toCsv } from '../../../shared/services/reportService.js';
import { collectionText, printDepartures } from '../../../shared/ui/departureUpdatePrint.js';
import { flightLabel } from '../../../shared/flight.js';
import { esc, fmtTime, downloadBlob, openDrawer, closeDrawer, emptyState } from '../ui.js';
import { openEdit } from './flights.js';

let el = null;
let timer = null;
/** The day chosen by hand; null follows the calendar. */
let chosen = null;

export function render(params, app) {
  el = app;
  draw();
  timer = setInterval(draw, 60000);
  return { destroy, refresh: draw, poll: draw };
}
export function destroy() { el = null; if (timer) clearInterval(timer); timer = null; }

const missing = '<span class="level-amber">missing</span>';
/** Hotels shown on a row; the paper and the CSV hold all of them. */
const HOTELS = 3;

function rowHtml(r, i) {
  const off = r.flight.status === 'Cancelled';
  const c = r.collection;
  const editMissing = `<button type="button" class="btn btn-secondary" data-edit="${esc(r.flight.id)}" aria-label="Add the destination of ${esc(r.flight.code)}">Add</button>`;
  return `<tr data-departure="${esc(r.flight.id)}">
    <td class="num">${i + 1}</td>
    <td><a href="#/flights/${encodeURIComponent(r.flight.id)}"><strong>${esc(r.flight.code)}</strong></a><br><span title="${esc(r.reason)}">${chip(r.state.word, r.state.tone)}</span></td>
    <td>${r.departureAt ? esc(fmtTime(r.departureAt)) : off ? '—' : missing}</td>
    <td>${r.destination ? `${esc([r.destination.city, r.destination.code].filter(Boolean).join(' · '))}<br><span class="fs-xs muted">${esc(r.destination.country || '')}</span>` : off ? '—' : editMissing}</td>
    <td>${r.vouchers.length ? `${r.vouchers.map((v) => `<span class="mono" style="white-space:nowrap">${esc(v.no)}</span>`).join('<br>')}<br><span class="fs-xs muted">${r.covered} of ${r.bags} bags</span>` : '<span class="muted">None yet</span>'}</td>
    <td class="num">${r.paxCheckedIn} of ${r.pax}</td>
    <td>${c?.from ? `${esc(collectionText(r))}<br><span class="fs-xs muted">${c.done ? 'Done' : r.flight.cut_off_provisional ? 'Cut-off not confirmed' : 'Collection hours'}</span>` : '—'}</td>
    <td>${r.places.slice(0, HOTELS).map((p) => `<span style="white-space:nowrap"><a href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">${esc(p.name)}</a> <span class="muted">(${p.pax})</span></span>`).join('<br>') || (r.unknown ? '' : '—')}${r.places.length > HOTELS ? `<div class="fs-xs muted">and ${r.places.length - HOTELS} more</div>` : ''}${r.unknown ? `<div class="level-amber fs-xs">address not known (${r.unknown})</div>` : ''}</td>
    <td>${r.dutyManager || r.remarks ? `${esc(r.dutyManager)}${r.remarks ? `<div class="fs-xs">${esc(r.remarks)}</div>` : ''}` : ''}
      <button type="button" class="btn btn-ghost" data-notes="${esc(r.flight.id)}" aria-label="Duty manager and remark of ${esc(r.flight.code)}">${r.dutyManager || r.remarks ? 'Change' : 'Add note'}</button></td></tr>`;
}

function draw() {
  if (!el) return;
  const now = Date.now();
  const list = read((s, u) => departureDays(s, u, { now }), { days: [], start: null });
  const head = (actions) => `<div class="page-header"><div><h1 class="page-title">Departure update</h1><p class="page-subtitle">Every flight of one day, by departure time. Riyadh time</p></div>
    <div class="page-actions"><a class="btn btn-ghost" href="#/">Back to flights</a>${actions}</div></div>`;
  if (!list.start) { el.innerHTML = head('') + emptyState({ message: 'No flights yet. Import the flight schedule on the Flights page.' }); return; }
  if (!list.days.some((d) => d.date === chosen)) chosen = null;
  const date = chosen || list.start;
  const update = read((s, u) => departureUpdate(s, u, date, { now }));
  if (!update) return;
  const t = update.totals;
  // Nothing new: leave the page alone, so the minute's redraw does not close a day list someone has open.
  const shown = JSON.stringify([list.days, update]);
  if (el.dataset.drawn === shown && el.querySelector('#dep-day')) return;
  el.dataset.drawn = shown;
  el.innerHTML = `${head('<a class="btn btn-secondary" id="team-schedule" href="#/teams">Team schedule</a><button type="button" class="btn btn-secondary" id="dep-csv">Download CSV</button><button type="button" class="btn btn-primary" id="dep-print">Print</button>')}
    <div class="field" style="max-width:320px"><label for="dep-day">Day</label><select id="dep-day">${list.days.map((d) => `<option value="${d.date}" ${d.date === date ? 'selected' : ''}>${esc(dayTitle(d.date))} (${d.flights} flight${d.flights === 1 ? '' : 's'})</option>`).join('')}</select></div>
    <p class="fs-sm" id="dep-totals">${t.flights} flight(s) · ${t.paxCheckedIn} of ${t.pax} passengers checked in · ${t.covered} of ${t.bags} bags on a transport voucher${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}</p>
    ${update.missing.length ? `<div class="card mb level-amber fs-sm" id="dep-missing" role="status">Before you print: ${update.missing.map((m) => `<strong>${esc(m.what)}</strong> missing on ${esc(m.flights.join(', '))}`).join(' · ')}. Upload the airline's schedule again with it, or edit the flight.</div>` : ''}
    <div class="table-wrap"><table><thead><tr><th class="num">No.</th><th>Flight</th><th>Departs</th><th>Destination</th><th>Vouchers</th><th class="num">Checked in</th><th>Collection</th><th>Hotels</th><th>Duty manager</th></tr></thead>
      <tbody>${update.rows.map(rowHtml).join('')}</tbody></table></div>`;
  el.querySelector('#dep-day').addEventListener('change', (e) => { chosen = /** @type {HTMLSelectElement} */ (e.target).value; draw(); });
  el.querySelector('#dep-print').addEventListener('click', () => printDepartures(update, Date.now()));
  el.querySelector('#dep-csv').addEventListener('click', () => downloadBlob(`departure-update-${date}.csv`, toCsv(DEPARTURE_COLUMNS, departureLedger(update)), 'text/csv'));
  el.querySelectorAll('[data-notes]').forEach((b) => b.addEventListener('click', () => openNotes(b.dataset.notes)));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEdit(b.dataset.edit, draw)));
}

function openNotes(id) {
  const f = S().flights.find((x) => x.id === id);
  const d = openDrawer({
    title: flightLabel(f),
    bodyHtml: `<div class="field"><label for="n-duty">Duty manager</label><input id="n-duty" maxlength="60" autocomplete="off" value="${esc(f.duty_manager || '')}" /></div>
      <div class="field"><label for="n-remarks">Remark</label><textarea id="n-remarks" rows="3" maxlength="200">${esc(f.remarks || '')}</textarea><div class="fs-xs muted">Both are printed on the departure update.</div></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="n-go">Save</button>',
  });
  const value = (sel) => /** @type {HTMLInputElement} */ (d.el.querySelector(sel)).value;
  d.el.querySelector('#n-go').addEventListener('click', () => run((s, c) => setFlightNotes(s, id, { dutyManager: value('#n-duty'), remarks: value('#n-remarks') }, c), 'Saved.', () => { closeDrawer(); draw(); }));
}
