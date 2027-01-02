/**
 * Flights — the Ops home. Every flight in one of four groups — Delayed · On time · Completed · Cancelled
 * (`flightService.flightGroup`, docs/ops-flight-groups-plan.md) — with a count for each at the top; each card
 * shows its 12-hour window, where its bags are and what is late; plus the three things only Ops can do: add a flight, cancel one (which calls off
 * the collections that have not happened and tells everyone), and rebook held bags.
 */
import { S, run, read, chip, flightColor, untilText } from '../data.js';
import * as fl from '../../../shared/services/flightService.js';
import { esc, icon, fmtDateTime, toDateTimeInput, fromDateTimeInput, openDrawer, closeDrawer, confirmDialog, emptyState } from '../ui.js';
import { flightManifest } from '../../../shared/services/flightManifestService.js';
import { flightSheet } from '../../../shared/services/teamSheetService.js';
import { printFlightSheets } from '../../../shared/ui/teamSheetPrint.js';
import { downloadManifest, manifestLine, printManifest } from '../../../shared/ui/flightManifestPrint.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { navigate } from '../router.js';
import { exceptionSummary } from '../../../shared/services/exceptionService.js';
import { lateSetAside } from '../../../shared/services/securityCheckService.js';
import { nextCardHtml } from '../../../shared/ui/dashboard.js';
import { FLIGHT_GROUP_LABELS } from '../../../shared/constants.js';
import { flightLabel, riyadhDate } from '../../../shared/flight.js';
import { uploadsTableHtml, wireUploadsTable } from '../../../shared/ui/airlineUploads.js';
import { pendingSchedules, acceptSchedule, refuseSchedule, submissionsFor } from '../../../shared/services/airlinePortalService.js';
import { flightsToAssign } from '../../../shared/services/checkinAssignService.js';
import { unreadMessages } from '../../../shared/services/airlineMessageService.js';
import { messageLinkText } from '../../../shared/ui/airlineMessages.js';
import { parseCsv } from '../../../shared/tags/csv.js';

let el = null;
let timer = null;
/** Only this group, from a tile tap; null = every group. */
let only = null;
/** New messages from the airlines, read once per draw. @type {ReturnType<typeof unreadMessages>} */
let unread = { count: 0, byFlight: {}, first: null };
/** Groups the person folded or opened by hand; the rest follow `foldedByDefault`. */
const folds = new Map();

export function render(params, app) {
  el = app;
  draw();
  timer = setInterval(draw, 60000);
  if (params?.id) setTimeout(() => openDetail(params.id), 0);
  return { destroy, refresh: draw, poll: draw };
}
export function destroy() { el = null; if (timer) clearInterval(timer); timer = null; }

const stageLabel = { before: 'Window not open', collection: 'Residence collection', warehouse: 'Warehouse', drive: 'Airport run', after: 'Past cut-off' };

function stageBar(c) {
  const parts = [
    { n: c.withTraveler, cls: 'seg-declared', label: 'with traveler' },
    { n: c.inTransit, cls: 'seg-moving', label: 'in the line' },
    { n: c.atAirport, cls: 'seg-airport', label: 'at the airport' },
    { n: c.loaded, cls: 'seg-done', label: 'on the aircraft' },
    { n: c.held + c.rebooked + c.returned + c.refused, cls: 'seg-side', label: 'held / rebooked / returned / refused' },
  ].filter((p) => p.n > 0);
  const total = parts.reduce((n, p) => n + p.n, 0) || 1;
  return `<div class="stage-bar" role="img" aria-label="${parts.map((p) => `${p.n} ${p.label}`).join(', ') || 'no bags'}">
    ${parts.map((p) => `<span class="${p.cls}" style="flex:${p.n / total}" title="${p.n} ${p.label}"></span>`).join('') || '<span class="seg-empty" style="flex:1"></span>'}
  </div>`;
}

/** The group's tone as a chip colour. */
const TONE_COLOR = { stop: 'red', warn: 'amber', working: 'green', done: 'blue', neutral: 'grey' };

/** One line under the bag counts: why the flight is in its group. */
function groupLine(r) {
  const g = r.group; const f = r.flight;
  if (g.group === 'on_time' && r.outlook?.level === 'risk') return `<div class="fs-sm level-amber" data-group-reason>${esc(r.outlook.reason)}</div>`;
  if (g.group === 'on_time' && r.stage && r.stage !== 'before') return ''; // the counts line already names the stage
  const text = g.group === 'on_time' && g.reason === 'Not started' && r.window ? `Not started · opens ${untilText(r.window.start)}`
    : g.label === 'Closed' && f.completed_at ? `Closed ${fmtDateTime(f.completed_at)}`
      : g.group === 'cancelled' ? [f.cancel_reason, r.counts.held ? `${r.counts.held} held bag(s) to rebook` : ''].filter(Boolean).join(' · ')
        : g.reason;
  if (!text) return '';
  const cls = g.tone === 'stop' ? 'level-red' : g.tone === 'warn' ? 'level-amber' : 'muted';
  return `<div class="fs-sm ${cls}" data-group-reason>${esc(text)}</div>`;
}

function row(r) {
  const f = r.flight;
  const news = unread.byFlight[f.id];
  const tint = r.group.group === 'delayed' ? (r.group.tone === 'stop' ? 'alert-red' : 'alert-amber') : '';
  return `<article class="flight-row ${tint}" data-flight="${esc(f.id)}">
    <div class="row wrap" style="justify-content:space-between;align-items:flex-start;gap:var(--s3)">
      <div>
        <h3 class="fs-lg" style="margin:0">${esc(flightLabel(f) || f.id)}
          <span class="fs-sm muted fw-medium">${esc(f.route || '')}</span></h3>
        <div class="fs-sm muted">${esc(r.airline?.name || f.airline_code || '')} · cut-off ${esc(fmtDateTime(f.cut_off_at))} (${esc(untilText(f.cut_off_at))})</div>
      </div>
      <div class="row gap-2 wrap">
        <span data-group-chip>${chip(r.group.label, TONE_COLOR[r.group.tone] || 'grey')}</span>
        ${r.group.group === 'on_time' && r.outlook?.level === 'risk' ? `<span data-risk>${chip('At risk', 'amber')}</span>` : ''}
        ${['Cancelled', 'Completed'].includes(f.status) ? '' : chip(f.status, flightColor(f.status))}
        ${f.cut_off_provisional ? chip('Provisional cut-off', 'amber') : ''}
        ${f.flight_date_provisional ? chip('Date to confirm', 'amber') : ''}
        ${r.priorityRank ? chip(`P${r.priorityRank}`, 'blue') : ''}
        ${news ? `<a class="chip chip-red" data-messages href="#/messages/${encodeURIComponent(f.id)}">${messageLinkText(news)}</a>` : ''}
      </div>
    </div>
    ${stageBar(r.counts)}
    <div class="fs-sm muted">
      ${r.counts.total} bag(s) · ${r.counts.withTraveler} with travelers · ${r.counts.inTransit} in the line · ${r.counts.atAirport} at the airport ·
      ${r.counts.loaded} on the aircraft${r.counts.held ? ` · ${r.counts.held} held` : ''}${r.counts.rebooked ? ` · ${r.counts.rebooked} awaiting re-tag` : ''}${r.counts.refused ? ` · ${r.counts.refused} refused` : ''}
      ${r.stage ? ` · stage: ${esc(stageLabel[r.stage])}` : ''}
    </div>
    ${groupLine(r)}
    ${actionBar(r)}
  </article>`;
}

/**
 * One visible action per flight card. Held bags outrank everything, so when there are any,
 * rebooking them *is* the card's action and `Bags & details` steps aside.
 *
 * `Edit cut-off` and `Cancel flight` move into the ⋯. Five flight cards used to mean five
 * `Cancel flight` buttons on screen, each one tap from a fan-out that notifies eight roles and
 * every affected traveler.
 */
function actionBar(r) {
  const f = r.flight;
  const open = !['Cancelled', 'Completed'].includes(f.status);
  const detail = `<button type="button" class="btn btn-secondary" data-detail="${esc(f.id)}">Bags &amp; details</button>`;
  const rebook = r.counts.held
    ? `<button type="button" class="btn btn-secondary" data-rebook="${esc(f.id)}">Rebook ${r.counts.held} held bag(s)</button>`
    : '';
  const canClose = f.status === 'Cancelled' || (r.counts.total > 0 && r.counts.toMove === 0);
  const ready = r.group.label === 'Ready to close';
  const closure = `<a class="btn ${ready ? 'btn-secondary' : ''}" href="#/closure/${esc(f.id)}">Closure</a>`;
  return `<div class="action-bar">
    ${rebook || (ready ? closure : detail)}
    <span class="action-alt">
      ${rebook || ready ? detail.replace('btn-secondary', 'btn') : ''}
      ${canClose && !ready ? closure : ''}
      ${overflowHtml({
        label: `More actions for ${flightLabel(f) || f.id}`,
        items: [
          open && { label: 'Edit cut-off', data: { edit: f.id }, iconName: 'clock' },
          open && { label: 'Assign check-in staff', data: { assign: f.id }, iconName: 'user-check' },
          { label: 'Flight summary', data: { summary: f.id }, iconName: 'truck' },
          f.airline_code && { label: 'Message the airline', data: { message: f.id }, iconName: 'message-square' },
          f.status !== 'Cancelled' && { label: 'Print information sheet', data: { sheet: f.id }, iconName: 'printer' },
          { label: 'Add another date', data: { repeat: f.id }, iconName: 'calendar-plus' },
          open && { label: 'Cancel flight', data: { cancel: f.id }, iconName: 'ban', danger: true },
        ],
      })}
    </span>
  </div>`;
}

/** Completed and Cancelled start folded unless Ops still has something to do in them; Delayed never folds by itself. */
const foldedByDefault = (g) => ['completed', 'cancelled'].includes(g.key) && !g.rows.some((r) => r.group.needsAction);
const isFolded = (g) => (only === g.key ? false : folds.has(g.key) ? folds.get(g.key) : foldedByDefault(g));

function tilesHtml(sum) {
  return `<div class="fg-tiles" role="group" aria-label="Flights by group">
    ${Object.entries(FLIGHT_GROUP_LABELS).map(([key, label]) => `<button type="button" class="fg-tile fg-${key} ${sum[key] ? 'has' : ''}" data-only="${key}" aria-pressed="${only === key}">
      <span class="n">${sum[key]}</span><span class="l">${esc(label)}</span></button>`).join('')}
  </div>`;
}

function groupHtml(g) {
  const shut = isFolded(g);
  const label = `${FLIGHT_GROUP_LABELS[g.key]} (${g.rows.length})`;
  return `<section class="fg-group" data-group="${g.key}">
    <h2 class="fg-title"><button type="button" class="group-toggle" data-fold="${g.key}" aria-expanded="${!shut}" aria-controls="fg-${g.key}">${icon(shut ? 'chevron-right' : 'chevron-down', 18)}${esc(label)}</button></h2>
    <div class="stack gap-3" id="fg-${g.key}" ${shut ? 'hidden' : ''}>${g.rows.map(row).join('') || `<p class="fs-sm muted">${esc(EMPTY[g.key])}</p>`}</div>
  </section>`;
}

const EMPTY = { delayed: 'No flight is late.', on_time: 'No flight is running on time right now.', completed: 'No flight is done yet.', cancelled: 'No flight is cancelled.' };

function draw() {
  if (!el) return;
  const rows = read((s, u) => fl.listFlights(s, u, { now: Date.now() }), []) || [];
  const groups = fl.groupFlights(rows);
  const sum = fl.flightGroupSummary(rows);
  const open = read((s, u) => exceptionSummary(s, u).open, 0) || 0;
  const aside = read((s, u) => lateSetAside(s, u, { now: Date.now() }), []) || [];
  const delayed = groups[0].rows;
  const ready = groups[2].rows.filter((r) => r.group.needsAction);
  const shown = only ? groups.filter((g) => g.key === only) : groups;
  unread = read((s, u) => unreadMessages(s, u), unread);
  const toAssign = read((s, u) => flightsToAssign(s, u), []) || [];
  const fromAirlines = read((s, u) => pendingSchedules(s, u), []) || [];
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Flights</h1><p class="page-subtitle">Every flight against its 12-hour window — the last 2 hours are the drive to the airport</p></div>
      <div class="page-actions"><a class="btn btn-secondary" id="departure-update" href="#/departures">Departure update</a><a class="btn btn-secondary" id="airline-messages" href="#/messages">${unread.count ? messageLinkText(unread.count) : 'Airline messages'}</a>${read((s, u) => submissionsFor(s, u), [])?.length ? '<button type="button" class="btn btn-secondary" id="airline-uploads-open">Airline uploads</button>' : ''}<button type="button" class="btn btn-secondary" id="new-flight">New flight</button><button type="button" class="btn btn-primary" id="schedule-import">Import flight schedule</button></div>
    </div>
    ${nextCardHtml([
    { count: aside.length, headline: (n) => (n === 1 ? `Bag ${aside[0].bag.airline_tag_no || aside[0].bag.id} may miss ${flightLabel(aside[0].flight)}` : `${n} bags set aside at screening may miss their flight`), detail: 'Set aside at screening, with 30 minutes or less until the last truck. Call the warehouse.', href: `#/flights/${aside[0]?.flight.id}`, label: 'Open flight' },
    { count: fromAirlines.length, headline: (n) => (n === 1 ? `${fromAirlines[0].airline_code} sent a flight schedule: accept or refuse it` : `${n} flight schedules from airlines wait for you`), detail: 'No flight changes until you accept it.', scroll: '#airline-schedules', label: 'Review schedules' },
    { count: unread.count, headline: (n) => (n === 1 ? `${unread.first.airline_code} wrote about ${unread.first.label}` : `${n} new messages from the airlines`), detail: 'You and the Backend Team share these conversations.', href: unread.first ? `#/messages/${encodeURIComponent(unread.first.flightId)}` : '#/messages', label: 'Read and answer' },
    { count: toAssign.length, headline: () => `${flightLabel(toAssign[0].flight)}: ${toAssign[0].residences} residence${toAssign[0].residences === 1 ? '' : 's'} not assigned`, detail: `Collection has opened and nobody has been chosen to go there.${toAssign.length > 1 ? ` ${toAssign.length - 1} more flight${toAssign.length === 2 ? '' : 's'} after this one.` : ''}`, href: `#/assign/${toAssign[0]?.flight.id}`, label: 'Assign staff' },
    { count: delayed.length, headline: (n) => (n === 1 ? `${flightLabel(delayed[0].flight)} is delayed: ${delayed[0].group.label.toLowerCase()}` : `${n} flights are delayed: ${flightLabel(delayed[0].flight)} ${delayed[0].group.label.toLowerCase()}`), detail: delayed[0]?.group.reason, scroll: '[data-group="delayed"]', label: 'Show delayed flights' },
    { count: open, headline: (n) => `${n} open exception${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} an owner`, detail: 'Only Operations can work an exception off.', href: '#/exceptions', label: 'Open Exceptions' },
    { count: ready.length, headline: (n) => (n === 1 ? `${flightLabel(ready[0].flight)} is ready to close` : `${n} flights are ready to close`), detail: 'Every bag is accounted for.', href: `#/closure/${ready[0]?.flight.id}`, label: 'Open Closure' },
  ], { idle: 'No open exceptions and no flight is delayed.' })}
    ${fromAirlines.length ? airlineSchedulesHtml(fromAirlines) : ''}
    ${tilesHtml(sum)}
    ${only ? `<p class="fs-sm muted">Showing ${esc(FLIGHT_GROUP_LABELS[only])} only · <button type="button" class="btn btn-ghost" id="show-all">Show all</button></p>` : ''}
    <div class="stack gap-4 mt">${rows.length ? shown.map(groupHtml).join('') : emptyState({ message: 'No flights yet. Upload the airline\'s flight schedule with Import flight schedule, or add one with New flight.' })}</div>`;

  el.querySelector('#new-flight').addEventListener('click', () => openCreate());
  el.querySelector('#schedule-import').addEventListener('click', openSchedule);
  el.querySelector('#airline-uploads-open')?.addEventListener('click', openAirlineUploads);
  el.querySelectorAll('[data-sched-review]').forEach((b) => b.addEventListener('click', () => openAirlineSchedule(fromAirlines.find((x) => x.id === b.dataset.schedReview))));
  el.querySelectorAll('[data-repeat]').forEach((b) => b.addEventListener('click', () => openCreate(S().flights.find((f) => f.id === b.dataset.repeat))));
  el.querySelectorAll('[data-only]').forEach((b) => b.addEventListener('click', () => { const k = b.getAttribute('data-only'); only = only === k ? null : k; draw(); }));
  el.querySelector('#show-all')?.addEventListener('click', () => { only = null; draw(); });
  el.querySelectorAll('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const k = b.getAttribute('data-fold');
    folds.set(k, !isFolded(groups.find((g) => g.key === k)));
    if (only === k) only = null;
    draw();
    /** @type {HTMLElement|null} */ (el?.querySelector(`[data-fold="${k}"]`))?.focus();
  }));
  el.querySelectorAll('[data-next-scroll]').forEach((b) => b.addEventListener('click', () => el.querySelector(b.dataset.nextScroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  el.querySelectorAll('[data-summary]').forEach((b) => b.addEventListener('click', () => navigate(`#/reports/flights/${encodeURIComponent(b.dataset.summary)}`)));
  el.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', () => openDetail(b.dataset.detail)));
  el.querySelectorAll('[data-assign]').forEach((b) => b.addEventListener('click', () => navigate(`#/assign/${encodeURIComponent(b.dataset.assign)}`)));
  el.querySelectorAll('[data-message]').forEach((b) => b.addEventListener('click', () => navigate(`#/messages/${encodeURIComponent(b.dataset.message)}`)));
  el.querySelectorAll('[data-sheet]').forEach((b) => b.addEventListener('click', () => { const sheet = read((s, u) => flightSheet(s, u, b.dataset.sheet), null); if (sheet) printFlightSheets([sheet]); }));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEdit(b.dataset.edit)));
  el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => openCancel(b.dataset.cancel)));
  el.querySelectorAll('[data-rebook]').forEach((b) => b.addEventListener('click', () => openRebook(b.dataset.rebook)));
  mountOverflows(el);
  window.lucide?.createIcons?.();
}

/* ───────────────────────── the airline's flight schedule ───────────────────────── */


/** Ops takes the schedule from the airline and uploads it: new flights are made, known ones updated, waiting pilgrims linked. */
function openSchedule() {
  const blank = `data:text/csv;charset=utf-8,${encodeURIComponent(`${fl.SCHEDULE_COLUMNS.join(',')}\r\n`)}`;
  const d = openDrawer({ title: 'Import flight schedule', bodyHtml: `
    <p class="fs-sm muted">CSV columns: <span class="mono">${fl.SCHEDULE_COLUMNS.join(', ')}</span>. One row per departure. Times are Riyadh time, HH:MM (24 h); a cut-off later than the departure is the day before. airport (JED or MED) and destination (three letters, like CGK) are optional. A flight already here is updated; one wrong line refuses the whole file.</p>
    <p class="fs-sm"><a href="${blank}" download="flight-schedule.csv">Download a blank file</a>, fill it in (Excel can save it as CSV) and choose it below.</p>
    <div class="field"><label for="sched-file">File</label><input id="sched-file" type="file" accept=".csv,text/csv" /></div>
    <div class="field"><label for="sched-csv">…or paste CSV</label><textarea id="sched-csv" class="mono-area"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="sched-go">Import</button>' });
  d.el.querySelector('#sched-file').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) d.el.querySelector('#sched-csv').value = await f.text(); });
  d.el.querySelector('#sched-go').addEventListener('click', () => {
    const csv = d.el.querySelector('#sched-csv').value;
    run((s, c) => fl.importFlightSchedule(s, csv, c),
      (r) => `Flight schedule: ${r.created.length} new, ${r.updated.length} updated${r.unchanged.length ? `, ${r.unchanged.length} unchanged` : ''}${r.skipped.length ? `, ${r.skipped.length} closed or cancelled left alone` : ''}.${r.linked ? ` ${r.linked} waiting pilgrim(s) linked to their flight.` : ''}`,
      () => { closeDrawer(); draw(); });
  });
}

/* ───────────────────────── schedules the airlines sent through their portal ───────────────────────── */

/** The card listing schedules waiting for Ops. Nothing changes until Accept. */
function airlineSchedulesHtml(list) {
  return `<section class="card mt" id="airline-schedules"><div class="card-header"><h2 class="card-title">Schedules from airlines</h2><span class="muted fs-sm">${list.length} waiting</span></div>
    <p class="fs-sm muted">Sent by the airlines through their portal and checked already. No flight changes until you accept one.</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Airline</th><th>Sent</th><th class="num">Lines</th><th>Would make</th><th></th></tr></thead><tbody>
    ${list.map((x) => `<tr data-airline-schedule="${esc(x.id)}"><td><strong>${esc(x.airline_code)}</strong><div class="fs-xs muted">${esc(x.file_name)}</div></td><td>${esc(fmtDateTime(x.submitted_at))}<div class="fs-xs muted">${esc(x.submitted_by_name || x.submitted_by)}</div></td><td class="num">${x.rows}</td>
      <td class="fs-sm">${esc(`${(x.result?.created || []).length} new, ${(x.result?.updated || []).length} changed`)}</td>
      <td><button type="button" class="btn btn-primary btn-sm" data-sched-review="${esc(x.id)}">Review</button></td></tr>`).join('')}
    </tbody></table></div></section>`;
}

/** Everything the airlines sent through their portal, newest first (read only). */
function openAirlineUploads() {
  const list = (read((s, u) => submissionsFor(s, u), []) || []).slice(0, 50);
  const d = openDrawer({ title: 'Airline uploads', bodyHtml: `<p class="fs-sm muted">What the airlines sent through their portal, newest first.</p>${uploadsTableHtml(list, { id: 'airline-uploads', airline: true, compact: true })}` });
  wireUploadsTable(d.el, list, 'These lines were not imported. The airline sees the same list in its portal.');
}

/** One schedule's lines, then Accept (imports it, all or nothing) or Refuse (a reason the airline sees). */
function openAirlineSchedule(sub) {
  if (!sub) return;
  const { header, rows } = parseCsv(sub.csv || '');
  const d = openDrawer({ title: `Flight schedule from ${sub.airline_code}`, bodyHtml: `
    <p class="fs-sm muted">Sent ${esc(fmtDateTime(sub.submitted_at))} by ${esc(sub.submitted_by_name || sub.submitted_by)}. Would make ${(sub.result?.created || []).length} new flight(s)${sub.result?.created?.length ? ` (${esc(sub.result.created.join(', '))})` : ''} and change ${(sub.result?.updated || []).length}${sub.result?.updated?.length ? ` (${esc(sub.result.updated.join(', '))})` : ''}.</p>
    <div class="table-wrap"><table class="data-table" id="sched-lines"><thead><tr>${header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
      ${rows.map((r) => `<tr>${header.map((h) => `<td>${esc(r.cells[h])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="field mt"><label for="sched-reason">Reason, if you refuse it (the airline sees it)</label><textarea id="sched-reason" rows="2"></textarea></div>`,
  footerHtml: '<button type="button" class="btn btn-secondary" id="sched-refuse">Refuse</button><button type="button" class="btn btn-primary" id="sched-accept">Accept and import</button>' });
  d.el.querySelector('#sched-accept').addEventListener('click', () => {
    run((s, c) => acceptSchedule(s, sub.id, c), (r) => `Schedule from ${r.airline_code} accepted: ${r.result.created.length} new, ${r.result.updated.length} updated.`, () => { closeDrawer(); draw(); });
  });
  d.el.querySelector('#sched-refuse').addEventListener('click', () => {
    const reason = d.el.querySelector('#sched-reason').value;
    run((s, c) => refuseSchedule(s, sub.id, reason, c), `Schedule from ${sub.airline_code} refused. The airline sees why.`, () => { closeDrawer(); draw(); });
  });
}

/* ───────────────────────── new flight ───────────────────────── */

const DAY = 24 * 3600e3;

/** The day of what the cut-off box shows, as a flight date. */
const dayOf = (cut) => (cut ? riyadhDate(fromDateTimeInput(cut)) : '');

/**
 * A new flight. With `like`, the same flight on another date ("Add another date"): number, airline, route and times are
 * filled in, one week later (or the first such week still ahead); each date is a flight of its own.
 */
function openCreate(like = null) {
  const airlines = S().airlines;
  let weeks = 1;
  while (like?.cut_off_at && new Date(like.cut_off_at).getTime() + weeks * 7 * DAY <= Date.now()) weeks++;
  const later = (at) => new Date(new Date(at).getTime() + weeks * 7 * DAY);
  const cutAt = like?.cut_off_at ? toDateTimeInput(later(like.cut_off_at)) : '';
  const dateAt = like?.flight_date ? later(like.flight_date).toISOString().slice(0, 10) : '';
  const d = openDrawer({
    title: like ? `${like.code} on another date` : 'New flight',
    bodyHtml: `
      ${like ? '<p class="fs-sm muted">A separate flight with its own pilgrims, bags and cut-off. Nothing is copied from the other date.</p>' : ''}
      <div class="field"><label for="f-code">Flight code <span class="req">*</span></label>
        <input id="f-code" placeholder="SV 1821" autocomplete="off" value="${esc(like?.code || '')}" /><div class="fs-xs muted">Two letters or digits, then the number.</div></div>
      <div class="field"><label for="f-airline">Airline <span class="req">*</span></label>
        <select id="f-airline">${airlines.map((a) => `<option value="${esc(a.code)}" ${like?.airline_code === a.code ? 'selected' : ''}>${esc(a.code)} — ${esc(a.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="f-route">Route</label><input id="f-route" placeholder="JED → CGK" value="${esc(like?.route || '')}" /><div class="fs-xs muted">The last three letters are the destination printed on the transport voucher.</div></div>
      <div class="field"><label for="f-cut">Baggage cut-off (Riyadh time) <span class="req">*</span></label>
        <input id="f-cut" type="datetime-local" value="${esc(cutAt)}" />
        <div class="fs-xs muted">The 12-hour window ends here: 8 h collection, 2 h warehouse, 2 h drive.</div></div>
      <div class="field"><label for="f-date">Flight date <span class="req">*</span></label>
        <input id="f-date" type="date" value="${esc(dateAt)}" />
        <div class="fs-xs muted">The day the flight leaves: the day of the cut-off, or the next day for a flight after midnight.</div></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="f-go">Create flight</button>',
  });
  // The date follows the cut-off until someone types one.
  const dateBox = /** @type {HTMLInputElement} */ (d.el.querySelector('#f-date'));
  let typed = !!dateAt;
  dateBox.addEventListener('input', () => { typed = true; });
  d.el.querySelector('#f-cut').addEventListener('input', (e) => { if (!typed) dateBox.value = dayOf(/** @type {HTMLInputElement} */ (e.target).value); });
  d.el.querySelector('#f-go').addEventListener('click', () => {
    const cut = /** @type {HTMLInputElement} */ (d.el.querySelector('#f-cut')).value;
    run((s, c) => fl.createFlight(s, {
      code: /** @type {HTMLInputElement} */ (d.el.querySelector('#f-code')).value,
      airline_code: /** @type {HTMLSelectElement} */ (d.el.querySelector('#f-airline')).value,
      route: /** @type {HTMLInputElement} */ (d.el.querySelector('#f-route')).value,
      flight_date: dateBox.value,
      cut_off_at: fromDateTimeInput(cut),
    }, c), (res) => `${flightLabel(res.flight)} created.`, () => { closeDrawer(); draw(); });
  });
}

/* ───────────────────────── edit cut-off ───────────────────────── */

/** Also used by Ops → Forecast (a provisional cut-off to confirm); `after` redraws the page that opened it. */
export function openEdit(id, after = draw) {
  const f = S().flights.find((x) => x.id === id);
  const local = toDateTimeInput(f.cut_off_at);
  const d = openDrawer({
    title: `Edit ${flightLabel(f)}`,
    bodyHtml: `
      <div class="field"><label for="e-route">Route</label><input id="e-route" placeholder="JED → CGK" value="${esc(f.route || '')}" /><div class="fs-xs muted">The last three letters are the destination printed on the transport voucher.</div></div>
      <div class="field"><label for="e-cut">Baggage cut-off (Riyadh time)</label><input id="e-cut" type="datetime-local" value="${esc(local)}" />
        <div class="fs-xs muted">Moving this moves the whole 12 h window.</div></div>
      <div class="field"><label for="e-date">Flight date</label><input id="e-date" type="date" value="${esc(f.flight_date || '')}" />
        <div class="fs-xs muted">The day the flight leaves${f.flight_date_provisional ? '. The import guessed it: check it against the airline.' : '. A delay changes the cut-off, not this date.'}</div></div>
      ${f.cut_off_provisional ? `<div class="field"><p class="fs-sm">${chip('Provisional cut-off', 'amber')} The import guessed this time. Enter the airline’s real one.</p>
        <label class="checkbox-row"><input type="checkbox" id="e-real" /> <span>The time shown is already the real cut-off</span></label></div>` : ''}`,
    footerHtml: '<button type="button" class="btn btn-primary" id="e-go">Save</button>',
  });
  d.el.querySelector('#e-go').addEventListener('click', () => {
    const cut = /** @type {HTMLInputElement} */ (d.el.querySelector('#e-cut')).value;
    const date = /** @type {HTMLInputElement} */ (d.el.querySelector('#e-date')).value;
    const confirmed = /** @type {HTMLInputElement|null} */ (d.el.querySelector('#e-real'))?.checked;
    run((s, c) => fl.updateFlight(s, id, {
      route: /** @type {HTMLInputElement} */ (d.el.querySelector('#e-route')).value,
      ...(date !== (f.flight_date || '') ? { flight_date: date } : {}),
      // Compare what the box shows, not the stored time: the box has no seconds, so an untouched one would look changed.
      ...(cut && cut !== local ? { cut_off_at: fromDateTimeInput(cut) } : confirmed ? { cut_off_at: f.cut_off_at } : {}),
    }, c), (res) => (res.collectionsPastWindow
      ? `Saved. ${res.collectionsPastWindow} collection(s) are still to do, but the new collection window has already closed.`
      : 'Saved.'), () => { closeDrawer(); after(); });
  });
}

/* ───────────────────────── cancel ───────────────────────── */

function openCancel(id) {
  const f = S().flights.find((x) => x.id === id);
  const d = openDrawer({
    title: `Cancel ${flightLabel(f)}`,
    bodyHtml: `
      <p class="text-2">Cancelling calls off every collection that has not happened yet, and notifies every role and every affected traveler.
      Bags already in the line are <strong>not</strong> moved here — they appear in the Warehouse Manager's holding queue to be racked.</p>
      <div class="field"><label for="c-why">Reason <span class="req">*</span></label>
        <textarea id="c-why" rows="3" placeholder="Airline cancelled the departure (operational)."></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-danger" id="c-go">Cancel flight</button>',
  });
  d.el.querySelector('#c-go').addEventListener('click', async () => {
    const reason = /** @type {HTMLTextAreaElement} */ (d.el.querySelector('#c-why')).value;
    if (!(await confirmDialog({ title: `Cancel ${flightLabel(f)}?`, body: 'This cannot be undone from here.', confirmLabel: 'Cancel flight', danger: true, requireText: f.code }))) return;
    run((s, c) => fl.cancelFlight(s, id, { reason }, c),
      (res) => `${flightLabel(f)} cancelled — ${res.assignmentsCancelled.length} collection(s) called off, ${res.bagsToHold.length} bag(s) to move to holding, ${res.travelersNotified} traveler(s) notified.`,
      () => { closeDrawer(); draw(); });
  });
}

/* ───────────────────────── rebook ───────────────────────── */

function openRebook(id) {
  const s = S();
  const held = s.bags.filter((b) => b.flight_id === id && b.status === 'Held – Cancelled Flight');
  const targets = s.flights.filter((f) => f.id !== id && !['Cancelled', 'Completed'].includes(f.status) && f.cut_off_at)
    .sort((a, b) => String(a.cut_off_at).localeCompare(String(b.cut_off_at)));
  const from = s.flights.find((f) => f.id === id);
  const same = targets.filter((f) => f.airline_code === from?.airline_code);
  const other = targets.filter((f) => f.airline_code !== from?.airline_code);
  const opt = (f) => `<option value="${esc(f.id)}" data-airline="${esc(f.airline_code || '')}">${esc(flightLabel(f))} — ${esc(f.route || '')} (cut-off ${esc(fmtDateTime(f.cut_off_at))})</option>`;
  const nameOf = (b) => s.travelers.find((t) => t.id === b.traveler_id)?.name || b.traveler_id;
  const d = openDrawer({
    title: 'Rebook held bags',
    large: true,
    bodyHtml: `
      <div class="field"><label for="r-flight">New flight <span class="req">*</span></label>
        <select id="r-flight">
          ${same.length ? `<optgroup label="Same airline (${esc(from?.airline_code || '')})">${same.map(opt).join('')}</optgroup>` : ''}
          ${other.length ? `<optgroup label="Different airline — new tags come from that airline">${other.map(opt).join('')}</optgroup>` : ''}
        </select>
        <p class="fs-sm" id="r-warn" role="status" ${same.length ? 'hidden' : ''} style="color:var(--warning)">${same.length ? '' : `No other ${esc(from?.airline_code || '')} flight is open. `}Bags rebooked onto another airline are re-tagged with <em>that</em> airline's tags and follow its baggage policy.</p></div>
      <p class="fs-sm muted">Each bag goes to <strong>Rebooked</strong> and needs a NEW tag from Backend before the warehouse can release it back to loading.</p>
      <div class="table-wrap"><table><thead><tr>
        <th><input type="checkbox" id="r-all" aria-label="Select every bag" checked /></th><th>Bag</th><th>Traveler</th><th>Rack</th></tr></thead>
        <tbody>${held.map((b) => `<tr>
          <td><input type="checkbox" data-bag="${esc(b.id)}" checked /></td>
          <td class="mono">${esc(b.airline_tag_no || b.id)}</td><td>${esc(nameOf(b))}</td><td>${esc(b.holding_rack || '—')}</td></tr>`).join('')}</tbody></table></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="r-go">Rebook selected</button>',
  });
  const pick = /** @type {HTMLSelectElement} */ (d.el.querySelector('#r-flight'));
  pick.addEventListener('change', () => {
    const diff = pick.selectedOptions[0]?.dataset.airline !== (from?.airline_code || '');
    d.el.querySelector('#r-warn').hidden = !diff;
  });
  const all = /** @type {HTMLInputElement} */ (d.el.querySelector('#r-all'));
  all.addEventListener('change', () => d.el.querySelectorAll('[data-bag]').forEach((cb) => { /** @type {HTMLInputElement} */ (cb).checked = all.checked; }));
  d.el.querySelector('#r-go').addEventListener('click', () => {
    const bagIds = [...d.el.querySelectorAll('[data-bag]')].filter((cb) => /** @type {HTMLInputElement} */ (cb).checked).map((cb) => cb.getAttribute('data-bag'));
    run((st, c) => fl.rebookBags(st, { bagIds, newFlightId: /** @type {HTMLSelectElement} */ (d.el.querySelector('#r-flight')).value }, c),
      (res) => `${res.rebooked.length} bag(s) rebooked${res.skipped.length ? `, ${res.skipped.length} skipped` : ''}. Backend has been asked for new tags.`,
      () => { closeDrawer(); draw(); });
  });
}

/* ───────────────────────── detail ───────────────────────── */

function openDetail(id) {
  const d = read((s, u) => fl.flightDetail(s, id, u, { now: Date.now() }), null);
  if (!d) return;
  const f = d.flight;
  const list = f.status === 'Cancelled' ? null : read((s, u) => flightManifest(s, u, id), null);
  const drawer = openDrawer({
    title: `${flightLabel(f)} — ${d.counts.total} bag(s)`,
    large: true,
    bodyHtml: `
      <div class="stack gap-2">
        <div class="fs-sm muted">${esc(d.airline?.name || '')} · ${esc(f.route || '')} · cut-off ${esc(fmtDateTime(f.cut_off_at))}</div>
        ${d.window ? `<div class="fs-sm">Collection ${esc(fmtDateTime(d.window.collection.start))} → ${esc(fmtDateTime(d.window.collection.end))} · warehouse until ${esc(fmtDateTime(d.window.warehouse.end))} · at the airport by ${esc(fmtDateTime(d.window.redAt))}</div>` : ''}
        ${d.rebookedTo ? `<div class="fs-sm">${chip(`Rebooked to ${flightLabel(d.rebookedTo)}`, 'amber')}</div>` : ''}
        ${d.alerts.map((a) => `<div class="fs-sm level-${a.level}">${esc(a.message)}</div>`).join('')}
        ${d.exceptions.length ? `<div class="fs-sm">${chip(`${d.exceptions.length} open exception(s)`, 'red')} <a href="#/exceptions">Work them</a></div>` : ''}
        ${list?.rows.length ? `<div class="fs-sm" id="manifest-line">${chip(list.draft ? 'Draft manifest' : 'Final manifest', list.draft ? 'amber' : 'green')} ${esc(manifestLine(list))}${list.draft ? `<div class="fs-xs muted">Draft: ${esc(list.waiting.join(' · '))}</div>` : ''}</div>` : ''}
      </div>
      <div class="table-wrap mt"><table><thead><tr><th>Airline tag</th><th>Traveler</th><th>Area</th><th>Status</th></tr></thead>
        <tbody>${d.bags.map((b) => `<tr>
          <td class="mono">${esc(b.bag.airline_tag_no || b.bag.id)}</td>
          <td>${esc(b.traveler?.name || '—')}</td>
          <td>${esc(b.area?.name || '—')}</td>
          <td>${esc(b.bag.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No bags declared yet.</td></tr>'}</tbody></table></div>`,
    footerHtml: `<a class="btn btn-secondary" href="#/closure/${esc(f.id)}">Closure checklist</a>${list?.rows.length ? '<button type="button" class="btn btn-secondary" id="manifest-csv">Manifest CSV</button><button type="button" class="btn btn-primary" id="manifest-print-go">Print flight manifest</button>' : ''}`,
    onClose: () => { if ((location.hash || '').startsWith('#/flights/')) navigate('#/'); return true; },
  });
  // Read again on the tap: someone may have been checked in since the panel opened.
  const withManifest = (use) => () => { const m = read((s, u) => flightManifest(s, u, id), null); if (m) use(m); };
  drawer.el.querySelector('#manifest-print-go')?.addEventListener('click', withManifest((m) => printManifest(m)));
  drawer.el.querySelector('#manifest-csv')?.addEventListener('click', withManifest(downloadManifest));
}
