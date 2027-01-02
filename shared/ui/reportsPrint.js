/**
 * The printed Ops report (docs/reports-page-plan.md Phase 3), A4 portrait: the three parts of the page for one period.
 * It takes what `reportService.opsOverview` returned and counts nothing.
 */
import { esc, fmtDateTime } from './format.js';
import { printPaper } from './printPaper.js';
import { COMPANY } from '../company.js';
import { flightLabel } from '../flight.js';
import { aboutMinutes } from '../services/forecastService.js';

/** "bag(s) missing" for a count: "bag missing" for 1, "bags missing" for any other. @param {number} n @param {string} label */
export const countWords = (n, label) => label.replace(/\(s\)/g, n === 1 ? '' : 's');

const ID = 'report-print';
const CSS = `
  @page{size:A4 portrait;margin:11mm 11mm 13mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt sans-serif}}
  @media print{
    #${ID} .r-head{display:flex;justify-content:space-between;align-items:center;gap:5mm;border-bottom:.6mm solid #9acd32;padding-bottom:2mm}
    #${ID} h1{font-size:16pt;font-weight:700}
    #${ID} h2{font-size:12pt;font-weight:700;margin:5mm 0 1.5mm;break-after:avoid}
    #${ID} .r-head img{width:42mm}
    #${ID} p{font-size:9pt;color:#000}
    #${ID} .r-row{display:flex;border:.2mm solid #6d8789}
    #${ID} .r-row + .r-row,#${ID} .r-row + p,#${ID} p + .r-row{margin-top:2mm}
    #${ID} .r-row>div{flex:1 1 0;padding:1.5mm 2mm;color:#000;font-size:8.5pt}
    #${ID} .r-row>div+div{border-inline-start:.2mm solid #6d8789}
    #${ID} .r-row b{display:block;font-size:13pt;color:#0b3b40}
    #${ID} .r-row b.bad{color:#b42318}
    #${ID} .r-row i{display:block;font-style:normal;font-size:7.5pt;color:#48595b}
    #${ID} table{width:100%;border-collapse:collapse;margin:0}
    #${ID} thead{display:table-header-group}
    #${ID} tr{break-inside:avoid}
    #${ID} th{background:#0b3b40;color:#fff;font-weight:700;text-align:start;text-transform:none;letter-spacing:0}
    #${ID} th,#${ID} td{border:.2mm solid #6d8789;padding:1mm 1.5mm;font-size:8.5pt;line-height:1.25}
    #${ID} td{color:#000;background:#fff}
    #${ID} .n{text-align:end}
  }`;

const box = (value, label, how = '', bad = false) => `<div><b class="${bad ? 'bad' : ''}">${esc(value)}</b>${esc(label)}${how ? `<i>${esc(how)}</i>` : ''}</div>`;
const count = (n, label, bad = false) => box(n, countWords(n, label), '', bad && n > 0);
const line = (items) => items.map((x) => `${x.n} ${esc(countWords(x.n, x.label))}`).join(' · ');

/** @param {any} r from `opsOverview` @param {string} days the period in dates @param {number} now */
export function reportHtml(r, days, now) {
  const { now: n, done: d } = r;
  const t = d.trucks;
  const state = (f) => ({ Cancelled: 'Cancelled', Completed: 'Closed' }[f.flight.status] || f.outlook.word);
  return `<div class="r-head"><div><h1>Operations report</h1><p>${esc(r.period.label)}: ${esc(days)}. Printed ${esc(fmtDateTime(new Date(now)))}, Riyadh time.</p></div><img src="${esc(COMPANY.logo)}" alt="${esc(COMPANY.name)}" /></div>
    <h2>When this was printed</h2>
    <div class="r-row">${count(n.flightsToWatch, 'flight(s) behind or at risk', true)}${count(n.bagsToDeliver, 'bag(s) still to deliver')}${count(n.bagsMissing, 'bag(s) missing', true)}${count(n.openProblems, 'open problem(s)')}</div>
    ${n.where.length ? `<p>Where the bags still to deliver are: ${n.where.map((l) => `${esc(l.label)} ${l.count}`).join(' · ')}.</p>` : ''}${n.also.length ? `<p>Also: ${line(n.also)}.</p>` : ''}
    <h2>What was done · ${esc(r.period.label)}</h2>
    <p>Bags that reached each step</p>
    <div class="r-row">${d.steps.map((s) => box(s.n, s.label)).join('')}</div>
    <p>How long it took, on average</p>
    <div class="r-row">${d.times.map((x) => box(x.minutes == null ? '—' : aboutMinutes(x.minutes), x.label, x.minutes == null ? 'none in this period' : x.how)).join('')}${box(t.judged ? `${t.onTime} of ${t.judged}` : '—', 'Trucks on time', t.judged ? `${t.percent}%` : 'none in this period')}</div>
    <p>${d.problems.length ? `<strong>Problems:</strong> ${line(d.problems)}.` : 'No problems in this period.'}</p>
    <h2>Flights of this period (${r.flights.length})</h2>
    ${r.flights.length ? `<table><thead><tr><th>Flight</th><th>Cut-off</th><th class="n">Bags</th><th class="n">On the aircraft</th><th class="n">Still to deliver</th><th>State</th></tr></thead><tbody>${r.flights.map((f) => `<tr>
      <td><strong>${esc(flightLabel(f.flight))}</strong></td><td>${f.flight.cut_off_at ? esc(fmtDateTime(f.flight.cut_off_at)) : ''}</td><td class="n">${f.bags}</td><td class="n">${f.onAircraft}</td><td class="n">${f.toDeliver}</td><td>${esc(state(f))}</td></tr>`).join('')}</tbody></table>` : '<p>No flights in this period.</p>'}`;
}

export const printReport = (r, days, now = Date.now()) => printPaper(ID, CSS, reportHtml(r, days, now));
