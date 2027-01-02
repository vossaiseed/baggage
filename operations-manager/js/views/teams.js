/**
 * Team schedule: one day's bag collections, one team per flight and building, and the flights' information sheets
 * (docs/printed-documents-plan.md §13). Opened from the Departure update. Nothing is typed here: staff
 * names come from Assign check-in staff, the leader is written on the paper.
 */
import { read, chip } from '../data.js';
import { collectionDays, flightSheet, teamSchedule } from '../../../shared/services/teamSheetService.js';
import { activeCheckinStaff } from '../../../shared/services/checkinAssignService.js';
import { dayTitle } from '../../../shared/services/departureUpdateService.js';
import { hoursText, printFlightSheets, printTeamSchedule } from '../../../shared/ui/teamSheetPrint.js';
import { flightLabel } from '../../../shared/flight.js';
import { esc, emptyState } from '../ui.js';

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

/** The names Ops chose; who is still missing links to the page that assigns them, when there is anyone to choose between. */
function staffText(t, choice) {
  const open = t.unassigned && choice ? `<a href="#/assign/${encodeURIComponent(t.flight.id)}">${t.staff.length ? `${t.unassigned} not assigned` : 'Not assigned'}</a>` : '';
  return [esc(t.staff.join(', ')), open].filter(Boolean).join('<br>') || '<span class="muted">—</span>';
}

function draw() {
  if (!el) return;
  const list = read((s, u) => collectionDays(s, u), { days: [], start: null });
  const head = (actions) => `<div class="page-header"><div><h1 class="page-title">Team schedule</h1><p class="page-subtitle">One group per flight and building, on the day collection opens. Riyadh time</p></div>
    <div class="page-actions"><a class="btn btn-ghost" href="#/departures">Back to departure update</a>${actions}</div></div>`;
  if (!list.start) { el.innerHTML = head('') + emptyState({ message: 'Nothing to collect yet. Groups appear when a flight has a cut-off and passengers.' }); return; }
  if (!list.days.some((d) => d.date === chosen)) chosen = null;
  const date = chosen || list.start;
  const s = read((st, u) => teamSchedule(st, u, date));
  if (!s) return;
  const choice = read((st) => activeCheckinStaff(st).length > 1, false);
  // Nothing new: leave the page alone, so a redraw does not close a day list someone has open.
  const shown = JSON.stringify([list.days, s, choice]);
  if (el.dataset.drawn === shown && el.querySelector('#team-day')) return;
  el.dataset.drawn = shown;
  el.innerHTML = `${head(`<button type="button" class="btn btn-secondary" id="sheets-print">Print ${s.flights.length} information sheet${s.flights.length === 1 ? '' : 's'}</button><button type="button" class="btn btn-primary" id="team-print-go" ${s.teams.length ? '' : 'disabled'}>Print team schedule</button>`)}
    <div class="field" style="max-width:320px"><label for="team-day">Collection day</label><select id="team-day">${list.days.map((d) => `<option value="${d.date}" ${d.date === date ? 'selected' : ''}>${esc(dayTitle(d.date))} (${d.flights} flight${d.flights === 1 ? '' : 's'})</option>`).join('')}</select></div>
    <p class="fs-sm" id="team-totals">${s.teams.length} group(s) · ${s.flights.length} flight(s) · ${s.pax} passengers. Leader and mobile are written on the paper, and staff where nobody is assigned.</p>
    ${s.missing.length ? `<div class="card mb level-amber fs-sm" id="team-missing" role="status">Before you print: ${s.missing.map((m) => `<strong>${esc(m.what)}</strong> missing on ${esc(m.flights.join(', '))}`).join(' · ')}.</div>` : ''}
    <div class="table-wrap"><table><thead><tr><th class="num">Group</th><th>Flight</th><th>Collection</th><th>Location</th><th>Building</th><th class="num">Passengers</th><th>Check-in staff</th><th>Bring to</th></tr></thead>
      <tbody>${s.teams.map((t) => `<tr data-team="${t.no}"><td class="num">${t.no}</td><td><a href="#/flights/${encodeURIComponent(t.flight.id)}"><strong>${esc(flightLabel(t.flight))}</strong></a></td>
        <td>${esc(hoursText(t.from, t.to))}${t.flight.cut_off_provisional ? `<br>${chip('Not confirmed', 'amber')}` : ''}</td><td>${esc(t.location)}</td><td>${esc(t.building)}</td><td class="num">${t.pax}</td><td data-staff>${staffText(t, choice)}</td><td>${esc(t.warehouse)}</td></tr>`).join('')}</tbody></table></div>`;
  el.querySelector('#team-day').addEventListener('change', (e) => { chosen = /** @type {HTMLSelectElement} */ (e.target).value; draw(); });
  el.querySelector('#team-print-go').addEventListener('click', () => printTeamSchedule(s));
  el.querySelector('#sheets-print').addEventListener('click', () => {
    const sheets = read((st, u) => s.flights.map((f) => flightSheet(st, u, f.id)));
    if (sheets) printFlightSheets(sheets);
  });
}
