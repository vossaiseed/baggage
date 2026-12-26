/**
 * Monitor — the warehouse at a glance. Tiles for each queue, then one row per flight with bags here:
 * how many at each stage, how long the oldest has been in the warehouse (amber 90 min, red 120 min)
 * and the flight's own window alerts.
 */
import { S, user, chip, esc, levelColor } from '../data.js';
import { monitorRows, warehouseSummary } from '../../../shared/services/warehouseService.js';
import { fmtCountdown } from '../ui.js';
import { navigate } from '../router.js';
import { nextCardHtml, tilesHtml } from '../../../shared/ui/dashboard.js';
import { recordItemButtonHtml, wireRecordItem } from './recordItem.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; }

const tile = (i) => `<button type="button" class="kpi-tile ${i.n ? 'warn' : 'ok'}" data-go="${i.href}" style="text-align:start;cursor:pointer">
  <span class="fs-2xl fw-bold">${i.n}</span><span class="fs-sm muted">${esc(i.label)}</span></button>`;

function dwell(row) {
  if (row.dwellMinutes == null) return chip('—', 'grey');
  const h = Math.floor(row.dwellMinutes / 60);
  const m = row.dwellMinutes % 60;
  return chip(`${h ? `${h}h ` : ''}${m}m in warehouse`, levelColor(row.timerLevel));
}

function draw() {
  if (!el) return;
  const me = user();
  let rows; let sum;
  try { rows = monitorRows(S(), me, { now: Date.now() }); sum = warehouseSummary(S(), me, { now: Date.now() }); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  // Live flights first: a cancelled flight's bags are parked, not late, so they must never be
  // the first thing the Monitor shows. They keep their own section under a divider.
  const isCancelled = (r) => r.flight?.status === 'Cancelled';
  const live = rows.filter((r) => !isCancelled(r));
  const cancelled = rows.filter(isCancelled);
  const rowHtml = (r) => `<tr${isCancelled(r) ? ' class="row-muted"' : ''}>
        <td><strong>${esc(flightLabel(r.flight) || '—')}</strong> ${r.priority <= 3 && !isCancelled(r) ? chip(`P${r.priority}`, 'blue') : ''}
          ${isCancelled(r) ? chip('Cancelled', 'red') : ''}</td>
        <td class="mono fs-sm">${r.flight?.cut_off_at ? esc(fmtCountdown(r.flight.cut_off_at)) : '—'}</td>
        <td class="num">${r.received}</td><td class="num">${r.screened}</td><td class="num">${r.loaded}</td><td class="num">${r.held}</td>
        <td>${isCancelled(r) ? '<span class="muted">—</span>' : dwell(r)}</td>
        <td class="fs-xs">${r.alerts.length ? r.alerts.map((a) => `<div class="level-${a.level}">${esc(a.message)}</div>`).join('') : '<span class="muted">—</span>'}</td>
      </tr>`;

  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Monitor</h1>
        <p class="page-subtitle">The 2-hour warehouse stage${sum.worstTimer ? ` · <strong class="level-${sum.worstTimer}">${sum.worstTimer === 'red' ? 'Bags are overdue' : 'A flight is running late'}</strong>` : ' · on time'}</p></div>
      ${sum.toScreen || sum.setAside || sum.toLoad ? recordItemButtonHtml() : ''}
    </div>
    ${nextCardHtml([
    { count: sum.atGate, headline: (n) => `${n} truck${n === 1 ? ' is' : 's are'} at the gate`, detail: 'Scan the truck once; every bag on it is received together.', href: '#/receiving', label: 'Receive the truck' },
    { count: sum.toScreen, headline: (n) => `${n} bag${n === 1 ? '' : 's'} to screen`, href: '#/screening', label: 'Start screening' },
    { count: sum.setAside, headline: (n) => `${n} bag${n === 1 ? ' is' : 's are'} set aside with a problem`, detail: 'Remove the items and clear the bag, so it can go on the airport truck.', href: '#/screening', label: 'Open Screening' },
    { count: sum.toLoad, headline: (n) => `${n} screened bag${n === 1 ? '' : 's'} waiting for the airport truck`, href: '#/loading', label: 'Open Loading' },
  ], { idle: sum.inbound ? `${sum.inbound} truck(s) are on the way — nothing to do until one reaches the gate.` : 'No trucks are inbound and no bags are waiting.' })}
    ${tilesHtml([
    { n: sum.atGate, label: 'Trucks at the gate', href: '#/receiving' },
    { n: sum.toScreen, label: 'To screen', href: '#/screening' },
    { n: sum.setAside, label: 'Set aside', href: '#/screening' },
    { n: sum.toLoad, label: 'Screened, waiting for the airport', href: '#/loading' },
    { n: sum.held, label: 'In holding', href: '#/holding' },
  ], tile)}
    <div class="row gap-3 wrap mb fs-sm muted">
      <span>${sum.inbound} truck(s) inbound</span><span>·</span>
      <span>${sum.onAirportTruck} bag(s) on the airport truck</span><span>·</span>
      <a href="#/exceptions">${sum.openExceptions} open exception(s)</a>
    </div>
    ${rows.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Flight</th><th>Cut-off</th><th class="num">Received</th><th class="num">Screened</th><th class="num">On truck</th><th class="num">Held</th><th>Warehouse timer</th><th>Alerts</th></tr></thead>
      <tbody>${live.map(rowHtml).join('')}
        ${cancelled.length ? `<tr class="divider-row"><td colspan="8">
          Cancelled flights — these bags are not moving. Rack them under <a href="#/holding">Holding</a>.
        </td></tr>${cancelled.map(rowHtml).join('')}` : ''}
      </tbody></table></div>`
      : '<div class="state-block"><p>No bags in the warehouse. Collection trucks appear under <a href="#/upcoming">Upcoming</a> as Transport dispatches them.</p></div>'}`;
  el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => navigate(/** @type {HTMLElement} */ (b).dataset.go)));
  wireRecordItem(el);
  window.lucide?.createIcons?.();
}
