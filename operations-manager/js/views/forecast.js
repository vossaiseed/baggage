/**
 * 24-hour forecast (docs/forecast-plan.md): every flight that still needs watching, most urgent first.
 *   · Past cut-off, not finished — cut-off passed, bags still not accounted for (ranked first);
 *   · Next 24 hours — the ranked list, as before;
 *   · Cut-off to confirm — a provisional cut-off (from an import) more than 24 h away: not ranked, Edit cut-off.
 * Each flight says On time · At risk · Behind · Will miss cut-off, and why (`forecastService.outlookFor`), with its
 * 12-hour window drawn as a bar. Worked out on every draw: every 5 minutes, and whenever the data changes.
 */
import { read, chip, untilText } from '../data.js';
import * as fl from '../../../shared/services/flightService.js';
import { WINDOW } from '../../../shared/constants.js';
import { esc, fmtDateTime, fmtTime, emptyState } from '../ui.js';
import { windowBarHtml, outlookChipHtml } from '../../../shared/ui/windowBar.js';
import { openEdit } from './flights.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let timer = null;
/** Only this outlook level, from a tile tap; null = all. */
let only = null;

export function render(params, app) {
  el = app;
  only = null;
  draw();
  timer = setInterval(draw, WINDOW.forecastRefreshMin * 60000);
  return { destroy, refresh: draw, poll: draw };
}
export function destroy() { el = null; if (timer) clearInterval(timer); timer = null; }

const TILES = [['red', 'Will miss cut-off', 'fg-delayed'], ['amber', 'Behind', 'fg-behind'], ['risk', 'At risk', 'fg-risk'], ['green', 'On time', 'fg-on_time']];

function row(r, now) {
  const f = r.flight;
  const tint = r.level === 'green' ? '' : `alert-${r.level}`;
  return `<article class="board-row ${tint}" data-flight="${esc(f.id)}">
    <div class="board-top">
      <div>
        <strong class="fs-lg">${esc(flightLabel(f))}</strong> <span class="fs-sm muted">${esc(f.route || '')}</span>
        <div class="fs-sm muted">cut-off ${esc(fmtDateTime(f.cut_off_at))} · ${esc(untilText(f.cut_off_at))}</div>
      </div>
      <div class="row gap-2 wrap">
        ${chip(`P${r.priorityRank}`, 'blue')}
        ${outlookChipHtml(r.outlook)}
        ${f.cut_off_provisional ? chip('Provisional cut-off', 'amber') : ''}
        ${r.counts.total ? chip(`${r.bagsToMove} still to move`, r.bagsToMove ? 'grey' : 'green') : chip('No bags yet', 'grey')}
      </div>
    </div>
    <div class="fs-sm ${r.level === 'red' ? 'level-red' : r.level === 'green' ? 'muted' : 'level-amber'}" data-reason>${esc(r.outlook.reason)}</div>
    ${windowBarHtml(r.window, now, { fmtTime })}
    <div class="fs-sm">${r.counts.withTraveler} with travelers · ${r.counts.inTransit} in the line · ${r.counts.atAirport} at the airport · ${r.counts.loaded} on the aircraft</div>
    <div><a class="btn btn-ghost" href="#/flights/${esc(f.id)}">Bags &amp; details</a></div>
  </article>`;
}

function confirmRow(r, now) {
  const f = r.flight;
  return `<article class="board-row" data-confirm="${esc(f.id)}">
    <div class="board-top">
      <div>
        <strong class="fs-lg">${esc(flightLabel(f))}</strong> <span class="fs-sm muted">${esc(f.route || '')}</span>
        <div class="fs-sm muted">cut-off ${esc(fmtDateTime(f.cut_off_at))} · ${esc(untilText(f.cut_off_at))}</div>
      </div>
      <div class="row gap-2 wrap">${chip('Provisional cut-off', 'amber')} ${chip(`${r.bagsToMove} bag(s)`, 'grey')}</div>
    </div>
    <div class="fs-sm muted">The import guessed this cut-off. The times below are a guess until you enter the airline’s real one.</div>
    ${windowBarHtml(r.window, now, { fmtTime })}
    <div><button type="button" class="btn btn-secondary" data-edit="${esc(f.id)}">Edit cut-off</button></div>
  </article>`;
}

const section = (key, title, rows, cls = '') => `<section class="stack gap-3" data-section="${key}">
    <h2 class="section-title ${cls}" style="margin:0">${esc(title)} (${rows.length})</h2>${rows.join('')}</section>`;

function draw() {
  if (!el) return;
  const now = Date.now();
  const sec = read((s, u) => fl.forecastSections(s, u, { now }), null);
  if (!sec) return;
  const pick = (rows) => (only ? rows.filter((r) => r.level === only) : rows);
  const pastDue = pick(sec.pastDue);
  const next24 = pick(sec.next24);
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">24-hour forecast</h1>
        <p class="page-subtitle">Flights past their cut-off that are not finished, then cut-offs in the next ${WINDOW.forecastHours} h · earliest first, then most bags still to move</p></div>
      <span class="last-updated">Updated live · ${esc(fmtTime(new Date(now).toISOString()))}</span>
    </div>
    <div class="fg-tiles" role="group" aria-label="Flights by outlook">
      ${TILES.map(([level, label, cls]) => `<button type="button" class="fg-tile ${cls} ${sec.summary[level] ? 'has' : ''}" data-only="${level}" aria-pressed="${only === level}">
        <span class="n">${sec.summary[level]}</span><span class="l">${esc(label)}</span></button>`).join('')}
    </div>
    ${only ? `<p class="fs-sm muted">Showing ${esc(TILES.find((t) => t[0] === only)[1])} only · <button type="button" class="btn btn-ghost" id="show-all">Show all</button></p>` : ''}
    <div class="stack gap-4 mt">
      ${pastDue.length ? section('past', 'Past cut-off, not finished', pastDue.map((r) => row(r, now)), 'fc-title-late') : ''}
      ${next24.length || !pastDue.length ? section('next', 'Next 24 hours', next24.map((r) => row(r, now))) : ''}
      ${!next24.length && !pastDue.length ? emptyState({ message: only ? 'No flight with this outlook.' : 'No flight needs watching in the next 24 hours.' }) : ''}
      ${!only && sec.toConfirm.length ? section('confirm', 'Cut-off to confirm', sec.toConfirm.map((r) => confirmRow(r, now))) : ''}
      ${!only && sec.laterCount ? `<p class="quiet-line" data-later>${sec.laterCount} more flight(s) after the next ${WINDOW.forecastHours} hours. <a href="#/">See them on Flights</a></p>` : ''}
    </div>`;
  el.querySelectorAll('[data-only]').forEach((b) => b.addEventListener('click', () => { const k = b.getAttribute('data-only'); only = only === k ? null : k; draw(); }));
  el.querySelector('#show-all')?.addEventListener('click', () => { only = null; draw(); });
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEdit(/** @type {HTMLElement} */ (b).dataset.edit, draw)));
}
