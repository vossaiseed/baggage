/**
 * Assign check-in staff: who goes to which residence (docs/ops-assign-checkin-plan.md §3). One flight at a time, one row
 * per building. Opened from a flight's ⋯ menu and from Areas.
 */
import { S, run, read, chip } from '../data.js';
import * as as from '../../../shared/services/checkinAssignService.js';
import { aboutMinutes } from '../../../shared/services/forecastService.js';
import { flightLabel } from '../../../shared/flight.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { esc, fmtDateTime, fmtTime, openDrawer, closeDrawer, emptyState } from '../ui.js';
import { navigate } from '../router.js';

let el = null;
let flightId = null;
let areaId = '';
/** Ticked residences, by key: kept while the page redraws itself. @type {Set<string>} */
let ticked = new Set();
let drawn = '';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function render(params, app) {
  const id = params?.id || null;
  if (id !== flightId) { ticked = new Set(); areaId = ''; }
  el = app; flightId = id; drawn = '';
  draw();
  return { destroy, refresh: draw, poll: draw };
}
export function destroy() { el = null; }

const PROGRESS = [['toVisit', 'to visit'], ['absent', 'absent'], ['onTheWay', 'on the way'], ['atDoor', 'at the door'], ['toHandOver', 'to hand over'], ['done', 'done']];
const progressText = (p) => PROGRESS.filter(([k]) => p[k]).map(([k, w]) => `${p[k]} ${w}`).join(', ');

const stuck = (r) => (r.stuck.length ? `<div class="fs-xs level-amber">${esc(r.stuck.join(', '))} cannot finish here any more. Anyone in the area can.</div>` : '');
function staffCell(r) {
  const names = r.people.map((u) => esc(u.name)).join(', ');
  if (r.state === 'none') return `${chip(names ? `${r.unassigned} of ${r.travelers} not assigned` : 'Not assigned', 'amber')}${names ? `<div class="fs-sm">${names}</div>` : ''}${stuck(r)}`;
  return `${names || '<span class="muted">—</span>'}${r.crossed ? `<div class="fs-xs level-amber">Started by ${esc(r.crossed.startedBy)}, assigned to ${esc(r.crossed.assignedTo)}</div>` : ''}${stuck(r)}`;
}

function rowHtml(r) {
  const name = r.residence?.building || r.visits[0].traveler?.name || 'No building name';
  const can = r.assignable.length > 0;
  const assigned = r.visits.some((v) => v.chosen && r.assignable.includes(v.assignment.id));
  return `<tr data-place="${esc(r.key)}">
    <td>${can ? `<input type="checkbox" data-tick="${esc(r.key)}" aria-label="Tick ${esc(name)}" ${ticked.has(r.key) ? 'checked' : ''} />` : ''}</td>
    <td><strong>${esc(name)}</strong><div class="fs-xs muted">${esc([r.residence?.district, r.areaName].filter((x, i, all) => x && all.indexOf(x) === i).join(' · '))}</div><div class="fs-xs">${plural(r.travelers, 'traveler')} · ${plural(r.bags, 'bag')}</div></td>
    <td>${staffCell(r)}</td><td class="fs-sm">${esc(progressText(r.progress))}</td>
    <td>${can || r.onTheWay.length ? overflowHtml({ label: `More actions for ${name}`, items: [
    { label: assigned || !can ? 'Change person' : 'Assign', data: { one: r.key }, iconName: 'user-check' },
    assigned && { label: 'Remove assignment', data: { remove: r.key }, iconName: 'user-x' },
  ] }) : ''}</td></tr>`;
}

function draw() {
  if (!el) return;
  const flights = read((s, u) => as.assignFlights(s, u), []) || [];
  const head = '<div class="page-header"><div><h1 class="page-title">Assign check-in staff</h1><p class="page-subtitle">Choose who goes to each residence. Riyadh time</p></div><div class="page-actions"><a class="btn btn-ghost" href="#/">Back to flights</a></div></div>';
  const current = flightId ? flights.find((f) => f.flight.id === flightId) : flights.find((f) => f.unassigned) || flights[0];
  if (!current) {
    drawn = '';
    el.innerHTML = head + emptyState({ message: flightId && flights.length ? 'This flight has no residences to visit.' : 'No residences to visit yet. They appear when Backend verifies travelers.' })
      + (flights.length ? '<p class="text-center"><a class="btn btn-secondary" href="#/assign">Show another flight</a></p>' : '');
    return;
  }
  const b = read((s, u) => as.residenceBoard(s, u, current.flight.id, { areaId: areaId || null }));
  if (!b) return;
  const keys = new Set(b.rows.filter((r) => r.assignable.length).map((r) => r.key));
  ticked = new Set([...ticked].filter((k) => keys.has(k)));
  const staff = as.activeCheckinStaff(S());
  // Nothing new: leave the page alone, so a list or menu someone has open stays open.
  const now = JSON.stringify([flights, b, staff.map((u) => [u.id, u.name])]);
  if (now === drawn && el.querySelector('#as-flight')) return;
  drawn = now;
  const open = b.rows.filter((r) => r.assignable.length);
  el.innerHTML = `${head}
    <div class="toolbar">
      <div class="field"><label for="as-flight">Flight</label><select id="as-flight">${flights.map((f) => `<option value="${esc(f.flight.id)}" ${f.flight.id === current.flight.id ? 'selected' : ''}>${esc(flightLabel(f.flight))}${f.unassigned ? ` (${plural(f.unassigned, 'traveler')} not assigned)` : ''}</option>`).join('')}</select></div>
      ${b.areas.length > 1 || areaId ? `<div class="field"><label for="as-area">Area</label><select id="as-area"><option value="">All areas</option>${b.areas.map((a) => `<option value="${esc(a.id)}" ${a.id === areaId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>` : ''}
    </div>
    ${b.closesAt ? `<p class="fs-sm ${b.closed ? 'level-red' : 'muted'}">${b.closed ? `Collection closed ${esc(fmtDateTime(b.closesAt))}. You can still send someone.` : `Collection is open ${esc(fmtDateTime(b.opensAt))} to ${esc(fmtTime(b.closesAt))}${b.flight.cut_off_provisional ? ' (cut-off not confirmed)' : ''}.`}</p>` : ''}
    ${staff.length < 2 ? `<div class="card mb fs-sm" id="as-one" role="status">${staff.length ? `${esc(staff[0].name)} is the only active Check-in account, so there is nobody else to choose.` : 'There is no active Check-in account.'} <a href="#/staff">Add people in Staff</a></div>` : ''}
    <p class="fs-sm" id="as-totals"><strong>${plural(b.summary.none, 'residence')} not assigned</strong> · ${b.summary.assigned} assigned · ${b.summary.done} finished</p>
    ${open.length ? '<div class="bulk-bar"><span class="bulk-label" id="as-count"></span><button type="button" class="btn btn-primary" id="as-go"></button></div>' : ''}
    <div class="table-wrap"><table><thead><tr><th>${open.length ? '<input type="checkbox" id="as-all" aria-label="Tick every residence that is not assigned" />' : ''}</th><th>Residence</th><th>Check-in staff</th><th>Progress</th><th></th></tr></thead>
      <tbody>${b.rows.map(rowHtml).join('')}</tbody></table></div>`;

  const rowsOf = (list) => b.rows.filter((r) => list.includes(r.key));
  const go = /** @type {HTMLButtonElement|null} */ (el.querySelector('#as-go'));
  const all = /** @type {HTMLInputElement|null} */ (el.querySelector('#as-all'));
  // The heading's box ticks what nobody has yet; a residence with someone is ticked by hand.
  const free = open.filter((r) => r.unassigned).map((r) => r.key);
  const label = () => {
    if (!go) return;
    const n = ticked.size;
    go.disabled = !n;
    go.textContent = n ? `Assign ${plural(n, 'residence')}` : 'Tick a residence first';
    el.querySelector('#as-count').textContent = n ? `${plural(rowsOf([...ticked]).reduce((t, r) => t + r.assignable.length, 0), 'traveler')} ticked` : '';
    all.disabled = !free.length;
    all.checked = free.length > 0 && free.every((k) => ticked.has(k));
  };
  label();
  el.querySelectorAll('[data-tick]').forEach((x) => x.addEventListener('change', () => { if (x.checked) ticked.add(x.dataset.tick); else ticked.delete(x.dataset.tick); label(); }));
  all?.addEventListener('change', () => {
    for (const k of free) if (all.checked) ticked.add(k); else ticked.delete(k);
    el.querySelectorAll('[data-tick]').forEach((x) => { x.checked = ticked.has(x.dataset.tick); });
    label();
  });
  go?.addEventListener('click', () => openAssign(rowsOf([...ticked])));
  el.querySelectorAll('[data-one]').forEach((x) => x.addEventListener('click', () => openAssign(rowsOf([x.dataset.one]), true)));
  el.querySelectorAll('[data-remove]').forEach((x) => x.addEventListener('click', () => run(
    (s, c) => as.unassignResidences(s, { ids: rowsOf([x.dataset.remove])[0].assignable }, c), (r) => `Assignment removed for ${plural(r.done.length, 'traveler')}. Anyone in the area can go.`, draw)));
  el.querySelector('#as-flight').addEventListener('change', (e) => navigate(`#/assign/${encodeURIComponent(/** @type {HTMLSelectElement} */ (e.target).value)}`));
  el.querySelector('#as-area')?.addEventListener('change', (e) => { areaId = /** @type {HTMLSelectElement} */ (e.target).value; draw(); });
  mountOverflows(el);
  window.lucide?.createIcons?.();
}

/**
 * Who goes there? The people who can, least work first, and the travelers, all ticked. `change` (one residence, from its
 * menu) also offers the travelers somebody is on the way to: changing those needs a reason.
 */
function openAssign(rows, change = false) {
  if (!rows.length) return;
  const moving = new Set(change ? rows.flatMap((r) => r.onTheWay) : []);
  const visits = rows.flatMap((r) => r.visits.filter((v) => r.assignable.includes(v.assignment.id) || moving.has(v.assignment.id)));
  const names = rows.map((r) => r.residence?.building || r.visits[0].traveler?.name);
  const d = openDrawer({
    title: `Who goes to ${names.length > 2 ? plural(names.length, 'residence') : names.join(' and ')}?`,
    bodyHtml: `<fieldset class="as-people" id="as-people"><legend class="visually-hidden">Check-in staff</legend></fieldset>
      <p class="fs-sm level-amber" id="as-late" role="status" hidden></p>
      ${moving.size ? `<div class="field" id="as-why-box"><label for="as-why">Why change? <span class="req">*</span></label><input id="as-why" placeholder="Car broke down" maxlength="120" />
        <span class="fs-xs muted">${esc([...new Set(visits.filter((v) => moving.has(v.assignment.id)).map((v) => v.person.name))].join(', '))} is already on the way and will be told not to go. So will the travelers that someone else comes.</span></div>` : ''}
      <details class="as-travelers"><summary><span id="as-ticked"></span> <span class="muted fs-sm">change</span></summary>
        ${rows.map((r, i) => `<p class="fs-sm"><strong>${esc(names[i])}</strong></p>${visits.filter((v) => r.visits.includes(v)).map((v) => `<label class="checkbox-row"><input type="checkbox" data-visit="${esc(v.assignment.id)}" checked />
          <span>${esc(v.traveler?.name || v.assignment.id)} <span class="muted fs-sm">flat ${esc(v.residence?.flat_no || '—')}${moving.has(v.assignment.id) ? ` · ${esc(v.person.name)} is on the way` : v.chosen ? ` · ${esc(v.chosen.name)}` : ''}</span></span></label>`).join('')}`).join('')}</details>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="as-save"></button>',
  });
  const picked = () => [...d.el.querySelectorAll('[data-visit]')].filter((x) => /** @type {HTMLInputElement} */ (x).checked).map((x) => /** @type {HTMLElement} */ (x).dataset.visit);
  const save = /** @type {HTMLButtonElement} */ (d.el.querySelector('#as-save'));
  let person = '';
  const why = /** @type {HTMLInputElement|null} */ (d.el.querySelector('#as-why'));
  const fill = () => {
    const ids = picked();
    const load = read((s, u) => as.staffLoad(s, u, ids.length ? ids : visits.map((v) => v.assignment.id)), []) || [];
    if (!load.some((p) => p.user.id === person && p.canGo)) person = '';
    const focused = /** @type {HTMLInputElement|null} */ (d.el.querySelector('#as-people input:focus'))?.value;
    d.el.querySelector('#as-people').innerHTML = `<legend class="visually-hidden">Check-in staff</legend>${load.map((p) => `<label class="as-person${p.canGo ? '' : ' is-off'}"><input type="radio" name="as-person" value="${esc(p.user.id)}" ${p.canGo ? '' : 'disabled'} ${p.user.id === person ? 'checked' : ''} />
      <span><strong>${esc(p.user.name)}</strong> <span class="muted fs-sm">${esc(p.user.employee_id)} · ${esc(p.areaName)}</span><br><span class="fs-sm muted">${p.canGo ? (p.visitsLeft ? `${plural(p.visitsLeft, 'visit')} left, ${esc(aboutMinutes(p.minutes))} of work` : visits.some((v) => moving.has(v.assignment.id) && v.person.id === p.user.id) ? 'On the way here now' : 'Nothing else to visit now') : 'Does not work in this area'}</span></span></label>`).join('') || '<p class="fs-sm">There is no active Check-in account.</p>'}`;
    if (focused) /** @type {HTMLElement|null} */ (d.el.querySelector(`#as-people input[value="${CSS.escape(focused)}"]`))?.focus();
    const who = load.find((p) => p.user.id === person);
    const late = /** @type {HTMLElement} */ (d.el.querySelector('#as-late'));
    late.hidden = !who?.late;
    late.textContent = who?.late ? `${who.user.name} may not finish before collection closes. You can still assign, or share the work.` : '';
    d.el.querySelector('#as-ticked').textContent = `${ids.length} of ${plural(visits.length, 'traveler')} ticked`;
    // A reason only while someone is called back: not for the person who is on the way already.
    const back = visits.some((v) => moving.has(v.assignment.id) && ids.includes(v.assignment.id) && v.person.id !== person);
    if (why) /** @type {HTMLElement} */ (d.el.querySelector('#as-why-box')).hidden = !back;
    const missing = back && !why.value.trim();
    save.disabled = !who || !ids.length || missing;
    save.textContent = !ids.length ? 'Tick a traveler first' : !who ? 'Choose a person first' : missing ? 'Say why first' : `Assign to ${who.user.name}`;
  };
  d.el.addEventListener('change', (e) => { const t = /** @type {HTMLInputElement} */ (e.target); if (t.name === 'as-person') person = t.value; fill(); });
  why?.addEventListener('input', fill);
  fill();
  save.addEventListener('click', () => run((s, c) => as.assignResidences(s, { ids: picked(), staffId: person, reason: why?.value || '' }, c),
    (r) => `${r.done.length ? `${plural(r.done.length, 'traveler')} assigned to ${r.person.name}.` : `Already assigned to ${r.person.name}.`}${r.skipped.length ? ` Not changed, already started: ${r.skipped.map((x) => x.name).join(', ')}.` : ''}`,
    () => { ticked = new Set(); drawn = ''; closeDrawer(); draw(); }));
}
