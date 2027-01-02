/**
 * Staff — the accounts Ops manages: Check-in Staff, Warehouse Managers, Backend Team and
 * Window Monitors (Transport accounts belong to the Transport Manager; admins to System Admin).
 */
import { S, run, read, chip } from '../data.js';
import { workLeftBehind } from '../../../shared/services/checkinAssignService.js';
import { flightLabel } from '../../../shared/flight.js';
import * as staff from '../../../shared/services/staffService.js';
import { ROLE_PRESETS, canManageRole } from '../../../shared/rbac.js';
import { user } from '../data.js';
import { esc, openDrawer, closeDrawer, confirmDialog, emptyState } from '../ui.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';

let el = null;
let roleFilter = '';
let showDisabled = false;

/** The roles this Ops account may actually manage, in menu order. */
const managed = () => Object.values(ROLE_PRESETS).filter((p) => canManageRole(user(), p.id));

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

function scopeCell(u) {
  if (u.all_areas) return 'All areas';
  if (u.area_id) return S().collectionAreas.find((a) => a.id === u.area_id)?.name || u.area_id;
  if (u.warehouse_id) return S().warehouses.find((w) => w.id === u.warehouse_id)?.name || u.warehouse_id;
  if (u.airport_id) return u.airport_id;
  return '—';
}

function row(u) {
  const preset = ROLE_PRESETS[u.role];
  return `<tr>
    <td class="mono">${esc(u.employee_id || u.id)}</td>
    <td>${esc(u.name)}</td>
    <td>${esc(preset?.label || u.role)}</td>
    <td>${esc(scopeCell(u))}</td>
    <td>${u.status === 'Disabled' ? chip(`Disabled${u.disabled_reason ? ` — ${u.disabled_reason}` : ''}`, 'red') : chip('Active', 'green')}</td>
    <td><div class="row gap-2 wrap" style="align-items:center">
      ${u.role === 'checkin' ? `<select data-move="${esc(u.id)}" aria-label="Move ${esc(u.name)} to another area">
        <option value="*" ${u.all_areas ? 'selected' : ''}>All areas</option>${S().collectionAreas.map((a) => `<option value="${esc(a.id)}" ${a.id === u.area_id && !u.all_areas ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : ''}
      <span class="row-actions">${overflowHtml({
    label: `More actions for ${u.name}`,
    items: [
      { label: 'Reset PIN', data: { pin: u.id }, iconName: 'key-round' },
      u.status === 'Disabled'
        ? { label: 'Enable account', data: { enable: u.id }, iconName: 'power' }
        : { label: 'Disable account', data: { disable: u.id }, iconName: 'power', danger: true },
    ],
  })}</span>
    </div></td></tr>`;
}

function draw() {
  if (!el) return;
  const roles = managed().map((p) => p.id);
  const rows = S().users
    .filter((u) => roles.includes(u.role) && (roleFilter ? u.role === roleFilter : true) && (showDisabled || u.status !== 'Disabled'))
    .sort((a, b) => String(a.employee_id).localeCompare(String(b.employee_id)));
  const disabledCount = S().users.filter((u) => roles.includes(u.role) && u.status === 'Disabled').length;
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Staff</h1><p class="page-subtitle">Check-in, Warehouse, Backend and Monitor accounts · demo PIN 1234</p></div>
      <button type="button" class="btn btn-primary" id="new">New account</button>
    </div>
    <div class="toolbar">
      <select id="f-role"><option value="">Every role I manage</option>${managed().map((p) => `<option value="${esc(p.id)}" ${roleFilter === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
      ${disabledCount ? `<label class="checkbox-row"><input type="checkbox" id="f-disabled" ${showDisabled ? 'checked' : ''} /> Show disabled (${disabledCount})</label>` : ''}
    </div>
    <div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Role</th><th>Area / site</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows.map(row).join('') || `<tr><td colspan="6">${emptyState({ message: 'No accounts in this view.' })}</td></tr>`}</tbody></table></div>`;

  el.querySelector('#f-role').addEventListener('change', (e) => { roleFilter = /** @type {HTMLSelectElement} */ (e.target).value; draw(); });
  el.querySelector('#f-disabled')?.addEventListener('change', (e) => { showDisabled = /** @type {HTMLInputElement} */ (e.target).checked; draw(); });
  el.querySelector('#new').addEventListener('click', openCreate);
  el.querySelectorAll('[data-move]').forEach((sel) => sel.addEventListener('change', async (e) => {
    const id = sel.getAttribute('data-move');
    const area = /** @type {HTMLSelectElement} */ (e.target).value;
    const left = leftText(id, area);
    if (left && !await confirmDialog({ title: 'Move to another area?', body: left, confirmLabel: 'Move anyway' })) { draw(); return; }
    run((s, c) => staff.moveArea(s, id, area, c), 'Area updated.', draw);
  }));
  el.querySelectorAll('[data-pin]').forEach((b) => b.addEventListener('click', () => run(
    (s, c) => staff.resetPin(s, b.getAttribute('data-pin'), '1234', c), 'PIN reset to 1234.', draw)));
  el.querySelectorAll('[data-enable]').forEach((b) => b.addEventListener('click', () => run(
    (s, c) => staff.enableStaff(s, b.getAttribute('data-enable'), c), 'Account enabled.', draw)));
  el.querySelectorAll('[data-disable]').forEach((b) => b.addEventListener('click', () => openDisable(b.getAttribute('data-disable'))));
  mountOverflows(el);
}

function openCreate() {
  const d = openDrawer({
    title: 'New account',
    bodyHtml: `
      <div class="field"><label for="n-role">Role <span class="req">*</span></label>
        <select id="n-role">${managed().map((p) => `<option value="${esc(p.id)}">${esc(p.label)} (${esc(p.prefix)}-)</option>`).join('')}</select></div>
      <div class="field"><label for="n-name">Name <span class="req">*</span></label><input id="n-name" /></div>
      <div class="field"><label for="n-phone">Phone</label><input id="n-phone" /></div>
      <div class="field" id="scope-area"><label for="n-area">Collection area <span class="req">*</span></label>
        <select id="n-area"><option value="*">All areas</option>${S().collectionAreas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
      <div class="field" id="scope-wh" hidden><label for="n-wh">Warehouse <span class="req">*</span></label>
        <select id="n-wh">${S().warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></div>
      <p class="fs-xs muted">The employee ID is issued automatically from the role prefix. The account starts with PIN 1234.</p>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="n-go">Create account</button>',
  });
  const roleSel = /** @type {HTMLSelectElement} */ (d.el.querySelector('#n-role'));
  const sync = () => {
    d.el.querySelector('#scope-area').hidden = roleSel.value !== 'checkin';
    d.el.querySelector('#scope-wh').hidden = roleSel.value !== 'warehouse_manager';
  };
  roleSel.addEventListener('change', sync);
  sync();
  d.el.querySelector('#n-go').addEventListener('click', () => run((s, c) => staff.createStaff(s, {
    role: roleSel.value,
    name: /** @type {HTMLInputElement} */ (d.el.querySelector('#n-name')).value,
    phone: /** @type {HTMLInputElement} */ (d.el.querySelector('#n-phone')).value,
    area_id: roleSel.value === 'checkin' ? /** @type {HTMLSelectElement} */ (d.el.querySelector('#n-area')).value : null,
    warehouse_id: roleSel.value === 'warehouse_manager' ? /** @type {HTMLSelectElement} */ (d.el.querySelector('#n-wh')).value : null,
  }, c), (u) => `${u.name} created as ${u.employee_id} (PIN 1234).`, () => { closeDrawer(); draw(); }));
}

/** What a Check-in account would leave behind, in words; '' when nothing. `area` left out = the account is disabled. */
function leftText(id, area = null) {
  const u = S().users.find((x) => x.id === id);
  if (u?.role !== 'checkin') return '';
  const w = read((s, me) => workLeftBehind(s, me, id, area), null);
  if (!w?.residences) return '';
  return `${u.name} still has ${w.residences} residence${w.residences === 1 ? '' : 's'}${area ? ' in other areas' : ''}: ${w.flights.map((f) => `${f.residences} on ${flightLabel(f.flight)}`).join(', ')}.${w.started ? ` ${u.name} is already on the way to, or with, ${w.started} traveler${w.started === 1 ? '' : 's'}.` : ''} Give them to someone else in Assign check-in staff, or anyone in the area can take them.`;
}

function openDisable(id) {
  const left = leftText(id);
  const d = openDrawer({
    title: 'Disable account',
    bodyHtml: `${left ? `<p class="card fs-sm level-amber" id="d-left" role="status">${esc(left)} <a href="#/assign">Open the page</a></p>` : ''}<div class="field"><label for="d-why">Reason <span class="req">*</span></label><input id="d-why" placeholder="End of season" /></div>`,
    footerHtml: '<button type="button" class="btn btn-danger" id="d-go">Disable</button>',
  });
  d.el.querySelector('#d-left a')?.addEventListener('click', () => closeDrawer());
  d.el.querySelector('#d-go').addEventListener('click', () => run(
    (s, c) => staff.disableStaff(s, id, /** @type {HTMLInputElement} */ (d.el.querySelector('#d-why')).value, c),
    'Account disabled.', () => { closeDrawer(); draw(); }));
}
