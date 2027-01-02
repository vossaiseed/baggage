/**
 * Flight summary (docs/flight-summary-report-plan.md): every flight with its bags, where they are, and its trucks and
 * drivers (`#/reports/flights`), and one flight in full (`#/reports/flights/:id`). Read-only; every number comes from
 * shared/services/flightSummaryService.js.
 */
import { S, read, chip } from '../data.js';
import { flightSummaries, flightSummary, MOVEMENT_LINES, SUMMARY_BAG_COLUMNS, SUMMARY_COLUMNS, summaryBagLedger, summaryLedger } from '../../../shared/services/flightSummaryService.js';
import { dayTitle, departureDays } from '../../../shared/services/departureUpdateService.js';
import { airportLabel } from '../../../shared/airports.js';
import { toCsv } from '../../../shared/services/reportService.js';
import { printSummaries, printSummary } from '../../../shared/ui/flightSummaryPrint.js';
import { riyadhDate } from '../../../shared/flight.js';
import { esc, fmtDateTime, fmtTime, fmtWeight, downloadBlob, emptyState } from '../ui.js';

/** Bags listed at once; the search covers all of them. */
const SHOWN = 200;
const LINE_LABEL = new Map(MOVEMENT_LINES.map((l) => [l.key, l.label]));
const plain = (v) => String(v || '').toUpperCase().replace(/[\s-]+/g, '');
const time = (at) => (at ? `<span title="${esc(fmtDateTime(at))}">${esc(fmtTime(at))}</span>` : '—');
const red = (text) => `<strong style="color:var(--danger)">${esc(text)}</strong>`;

let el = null;
/** The flight in full; null on the list. */
let flightId = null;
let filters = { date: '', query: '' };
let bagQuery = '';
/** "Include the bag list" on the printed page. */
let printBags = false;
let drawn = '';

export function render(params, app) {
  el = app;
  const id = params?.id || null;
  if (id !== flightId) { bagQuery = ''; printBags = false; }
  flightId = id;
  drawn = '';
  draw();
  return { destroy, refresh: draw, poll: draw };
}
export function destroy() { el = null; }

const draw = () => { if (el) (flightId ? drawFlight : drawList)(); };

/** True when there is nothing new, so the refresh leaves the page (and what is open on it) alone. */
function unchanged(data) {
  const next = JSON.stringify(data);
  if (next === drawn) return true;
  drawn = next;
  return false;
}

const actions = (back) => `<div class="page-actions">${back}<button type="button" class="btn btn-secondary" id="fs-csv">Download CSV</button><button type="button" class="btn btn-primary" id="fs-print">Print</button></div>`;
const saveCsv = (name, columns, rows) => downloadBlob(`${name}.csv`, toCsv([...columns], rows), 'text/csv');

/* ───────────────────────── all flights ───────────────────────── */

/** "50 bags", or what an empty truck is on its way to collect. */
const runBags = (r) => (r.bags ? `${r.bags} bag${r.bags === 1 ? '' : 's'}` : `0 loaded, about ${r.expected} expected`);

function noTruckHtml(r) {
  return [
    r.noCollectionTruck && `${r.noCollectionTruck} bag(s) have no collection truck yet`,
    r.noAirportTruck && `${r.noAirportTruck} bag(s) at the warehouse are not on an airport truck yet`,
  ].filter(Boolean).map((t) => `<div class="fs-sm level-amber" data-no-truck>${esc(t)}</div>`).join('');
}

function rowHtml(r) {
  const where = r.movement.filter((l) => l.count).map((l) => `<div>${l.count} · ${esc(l.label)}${l.missing ? ` ${red(`${l.missing} missing`)}` : ''}${l.setAside ? ` ${red(`${l.setAside} set aside`)}` : ''}</div>`);
  const runs = r.runs.map((x) => `<div class="fs-run"><strong>${esc(x.truckId)}</strong> ${esc(x.driver || 'no driver')} <span class="muted">${esc(runBags(x))}</span> ${chip(x.progress.label, x.progress.tone)}</div>`);
  return `<tr data-summary-row="${esc(r.flight.id)}">
    <td><a href="#/reports/flights/${encodeURIComponent(r.flight.id)}"><strong>${esc(r.label)}</strong></a><div class="fs-xs muted">${esc(r.airline)}</div><div class="fs-xs muted">Cut-off ${esc(fmtDateTime(r.flight.cut_off_at))}</div></td>
    <td class="num" data-label="Bags">${r.total}</td>
    <td class="fs-sm" data-label="Where"><div>${where.join('') || '<span class="muted">No bags yet</span>'}${rebookedHtml(r)}</div></td>
    <td class="fs-sm" data-label="Trucks"><div>${runs.join('') || '<span class="muted">No truck yet</span>'}${noTruckHtml(r)}</div></td>
    <td data-label="State"><span title="${esc(r.reason)}">${chip(r.state.word, r.state.tone)}</span></td></tr>`;
}

const rebookedHtml = (r) => r.rebookedAway.map((x) => `<div class="fs-sm" data-rebooked>${x.count} bag(s) rebooked to <a href="#/reports/flights/${encodeURIComponent(x.flightId)}">${esc(x.label)}</a></div>`).join('');

const listRows = () => read((s, u) => flightSummaries(s, u, { now: Date.now(), date: filters.date || null, query: filters.query }), []) || [];

/** Only the table: the search box keeps its cursor. */
function listTable(rows) {
  const t = rows.reduce((n, r) => n + r.total, 0);
  for (const id of ['#fs-csv', '#fs-print']) /** @type {HTMLButtonElement} */ (el.querySelector(id)).disabled = !rows.length;
  el.querySelector('#fs-total').textContent = `${rows.length} flight(s) · ${t} bag(s)`;
  el.querySelector('#fs-list').innerHTML = rows.length ? `<div class="table-wrap"><table class="fs-cards"><thead><tr><th>Flight</th><th class="num">Bags</th><th>Where the bags are</th><th>Trucks and drivers</th><th>State</th></tr></thead>
    <tbody>${rows.map(rowHtml).join('')}</tbody></table></div>` : emptyState({ message: filters.query ? 'No flight, driver or truck matches.' : 'No flights to show.' });
}

function drawList() {
  const days = read((s, u) => departureDays(s, u, { now: Date.now() }), { days: [] }).days;
  if (filters.date && !days.some((d) => d.date === filters.date)) filters.date = '';
  const rows = listRows();
  if (unchanged([days, rows, filters]) && el.querySelector('#fs-list')) return;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Flight summary</h1><p class="page-subtitle">Each flight's bags, where they are, and the trucks and drivers that carry them. Riyadh time</p></div>
      ${actions('<a class="btn btn-ghost" href="#/reports">Back to reports</a>')}</div>
    <div class="toolbar">
      <select id="fs-day" aria-label="Day"><option value="">All live flights</option>${days.map((d) => `<option value="${d.date}" ${d.date === filters.date ? 'selected' : ''}>${esc(dayTitle(d.date))} (${d.flights})</option>`).join('')}</select>
      <input type="search" id="fs-query" placeholder="Flight, driver, truck or plate" aria-label="Search by flight, driver, truck or plate" autocomplete="off" value="${esc(filters.query)}" />
      <span class="fs-sm muted" id="fs-total" role="status"></span></div>
    <div id="fs-list"></div>`;
  listTable(rows);
  const again = () => { const next = listRows(); unchanged([days, next, filters]); listTable(next); };
  el.querySelector('#fs-day').addEventListener('change', (e) => { filters.date = /** @type {HTMLSelectElement} */ (e.target).value; again(); });
  el.querySelector('#fs-query').addEventListener('input', (e) => { filters.query = /** @type {HTMLInputElement} */ (e.target).value; again(); });
  // Read again on the tap: the paper and the file hold what is shown, as it is now.
  el.querySelector('#fs-print').addEventListener('click', () => printSummaries(listRows(), `${filters.date ? dayTitle(filters.date) : 'all live flights'}${filters.query ? ` · “${filters.query.trim()}”` : ''}`));
  el.querySelector('#fs-csv').addEventListener('click', () => saveCsv(`flight-summary-${filters.date || `live-${riyadhDate(Date.now())}`}`, SUMMARY_COLUMNS, summaryLedger(listRows())));
}

/* ───────────────────────── one flight ───────────────────────── */

function lineHtml(l) {
  const marks = `${l.missing ? ` ${chip(`${l.missing} missing`, 'red')}` : ''}${l.setAside ? ` ${chip(`${l.setAside} set aside`, 'red')}` : ''}`;
  const name = l.statuses.length > 1 || (l.count && l.key === 'not_travelling')
    ? `<details data-keep="${l.key}"><summary>${esc(l.label)}${marks}</summary>${l.statuses.map((x) => `<div class="fs-sm muted">${x.count} · ${esc(x.status)}</div>`).join('')}</details>` : `${esc(l.label)}${marks}`;
  return `<div class="fs-line ${l.count ? '' : 'is-empty'}" data-line="${l.key}"><div>${name}</div>
    <div class="n"><strong>${l.count}</strong> <span class="fs-xs muted">${l.percent}%</span></div>
    <div class="fs-bar ${l.key === 'not_travelling' ? 'side' : ''}" aria-hidden="true"><span style="width:${l.percent}%"></span></div>
    <div class="fs-xs muted when">${l.lastAt ? esc(fmtDateTime(l.lastAt)) : ''}</div></div>`;
}

function runHtml(r) {
  const bags = r.bags ? `<strong>${r.bags}</strong>${r.onTruck !== r.bags ? ` <span class="muted">(${r.onTruck} on the truck)</span>` : ''}${r.expected ? `<div class="fs-xs muted">about ${r.expected} more expected</div>` : ''}` : esc(runBags(r));
  return `<tr data-run="${esc(r.tripId)}">
    <td data-label="Truck"><div><strong class="fs-nowrap">${esc(r.truckId)}</strong><div class="fs-xs muted">${esc(r.plate)}</div></div></td>
    <td data-label="Driver"><div>${esc(r.driver || '—')}${r.driverPhone ? `<div class="fs-xs"><a href="tel:${esc(r.driverPhone.replace(/[^+\d]/g, ''))}">${esc(r.driverPhone)}</a></div>` : ''}</div></td>
    <td data-label="From, to"><div>${esc(r.from || '—')}${r.buildings ? ` <span class="muted">(${r.buildings} building${r.buildings === 1 ? '' : 's'})</span>` : ''} → ${esc(r.to || '—')}</div></td>
    <td data-label="Bags"><div>${bags}${r.beforeRebooking ? `<div class="fs-xs muted">${r.beforeRebooking} before rebooking</div>` : ''}</div></td>
    <td data-label="Status"><div>${chip(r.progress.label, r.progress.tone)}${r.missing ? `<div class="fs-xs">${red(`${r.missing} of this flight missing`)}</div>` : ''}${r.changes.map((c) => `<div class="fs-xs" data-change>${esc(c.text)} at ${time(c.at)}${c.reason ? `: ${esc(c.reason)}` : ''}</div>`).join('')}</div></td>
    <td data-label="Times"><div class="fs-sm fs-nowrap">Sent ${time(r.sentAt)}<br>Left ${time(r.leftAt)}<br>Arrived ${time(r.arrivedAt)}</div></td>
    ${r.type === 'Airport' ? `<td data-label="Voucher"><span class="mono">${esc(r.voucher || '—')}</span></td>` : ''}</tr>`;
}

function runsHtml(title, runs, none) {
  return `<h3 class="fs-run-title">${title}</h3>${runs.length ? `<div class="table-wrap"><table class="fs-cards"><thead><tr><th>Truck</th><th>Driver</th><th>From, to</th><th>Bags of this flight</th><th>Status</th><th>Times</th>${runs[0].type === 'Airport' ? '<th>Voucher</th>' : ''}</tr></thead>
    <tbody>${runs.map(runHtml).join('')}</tbody></table></div>` : `<p class="fs-sm muted">${none}</p>`}`;
}

const rideText = (x) => (x ? `<div>${esc(x.truckId)} · ${esc(x.driver || '—')}${x.beforeRebooking ? '<div class="fs-xs muted">before rebooking</div>' : ''}</div>` : '—');

function bagTable(r) {
  const q = plain(bagQuery);
  const rows = r.bags.filter((b) => !q || [b.tag, b.traveler, b.status, ...[b.collection, b.airport].flatMap((x) => (x ? [x.truckId, x.plate, x.driver] : []))].some((v) => plain(v).includes(q)));
  el.querySelector('#fs-bags-shown').textContent = rows.length > SHOWN ? `The first ${SHOWN} of ${rows.length}. Search to find the others.` : `${rows.length} bag(s)`;
  el.querySelector('#fs-bags').innerHTML = rows.length ? `<div class="table-wrap"><table class="fs-cards"><thead><tr><th>Airline tag</th><th>Traveler</th><th class="num">Weight</th><th>Status</th><th>Collection truck</th><th>Airport truck</th></tr></thead>
    <tbody>${rows.slice(0, SHOWN).map((b) => `<tr data-bag="${esc(b.id)}"><td class="mono" data-label="Airline tag">${esc(b.tag || 'No tag yet')}</td><td data-label="Traveler">${esc(b.traveler || '—')}</td><td class="num" data-label="Weight">${b.weight == null ? '—' : esc(fmtWeight(b.weight))}</td>
      <td data-label="Status"><div>${esc(b.status)}${b.status === LINE_LABEL.get(b.line) ? '' : `<div class="fs-xs muted">${esc(LINE_LABEL.get(b.line))}</div>`}${b.missing ? red('Reported missing') : ''}${b.setAside ? red('Set aside at screening') : ''}</div></td>
      <td data-label="Collection">${rideText(b.collection)}</td><td data-label="Airport">${rideText(b.airport)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="fs-sm muted">No bag matches.</p>';
}

function drawFlight() {
  const back = '<a class="btn btn-ghost" href="#/reports/flights">All flights</a>';
  if (!S().flights.some((f) => f.id === flightId && !f.legacy)) {
    drawn = '';
    el.innerHTML = `<div class="page-header"><h1 class="page-title">Flight summary</h1>${back}</div>${emptyState({ message: 'This flight is not in the list any more.' })}`;
    return;
  }
  const r = read((s, u) => flightSummary(s, u, flightId, { now: Date.now() }));
  if (!r || (unchanged(r) && el.querySelector('#fs-bags'))) return;
  const open = new Set([...el.querySelectorAll('details[data-keep][open]')].map((d) => d.dataset.keep));
  const f = r.flight;
  const facts = [r.airline, r.destination && `to ${airportLabel(r.destination.code)}`, r.departureAt && `departs ${fmtDateTime(r.departureAt)}`, `cut-off ${fmtDateTime(f.cut_off_at)}${f.cut_off_provisional ? ' (not confirmed)' : ''}`].filter(Boolean).join(' · ');
  const part = (type) => r.runs.filter((x) => x.type === type);
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">${esc(r.label)}</h1><p class="page-subtitle">${esc(facts)}</p></div>${actions(back)}</div>
    <label class="checkbox-row fs-sm mb"><input type="checkbox" id="fs-print-bags" ${printBags ? 'checked' : ''} /> Include the bag list when printing</label>
    <div class="row wrap gap-2 mb" id="fs-state">${chip(r.state.word, r.state.tone)}<span class="fs-sm">${esc(r.reason)}</span>
      ${r.openExceptions ? `<a class="chip chip-red" href="#/exceptions">${r.openExceptions} open exception(s)</a>` : ''}</div>
    <section class="card"><h2 class="section-title">Baggage movement: ${r.total} bag(s)</h2><div id="fs-movement">${r.movement.map(lineHtml).join('')}</div>${rebookedHtml(r)}</section>
    <section class="card mt" id="fs-trucks"><h2 class="section-title">Trucks and drivers</h2>${noTruckHtml(r)}
      ${runsHtml('Building to warehouse', part('Collection'), 'No collection truck yet.')}${runsHtml('Warehouse to airport', part('Airport'), 'No airport truck carries bags of this flight yet.')}</section>
    <section class="card mt"><details data-keep="bags"><summary><strong>Bags: who carried each one (${r.total})</strong></summary>
      <div class="toolbar mt"><input type="search" id="fs-bag-query" placeholder="Tag, traveler, driver or truck" aria-label="Search the bags" autocomplete="off" value="${esc(bagQuery)}" /><span class="fs-sm muted" id="fs-bags-shown" role="status"></span></div>
      <div id="fs-bags"></div></details></section>`;
  el.querySelectorAll('details[data-keep]').forEach((d) => { /** @type {HTMLDetailsElement} */ (d).open = open.has(d.dataset.keep); });
  bagTable(r);
  el.querySelector('#fs-bag-query').addEventListener('input', (e) => { bagQuery = /** @type {HTMLInputElement} */ (e.target).value; bagTable(r); });
  const fresh = (use) => () => { const next = read((s, u) => flightSummary(s, u, flightId, { now: Date.now() })); if (next) use(next); };
  el.querySelector('#fs-print-bags').addEventListener('change', (e) => { printBags = /** @type {HTMLInputElement} */ (e.target).checked; });
  el.querySelector('#fs-print').addEventListener('click', fresh((x) => printSummary(x, { bags: printBags })));
  el.querySelector('#fs-csv').addEventListener('click', fresh((x) => saveCsv(`flight-summary-${x.flight.code.replace(/\s+/g, '')}-${x.flight.flight_date || 'no-date'}`, SUMMARY_BAG_COLUMNS, summaryBagLedger(x))));
}
