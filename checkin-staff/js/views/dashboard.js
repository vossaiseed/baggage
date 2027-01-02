/**
 * Departure v7 home for Check-in Staff: the flights I have collections for in MY collection area, most urgent first
 * (the order and numbers Backend → Check-in shows). Tap a flight to see its customers. There is no counter: this list IS the loop.
 */
import { S, me } from '../v7.js';
import { listFlights } from '../../../shared/services/checkinService.js';
import { esc, icon, fmtTime, fmtCountdown } from '../ui.js';
import { navigate } from '../router.js';
import { nextCardHtml } from '../../../shared/ui/dashboard.js';
import { bandChip, provisionalChip, closesText, priorityBadge } from '../../../shared/ui/collectionBand.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; }

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function flightCard(r) {
  const f = r.flight;
  const pct = r.customers ? Math.round((r.done / r.customers) * 100) : 0;
  const cutOff = f.cut_off_at ? `Cut-off ${fmtTime(f.cut_off_at)} · ${new Date(f.cut_off_at).getTime() > Date.now() ? `in ${fmtCountdown(f.cut_off_at)}` : 'passed'}` : '';
  return `<div class="flt-card" role="button" tabindex="0" data-open="${esc(f.id)}" aria-label="${esc(flightLabel(f))}: ${plural(r.customers, 'customer')}, ${r.toCollect + r.absent} still to collect">
    <div class="asg-top">${priorityBadge(r.priority)}<strong class="fs-lg">${esc(flightLabel(f))}</strong><span class="asg-meta">${esc(f.route || '')}</span><span class="go">${icon('chevron-right', 18)}</span></div>
    ${cutOff ? `<div class="asg-meta">${esc(cutOff)}${r.band === 'done' ? '' : ` · ${esc(closesText(r.closesAt))}`}</div>` : ''}
    <div class="chips">
      ${r.customers ? `${bandChip(r.band)}${r.band === 'done' ? '' : provisionalChip(f)}
      <span class="chip chip-blue">${plural(r.customers, 'customer')}</span>` : ''}
      ${r.toCollect ? `<span class="chip chip-amber">${r.toCollect} to collect</span>` : ''}
      ${r.absent ? `<span class="chip chip-red">${r.absent} absent</span>` : ''}
      ${r.toHandOver ? `<span class="chip chip-amber">${r.toHandOver} to hand to Transport</span>` : ''}
      ${r.done ? `<span class="chip chip-green">${r.done} done</span>` : ''}
      ${r.customers ? `<span class="chip chip-grey">${plural(r.bags, 'bag')}</span>` : ''}
      ${r.others ? `<span class="chip chip-grey">${r.others} with other staff</span>` : ''}
    </div>
    <div class="flt-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Collected"><span style="width:${pct}%"></span></div>
  </div>`;
}

function draw() {
  if (!el) return;
  let flights; let user;
  try { user = me(); flights = listFlights(S(), user, { now: Date.now() }); } catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }
  const area = S().collectionAreas.find((a) => a.id === user.area_id);
  const left = flights.reduce((n, r) => n + r.toCollect, 0);
  const done = flights.reduce((n, r) => n + r.done, 0);
  el.innerHTML = `
    <div class="page-wrap">
    <div class="page-header"><div><h1 class="page-title">Assignments</h1>
      <p class="page-subtitle">${esc(user.all_areas ? 'All areas' : (area?.name || 'No area assigned'))} · ${plural(flights.length, 'flight')} · ${left} to collect · ${done} done</p></div></div>
    ${nextCardHtml(flights.filter((r) => r.toCollect + r.toHandOver > 0).slice(0, 1).map((r) => ({
    count: r.toCollect || r.toHandOver, headline: (n) => (r.toCollect ? `${flightLabel(r.flight)}: ${n} customer${n === 1 ? '' : 's'} still to collect` : `${flightLabel(r.flight)}: hand the bags of ${n} customer${n === 1 ? '' : 's'} to Transport`), detail: `Most urgent flight with collections left. ${closesText(r.closesAt)}.`, href: `#/f/${r.flight.id}`, label: 'Open the flight',
  })), { idle: flights.length ? 'Every collection on your list is done.' : 'Collections appear here as Backend verifies travelers.' })}
    ${flights.length ? `<p class="fs-sm muted" style="margin-block-end:var(--s3)">Most urgent flight first. Tap a flight to see its customers.</p>
      <div class="asg-list">${flights.map(flightCard).join('')}</div>`
      : `<div class="state-block"><p>No open collections in your area. Travelers appear here once Backend verifies them, flight by flight, most urgent first.</p></div>`}
    </div>`;
  el.querySelectorAll('[data-open]').forEach((c) => {
    const open = () => navigate(`#/f/${c.dataset.open}`);
    c.addEventListener('click', open);
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}
