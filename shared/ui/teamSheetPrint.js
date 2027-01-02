/** The collection teams' papers in the owner's layout: the team schedule (A4 landscape) and the flight information sheet (A4 portrait, one page per flight). */
import { esc, fmtDateTime, fmtTime } from './format.js';
import { printPaper } from './printPaper.js';
import { COMPANY } from '../company.js';
import { flightLabel, riyadhDate, shortDate } from '../flight.js';
import { airportLabel } from '../airports.js';
import { dayTitle } from '../services/departureUpdateService.js';

const day = (at) => shortDate(riyadhDate(at));
/** "19 Jun 20:00 – 20 Jun 04:00"; the second day only when it is another one. */
export const hoursText = (from, to) => (from ? `${day(from)} ${fmtTime(from)} – ${riyadhDate(from) === riyadhDate(to) ? '' : `${day(to)} `}${fmtTime(to)}` : '');
const two = (n) => String(n).padStart(2, '0');
const logo = () => `<img src="${esc(COMPANY.logo)}" alt="${esc(COMPANY.name)}" />`;
const HEAD = (id) => `
    #${id} .s-head{display:flex;justify-content:space-between;align-items:center;gap:5mm;border-bottom:.6mm solid #9acd32;padding-bottom:2mm;margin-bottom:3mm}
    #${id} .s-head img{width:44mm}
    #${id} h1{font-size:15pt;font-weight:700}
    #${id} p{font-size:9pt;color:#000}
    #${id} table{width:100%;border-collapse:collapse;margin:0;table-layout:fixed}
    #${id} th{background:#0b3b40;color:#fff;font-weight:700;text-align:start;text-transform:none;letter-spacing:0}
    #${id} th,#${id} td{border:.2mm solid #6d8789;padding:1mm 1.3mm;font-size:8.5pt;line-height:1.25;vertical-align:top;overflow-wrap:anywhere}
    #${id} td{color:#000;background:#fff}
    #${id} .n{text-align:end}`;

/* ───────── team schedule ───────── */
const TEAM = 'team-print';
const TEAM_CSS = (date) => `
  @page{size:A4 landscape;margin:9mm 9mm 12mm;@bottom-left{content:"Team schedule ${date}";font:8pt sans-serif}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt sans-serif}}
  @media print{${HEAD(TEAM)}
    #${TEAM} .t-team{break-inside:avoid;margin-bottom:3mm}
    #${TEAM} .t-team h2{display:inline-block;background:#9acd32;color:#0b3b40;font-size:10pt;font-weight:700;padding:1mm 4mm}
    #${TEAM} .t-team td{height:11mm}
    #${TEAM} .t-load{text-align:end;margin-top:.8mm}
  }`;
/** Heading and width of each column; leader and mobile are filled in by hand, the staff too where Ops assigned nobody. The owner's form calls a team a group. */
const TEAM_COLUMNS = [['Flight no.', 7], ['Flight date', 6.5], ['Flight time', 6.5], ['Destination', 11], ['Collection time', 12.5], ['Location', 9], ['Building', 13], ['Total Hajis', 7], ['Group leader', 9.5], ['Mobile no.', 8.5], ['Group staff', 9.5]];

/** @param {any} s from `teamSchedule` @param {number} now */
export function teamScheduleHtml(s, now) {
  return `<div class="s-head"><div><h1>Daily baggage collection team schedule · ${esc(dayTitle(s.date))}</h1>
      <p>${s.teams.length} group(s) · ${s.flights.length} flight(s) · ${s.pax} passengers. Printed ${esc(fmtDateTime(new Date(now)))}. All times are Riyadh time.</p></div>${logo()}</div>
    ${s.teams.map((t) => `<section class="t-team"><h2>Group No. ${two(t.no)}</h2>
      <table><colgroup>${TEAM_COLUMNS.map(([, w]) => `<col style="width:${w}%">`).join('')}</colgroup><thead><tr>${TEAM_COLUMNS.map(([h]) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody><tr><td><strong>${esc(t.flight.code)}</strong></td><td>${esc(t.flight.flight_date ? shortDate(t.flight.flight_date) : '')}</td><td>${t.flight.departure_at ? esc(fmtTime(t.flight.departure_at)) : ''}</td><td>${esc(airportLabel(t.destination?.code))}</td>
        <td>${esc(hoursText(t.from, t.to))}${t.flight.cut_off_provisional ? '<br><strong>not confirmed</strong>' : ''}</td><td>${esc(t.location)}</td><td>${esc(t.building)}</td><td class="n">${t.pax}</td><td></td><td></td><td>${t.staff.map(esc).join('<br>')}</td></tr></tbody></table>
      ${t.warehouse ? `<p class="t-load">Loading instruction: direct to ${esc(t.warehouse)}</p>` : ''}</section>`).join('')}`;
}
export const printTeamSchedule = (s, now = Date.now()) => printPaper(TEAM, TEAM_CSS(s.date), teamScheduleHtml(s, now));

/* ───────── flight information sheet ───────── */
const SHEET = 'sheet-print';
const SHEET_CSS = `
  @page{size:A4 portrait;margin:12mm}
  @media print{${HEAD(SHEET)}
    #${SHEET} .f-sheet+.f-sheet{break-before:page}
    #${SHEET} .f-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:3mm 5mm;margin-bottom:4mm}
    #${SHEET} .f-line{display:flex;gap:2mm;align-items:end;font-size:10pt;min-height:7mm;break-inside:avoid}
    #${SHEET} .f-line b{font-weight:700;white-space:nowrap}
    #${SHEET} .f-line span{flex:1;border-bottom:.25mm solid #0b3b40;color:#000;min-height:5mm}
    #${SHEET} h2{font-size:10.5pt;font-weight:700;margin:4mm 0 1.5mm}
    #${SHEET} .f-two{display:grid;grid-template-columns:3fr 2fr;gap:3mm 5mm}
    #${SHEET} .f-stack{display:grid;gap:3mm;margin-top:3mm}
    #${SHEET} .f-drivers td{height:8mm}
  }`;
const line = (label, value = '') => `<div class="f-line">${label ? `<b>${label}</b>` : ''}<span>${esc(value)}</span></div>`;
/** The form has three driver lines; empty ones are for a driver added by hand. */
const DRIVER_LINES = 3;

/** @param {any} s from `flightSheet` @param {number} now */
export function flightSheetHtml(s, now) {
  const f = s.flight;
  const blank = Array.from({ length: Math.max(0, DRIVER_LINES - s.drivers.length) }, () => ({ name: '', phone: '', truck: '', run: '' }));
  return `<article class="f-sheet"><div class="s-head"><div><h1>Flight information sheet · ${esc(flightLabel(f))}</h1><p>Printed ${esc(fmtDateTime(new Date(now)))}. All times are Riyadh time.</p></div>${logo()}</div>
    <div class="f-grid">${line('Flight no.', f.code)}${line('Flight date', f.flight_date ? `${shortDate(f.flight_date)} ${f.flight_date.slice(0, 4)}` : '')}${line('Departure time', f.departure_at ? fmtTime(f.departure_at) : '')}
      ${line('Destination', airportLabel(s.destination?.code))}${line('Check-in date', s.from ? day(s.from) : '')}${line('Passengers', String(s.pax))}</div>
    ${line('Check-in time', `${hoursText(s.from, s.to)}${s.from && f.cut_off_provisional ? ' (not confirmed)' : ''}`)}
    <h2>Hotels</h2>
    <table><thead><tr><th style="width:52%">Hotel or building</th><th>Location</th><th class="n" style="width:18%">Passengers</th></tr></thead><tbody>
      ${s.places.map((p) => `<tr><td>${esc(p.building)}</td><td>${esc(p.location)}</td><td class="n">${p.pax}</td></tr>`).join('')}${s.unknown ? `<tr><td>Address not known</td><td></td><td class="n">${s.unknown}</td></tr>` : ''}${s.places.length || s.unknown ? '' : '<tr><td>&nbsp;</td><td></td><td></td></tr>'}</tbody></table>
    <h2>Check-in team</h2>
    <div class="f-two">${line('Supervisor')}${line('Mobile no.')}</div><div class="f-stack">${line('Staff names', s.staff[0])}${line('', s.staff[1])}${line('', s.staff.slice(2).join(', '))}</div>
    <h2>Drivers</h2>
    <table class="f-drivers"><thead><tr><th style="width:32%">Driver</th><th>Mobile no.</th><th>Truck</th><th>Run</th></tr></thead><tbody>
      ${[...s.drivers, ...blank].map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.phone)}</td><td>${esc(d.truck)}</td><td>${esc(d.run)}</td></tr>`).join('')}</tbody></table>
    <h2>Control center</h2>
    <div class="f-two">${line('Duty manager', s.dutyManager)}${line('Signature')}</div>
    <div class="f-stack">${line('Remarks', s.remarks)}${line('')}${line('')}</div></article>`;
}
/** @param {any[]} sheets one page each */
export const printFlightSheets = (sheets, now = Date.now()) => printPaper(SHEET, SHEET_CSS, sheets.map((s) => flightSheetHtml(s, now)).join(''));
