/** The printed flight manifest (A4 portrait, the owner's list) and its CSV, for Backend and Ops. */
import { downloadBlob, esc, fmtDateTime } from './format.js';
import { printPaper } from './printPaper.js';
import { COMPANY } from '../company.js';
import { flightLabel } from '../flight.js';
import { airportLabel } from '../airports.js';
import { manifestLedger, ROW_WORDS } from '../services/flightManifestService.js';
import { toCsv } from '../services/reportService.js';

const ID = 'manifest-print';
const CSS = (label, draft) => `
  @page{size:A4 portrait;margin:11mm 9mm 13mm;${draft ? '@top-right{content:"DRAFT";font:700 11pt sans-serif;color:#b42318}' : ''}@bottom-left{content:"Flight manifest ${label}";font:8pt sans-serif}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt sans-serif}}
  @media print{
    #${ID} .m-head{display:flex;justify-content:space-between;align-items:center;gap:5mm;border-bottom:.6mm solid #9acd32;padding-bottom:2mm;margin-bottom:2.5mm}
    #${ID} h1{font-size:14pt;font-weight:700}
    #${ID} h2{font-size:10.5pt;font-weight:700;margin:4mm 0 1mm}
    #${ID} .m-head img{width:44mm}
    #${ID} p{font-size:9pt;color:#000}
    #${ID} .m-draft{border:.4mm solid #b42318;color:#b42318;font-weight:700;padding:1.2mm 2mm;margin-bottom:2.5mm}
    #${ID} table{width:100%;border-collapse:collapse;margin:0}
    #${ID} thead{display:table-header-group}
    #${ID} tr{break-inside:avoid}
    #${ID} th{background:#0b3b40;color:#fff;font-weight:700;text-align:start;text-transform:none;letter-spacing:0;white-space:nowrap}
    #${ID} th,#${ID} td{border:.2mm solid #6d8789;padding:.7mm 1.3mm;font-size:8.5pt;line-height:1.25;vertical-align:top}
    #${ID} td{color:#000;background:#fff}
    #${ID} tr.no-show td{background:#f4b183}
    #${ID} .n{text-align:end}
    #${ID} .nw{white-space:nowrap}
    #${ID} .m-end{break-inside:avoid;margin-top:3mm}
    #${ID} .m-end table{width:auto;min-width:70mm}
  }`;

const kg = (n) => `${n} kg`;
const bagTable = (title, bags, reason) => (!bags.length ? '' : `<h2>${title} (${bags.length})</h2>
  <table><thead><tr><th>Bag tag</th><th>Passenger</th><th class="n">Weight</th>${reason ? '<th>Why</th>' : ''}</tr></thead><tbody>${bags.map((b) => `<tr><td class="nw">${esc(tagText(b))}</td><td>${esc(b.name)}</td><td class="n">${b.weight == null ? '' : kg(b.weight)}</td>${reason ? `<td>${esc(b.reason)}</td>` : ''}</tr>`).join('')}</tbody></table>`);
const tagText = (b) => (b.retag ? 'new tag needed' : b.tag);

/** @param {any} m from `flightManifest` @param {number} now */
export function manifestHtml(m, now) {
  const t = m.totals;
  const f = m.flight;
  const total = (label, value) => `<tr><td><strong>${label}</strong></td><td class="n">${value}</td></tr>`;
  const from = [m.origin, m.destination].map((a) => airportLabel(a?.code)).filter(Boolean).join(' to ');
  const cells = (r) => (r.state === 'checked_in'
    ? `${Array.from({ length: m.tagColumns }, (_, i) => `<td class="nw">${r.bags[i] ? esc(tagText(r.bags[i])) : ''}</td>`).join('')}<td class="n">${r.pcs}</td><td class="n">${r.pcs ? r.weight : ''}</td>`
    : `<td colspan="${m.tagColumns}">${ROW_WORDS[r.state]}</td><td></td><td></td>`);
  return `<div class="m-head"><div><h1>${esc(m.airline)} flight manifest · ${esc(flightLabel(f))}</h1>
      <p>${esc([from, f.departure_at ? `departs ${fmtDateTime(f.departure_at)}` : ''].filter(Boolean).join(' · '))}</p>
      <p>${m.draft ? 'Draft' : 'Final'}. Printed ${esc(fmtDateTime(new Date(now)))}. All times are Riyadh time.</p></div>
      <img src="${esc(COMPANY.logo)}" alt="${esc(COMPANY.name)}" /></div>
    ${m.draft ? `<p class="m-draft">DRAFT: ${esc(m.waiting.join(' · '))}. Print it again when this is done.</p>` : ''}
    <table class="m-list"><thead><tr><th class="n">No.</th><th>Seat</th><th>Gender</th><th>Name</th><th>Document no.</th>${Array.from({ length: m.tagColumns }, (_, i) => `<th>Bag tag ${i + 1}</th>`).join('')}<th class="n">Pcs</th><th class="n">Weight (kg)</th></tr></thead>
    <tbody>${m.rows.map((r, i) => `<tr class="${r.state === 'no_show' ? 'no-show' : ''}"><td class="n">${i + 1}</td><td>${esc(r.seat)}</td><td>${esc(r.gender)}</td><td>${esc(r.name)}</td><td class="nw">${esc(r.document)}</td>${cells(r)}</tr>`).join('')}</tbody></table>
    <div class="m-end"><table class="m-totals"><tbody>${total('Total passengers', t.pax)}${total('No show', t.noShow)}${t.toVisit ? total('Not visited yet', t.toVisit) : ''}${total('Checked in', t.checkedIn)}${total('Pieces checked in', t.pcs)}${total('Weight checked in', kg(t.weight))}${m.notTravelling.length || m.withoutPassenger.length ? total('Pieces travelling', `${m.travelling.pcs} (${kg(m.travelling.weight)})`) : ''}</tbody></table></div>
    ${bagTable('Bags not travelling', m.notTravelling, true)}
    ${bagTable('Bags on this flight without their passenger', m.withoutPassenger, false)}`;
}

/** One line for a screen: "270 passengers · 8 no show · 262 checked in · 531 bags · 11800 kg". */
export const manifestLine = (m) => [`${m.totals.checkedIn} of ${m.totals.pax} passengers checked in`, m.totals.noShow && `${m.totals.noShow} no show`, `${m.totals.pcs} bag(s), ${kg(m.totals.weight)}`].filter(Boolean).join(' · ');

export const printManifest = (m, now = Date.now()) => printPaper(ID, CSS(flightLabel(m.flight), m.draft), manifestHtml(m, now));

export function downloadManifest(m) {
  const { columns, rows } = manifestLedger(m);
  downloadBlob(`manifest-${m.flight.code.replace(/\s+/g, '')}-${m.flight.flight_date || 'no-date'}${m.draft ? '-draft' : ''}.csv`, toCsv(columns, rows), 'text/csv');
}
