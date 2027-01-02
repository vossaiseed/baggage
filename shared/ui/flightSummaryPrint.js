/**
 * The printed flight summary (docs/flight-summary-report-plan.md §7), A4 landscape: the list of flights, or one flight
 * with its trucks. Driver phone numbers are never printed (owner's answer): printed copies are passed around.
 */
import { esc, fmtDateTime, fmtTime } from './format.js';
import { printPaper } from './printPaper.js';
import { COMPANY } from '../company.js';
import { airportLabel } from '../airports.js';
import { riyadhDate } from '../flight.js';
import { MOVEMENT_LINES } from '../services/flightSummaryService.js';

const ID = 'summary-print';
/** @param {string} foot plain text for the foot of every page */
const CSS = (foot) => `
  @page{size:A4 landscape;margin:9mm 9mm 12mm;@bottom-left{content:"${foot.replace(/["\\\n]/g, ' ')}";font:8pt sans-serif}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt sans-serif}}
  @media print{
    #${ID} .s-head{display:flex;justify-content:space-between;align-items:center;gap:5mm;border-bottom:.6mm solid #9acd32;padding-bottom:2mm;margin-bottom:2.5mm}
    #${ID} h1{font-size:15pt;font-weight:700}
    #${ID} h2{font-size:10.5pt;font-weight:700;margin:4mm 0 1mm;break-after:avoid}
    #${ID} .s-head img{width:44mm}
    #${ID} p{font-size:9pt;color:#000}
    #${ID} table{width:100%;border-collapse:collapse;margin:0}
    #${ID} table.s-move{width:auto;min-width:150mm}
    #${ID} thead{display:table-header-group}
    #${ID} tr{break-inside:avoid}
    #${ID} th{background:#0b3b40;color:#fff;font-weight:700;text-align:start;text-transform:none;letter-spacing:0}
    #${ID} th,#${ID} td{border:.2mm solid #6d8789;padding:1mm 1.3mm;font-size:8pt;line-height:1.25;vertical-align:top}
    #${ID} td{color:#000;background:#fff}
    #${ID} tr.off td{background:#fbe3e3}
    #${ID} .n{text-align:end}
    #${ID} .nw{white-space:nowrap}
    #${ID} .bad{color:#b42318;font-weight:700}
  }`;

const table = (heads, rows, cls = '') => `<table class="${cls}"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
const head = (title, text, now) => `<div class="s-head"><div><h1>${esc(title)}</h1><p>${esc(text)} Printed ${esc(fmtDateTime(new Date(now)))}. All times are Riyadh time.</p></div><img src="${esc(COMPANY.logo)}" alt="${esc(COMPANY.name)}" /></div>`;
const marks = (x) => [x.missing && `${x.missing} missing`, x.setAside && `${x.setAside} set aside`].filter(Boolean).map((t) => ` <span class="bad">${t}</span>`).join('');
const noTruck = (r) => [r.noCollectionTruck && `${r.noCollectionTruck} bag(s) have no collection truck yet.`, r.noAirportTruck && `${r.noAirportTruck} bag(s) at the warehouse are not on an airport truck yet.`].filter(Boolean);
const rebooked = (r) => r.rebookedAway.map((x) => `${x.count} bag(s) rebooked to ${esc(x.label)}.`);
const bagsText = (r, unit = '') => (r.bags ? `${r.bags}${unit}${r.onTruck !== r.bags ? ` of ${r.onTruck} on the truck` : ''}${r.expected ? `, about ${r.expected} more expected` : ''}` : `0${unit}, about ${r.expected} expected`);
const runLine = (r) => `<span class="nw"><strong>${esc(r.truckId)}</strong> ${esc(r.driver || 'no driver')}</span>, ${bagsText(r, ' bag(s)')}. ${esc(r.progress.label)}`;

/** @param {any[]} rows from `flightSummaries`, as shown @param {string} title what is shown @param {number} now */
export function summariesHtml(rows, title, now) {
  const total = rows.reduce((n, r) => n + r.total, 0);
  const part = (r, type) => r.runs.filter((x) => x.type === type).map(runLine).join('<br>');
  return head(`Flight summary · ${title}`, `${rows.length} flight(s) · ${total} bag(s).`, now)
    + table(['Flight', 'Airline', 'Cut-off', 'Bags', 'Where the bags are', 'Building to warehouse', 'Warehouse to airport', 'State'], rows.map((r) => `<tr class="${r.flight.status === 'Cancelled' ? 'off' : ''}">
      <td class="nw"><strong>${esc(r.label)}</strong></td><td>${esc(r.airline)}</td><td class="nw">${esc(fmtDateTime(r.flight.cut_off_at))}</td><td class="n">${r.total}</td>
      <td>${[...r.movement.filter((l) => l.count).map((l) => `${l.count} · ${esc(l.label)}${marks(l)}`), ...rebooked(r)].join('<br>') || 'No bags yet'}</td>
      <td>${[part(r, 'Collection'), r.noCollectionTruck && `<strong>${r.noCollectionTruck} with no truck yet</strong>`].filter(Boolean).join('<br>')}</td>
      <td>${[part(r, 'Airport'), r.noAirportTruck && `<strong>${r.noAirportTruck} not on a truck yet</strong>`].filter(Boolean).join('<br>')}</td>
      <td><strong>${esc(r.state.word)}</strong></td></tr>`));
}

/** @param {any} r from `flightSummary` @param {{ bags?: boolean }} opts `bags`: the list bag by bag too @param {number} now */
export function summaryHtml(r, { bags = false }, now) {
  const f = r.flight;
  const facts = [r.airline, r.destination && `to ${airportLabel(r.destination.code)}`, r.departureAt && `departs ${fmtDateTime(r.departureAt)}`, `cut-off ${fmtDateTime(f.cut_off_at)}${f.cut_off_provisional ? ' (not confirmed)' : ''}`].filter(Boolean).join(' · ');
  /** The day is added when it is not the day the truck was sent. */
  const at = (iso, run) => (!iso ? '' : esc(run.sentAt && riyadhDate(iso) === riyadhDate(run.sentAt) ? fmtTime(iso) : fmtDateTime(iso)));
  const runs = (title, type, none) => {
    const list = r.runs.filter((x) => x.type === type);
    const airport = type === 'Airport';
    return `<h2>${title}</h2>${!list.length ? `<p>${none}</p>` : table(['Truck', 'Plate', 'Driver', 'From', 'To', 'Bags of this flight', 'Status', 'Sent', 'Left', 'Arrived', ...(airport ? ['Voucher'] : [])], list.map((x) => `<tr>
      <td class="nw"><strong>${esc(x.truckId)}</strong></td><td class="nw">${esc(x.plate)}</td><td>${esc(x.driver)}</td><td>${esc(x.from)}${x.buildings ? ` (${x.buildings} building${x.buildings === 1 ? '' : 's'})` : ''}</td><td>${esc(x.to)}</td>
      <td>${bagsText(x)}${x.beforeRebooking ? `<br>${x.beforeRebooking} before rebooking` : ''}</td><td>${esc(x.progress.label)}${x.missing ? `<br><span class="bad">${x.missing} of this flight missing</span>` : ''}${x.changes.map((c) => `<br>${esc(c.text)} at ${esc(fmtTime(c.at))}${c.reason ? `: ${esc(c.reason)}` : ''}`).join('')}</td>
      <td class="nw">${x.sentAt ? esc(fmtDateTime(x.sentAt)) : ''}</td><td class="nw">${at(x.leftAt, x)}</td><td class="nw">${at(x.arrivedAt, x)}</td>${airport ? `<td class="nw">${esc(x.voucher)}</td>` : ''}</tr>`))}`;
  };
  const label = new Map(MOVEMENT_LINES.map((l) => [l.key, l.label]));
  const ride = (x) => (x ? `${esc(x.truckId)} · ${esc(x.driver)}${x.beforeRebooking ? ' (before rebooking)' : ''}` : '');
  const notes = [...noTruck(r), ...rebooked(r), r.openExceptions && `${r.openExceptions} open exception(s).`].filter(Boolean);
  return head(`Flight summary · ${r.label}`, `${facts}.`, now)
    + `<p><strong>${esc(r.state.word)}</strong>${r.reason ? `: ${esc(r.reason)}` : ''}</p>${notes.length ? `<p>${notes.join(' ')}</p>` : ''}
    <h2>Baggage movement</h2>${table(['Where', 'Bags', '%', 'Statuses', 'Last movement'], [...r.movement.map((l) => `<tr><td>${esc(l.label)}${marks(l)}</td><td class="n">${l.count}</td><td class="n">${l.percent}</td><td>${l.statuses.map((x) => `${x.count} ${esc(x.status)}`).join(', ')}</td><td class="nw">${l.lastAt ? esc(fmtDateTime(l.lastAt)) : ''}</td></tr>`), `<tr><td><strong>Total</strong></td><td class="n"><strong>${r.total}</strong></td><td></td><td></td><td></td></tr>`], 's-move')}
    ${runs('Trucks: building to warehouse', 'Collection', 'No collection truck yet.')}${runs('Trucks: warehouse to airport', 'Airport', 'No airport truck carries bags of this flight yet.')}
    ${bags ? `<h2>Bags (${r.bags.length})</h2>${table(['Airline tag', 'Traveler', 'Weight (kg)', 'Where', 'Status', 'Collection truck', 'Airport truck'], r.bags.map((b) => `<tr><td class="nw">${esc(b.tag || 'No tag yet')}</td><td>${esc(b.traveler)}</td><td class="n">${b.weight ?? ''}</td><td>${esc(label.get(b.line))}</td>
      <td>${esc(b.status)}${b.missing ? ' <span class="bad">Reported missing</span>' : ''}${b.setAside ? ' <span class="bad">Set aside at screening</span>' : ''}</td><td>${ride(b.collection)}</td><td>${ride(b.airport)}</td></tr>`), 's-bags')}` : ''}`;
}

export const printSummaries = (rows, title, now = Date.now()) => printPaper(ID, CSS(`Flight summary ${title}`), summariesHtml(rows, title, now));
export const printSummary = (r, opts, now = Date.now()) => printPaper(ID, CSS(`Flight summary ${r.label}`), summaryHtml(r, opts, now));
