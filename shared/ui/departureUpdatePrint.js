/** The printed departure update of one day: A4 landscape, in the columns of the owner's own list, headings on every page. */
import { esc, fmtDateTime, fmtTime } from './format.js';
import { printPaper } from './printPaper.js';
import { COMPANY } from '../company.js';
import { riyadhDate, shortDate } from '../flight.js';
import { dayTitle } from '../services/departureUpdateService.js';

const ID = 'departure-print';
const CSS = (date) => `
  @page{size:A4 landscape;margin:9mm 9mm 12mm;@bottom-left{content:"Departure update ${date}";font:8pt sans-serif}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt sans-serif}}
  @media print{
    #${ID} .d-head{display:flex;justify-content:space-between;align-items:center;border-bottom:.6mm solid #9acd32;padding-bottom:2mm;margin-bottom:2.5mm}
    #${ID} h1{font-size:15pt;font-weight:700}
    #${ID} .d-head img{width:44mm}
    #${ID} p{font-size:9pt;color:#000}
    #${ID} table{width:100%;border-collapse:collapse;margin:0;table-layout:auto}
    #${ID} thead{display:table-header-group}
    #${ID} tr{break-inside:avoid}
    #${ID} th{background:#0b3b40;color:#fff;font-weight:700;text-align:start;text-transform:none;letter-spacing:0}
    #${ID} th,#${ID} td{border:.2mm solid #6d8789;padding:1mm 1.3mm;font-size:7.8pt;line-height:1.25;vertical-align:top}
    #${ID} td{color:#000;background:#fff}
    #${ID} tr.off td{background:#fbe3e3}
    #${ID} .n{text-align:end}
    #${ID} .nw{white-space:nowrap}
  }`;

/** "10:15 – 18:15"; the day is added where it is not the flight's own. @param {any} row */
export function collectionText(row) {
  const c = row.collection;
  if (!c?.from) return '';
  const day = (at) => (riyadhDate(at) === row.flight.flight_date ? '' : `${shortDate(riyadhDate(at))} `);
  const to = `${riyadhDate(c.to) === riyadhDate(c.from) ? '' : day(c.to) || `${shortDate(riyadhDate(c.to))} `}${fmtTime(c.to)}`;
  return `${day(c.from)}${fmtTime(c.from)} – ${to}`;
}

export const placesText = (row) => [...row.places.map((p) => `${p.name} (${p.pax})`), row.unknown ? `address not known (${row.unknown})` : ''].filter(Boolean).join(', ');

/** @param {any} update from `departureUpdate` @param {number} now */
export function departureHtml(update, now) {
  const t = update.totals;
  const missing = '<strong>missing</strong>';
  return `<div class="d-head"><div><h1>Departure update · ${esc(dayTitle(update.date))}</h1>
      <p>${t.flights} flight(s) · ${t.paxCheckedIn} of ${t.pax} passengers checked in · ${t.covered} of ${t.bags} bags on a transport voucher${t.cancelled ? ` · ${t.cancelled} cancelled` : ''}. Printed ${esc(fmtDateTime(new Date(now)))}. All times are Riyadh time.</p></div>
      <img src="${esc(COMPANY.logo)}" alt="${esc(COMPANY.name)}" /></div>
    <table><thead><tr>${['No.', 'Flight', 'Voucher No.', 'Departs', 'Destination', 'Country', 'Total pax', 'Checked in', 'Collection', 'Hotel (passengers)', 'Origin', 'State', 'Duty manager', 'Remarks'].map((h) => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${update.rows.map((r, i) => {
    const off = r.flight.status === 'Cancelled';
    return `<tr class="${off ? 'off' : ''}"><td class="n">${i + 1}</td><td class="nw"><strong>${esc(r.flight.code)}</strong></td>
      <td>${r.vouchers.map((v) => `<span class="nw">${esc(v.no)}</span>`).join('<br>')}${r.vouchers.length ? `<br>${r.covered} of ${r.bags} bags` : ''}</td>
      <td class="nw">${r.departureAt ? esc(fmtTime(r.departureAt)) : off ? '' : missing}</td><td>${r.destination ? `${esc([r.destination.city, r.destination.code].filter(Boolean).join(' · '))}` : off ? '' : missing}</td><td>${esc(r.destination?.country || '')}</td>
      <td class="n">${r.pax}</td><td class="n">${r.paxCheckedIn}</td><td>${esc(collectionText(r))}${r.collection?.done ? ' (done)' : ''}</td><td>${esc(placesText(r))}</td><td>${esc(r.origin || '')}</td>
      <td><strong>${esc(r.state.word)}</strong></td><td>${esc(r.dutyManager)}</td><td>${esc(r.remarks)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

export const printDepartures = (update, now) => printPaper(ID, CSS(update.date), departureHtml(update, now));
