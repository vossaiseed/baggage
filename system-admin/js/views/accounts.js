/**
 * Accounts — the roles System Admin owns (other admins, Operations Managers, Transport
 * Managers, and the airline portal accounts, one per airline). Check-in, Warehouse, Backend and Monitor accounts belong to Ops. Who may manage
 * whom comes from ROLE_PRESETS.manages, never a list written here.
 */
import { S, run, chip, user } from '../data.js';
import * as staff from '../../../shared/services/staffService.js';
import { ROLE_PRESETS, canManageRole } from '../../../shared/rbac.js';
import { esc, fmtDateTime, openDrawer, closeDrawer, emptyState } from '../ui.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';

let el = null;
let showAll = false;
let showDisabled = false;

const managed = () => Object.values(ROLE_PRESETS).filter((p) => canManageRole(user(), p.id));

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

function scopeCell(u) {
  if (u.airline_code) return `Airline ${u.airline_code}`;
  if (u.all_areas) return 'All areas';
  if (u.area_id) return S().collectionAreas.find((a) => a.id === u.area_id)?.name || u.area_id;
  if (u.warehouse_id) return S().warehouses.find((w) => w.id === u.warehouse_id)?.name || u.warehouse_id;
  if (u.airport_id) return u.airport_id;
  return '—';
}

function row(u, mine) {
  const preset = ROLE_PRESETS[u.role];
  return `<tr>
    <td class="mono">${esc(u.employee_id || u.id)}</td>
    <td>${esc(u.name)}${u.legacy_id ? ` <span class="fs-xs muted">(was ${esc(u.legacy_id)})</span>` : ''}</td>
    <td>${esc(preset?.label || u.role)}</td>
    <td>${esc(scopeCell(u))}</td>
    <td>${u.status === 'Disabled' ? chip(`Disabled${u.disabled_reason ? ` — ${u.disabled_reason}` : ''}`, 'red') : chip('Active', 'green')}</td>
    <td>${esc(fmtDateTime(u.created_at))}</td>
    <td>${mine ? `<div class="row gap-2 wrap">
      <span class="row-actions">${overflowHtml({
    label: `More actions for ${u.name}`,
    items: [
      { label: 'Reset PIN', data: { pin: u.id }, iconName: 'key-round' },
      u.status === 'Disabled'
        ? { label: 'Enable account', data: { enable: u.id }, iconName: 'power' }
        : { label: 'Disable account', data: { disable: u.id }, iconName: 'power', danger: true },
    ],
  })}</span>
    </div>` : '<span class="fs-xs muted">Managed elsewhere</span>'}</td>
  </tr>`;
}

function draw() {
  if (!el) return;
  const mineRoles = managed().map((p) => p.id);
  const users = [...S().users]
    .filter((u) => (showAll || mineRoles.includes(u.role)) && (showDisabled || u.status !== 'Disabled'))
    .sort((a, b) => String(a.employee_id).localeCompare(String(b.employee_id)));
  const disabledCount = S().users.filter((u) => (showAll || mineRoles.includes(u.role)) && u.status === 'Disabled').length;
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Accounts</h1>
        <p class="page-subtitle">System Admin owns ${managed().map((p) => p.label).join(', ')} accounts · demo PIN 1234</p></div>
      <button type="button" class="btn btn-primary" id="new">New account</button>
    </div>
    <div class="toolbar">
      <label class="checkbox-row"><input type="checkbox" id="f-all" ${showAll ? 'checked' : ''} /> Show every account in the system</label>
      ${disabledCount ? `<label class="checkbox-row"><input type="checkbox" id="f-disabled" ${showDisabled ? 'checked' : ''} /> Show disabled (${disabledCount})</label>` : ''}
    </div>
    <div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Role</th><th>Area / site</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
      <tbody>${users.map((u) => row(u, mineRoles.includes(u.role))).join('') || `<tr><td colspan="7">${emptyState({ message: 'No accounts.' })}</td></tr>`}</tbody></table></div>`;

  el.querySelector('#f-all').addEventListener('change', (e) => { showAll = /** @type {HTMLInputElement} */ (e.target).checked; draw(); });
  el.querySelector('#f-disabled')?.addEventListener('change', (e) => { showDisabled = /** @type {HTMLInputElement} */ (e.target).checked; draw(); });
  el.querySelector('#new').addEventListener('click', openCreate);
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
      <div class="field" id="n-airline-field" hidden><label for="n-airline">Airline <span class="req">*</span></label>
        <select id="n-airline">${S().airlines.map((a) => `<option value="${esc(a.code)}">${esc(a.code)} — ${esc(a.name)}</option>`).join('')}</select>
        <p class="fs-xs muted">${S().airlines.length ? 'The airline signs in to the airline portal and sees only its own flights and uploads.' : 'No airline yet: import the airline policy first.'}</p></div>
      <div class="field"><label for="n-name">Name <span class="req">*</span></label><input id="n-name" /></div>
      <div class="field"><label for="n-phone">Phone</label><input id="n-phone" /></div>
      <p class="fs-xs muted">The employee ID is issued from the role prefix. The account starts with PIN 1234; the holder changes it on first sign-in in a real deployment.</p>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="n-go">Create account</button>',
  });
  const roleBox = /** @type {HTMLSelectElement} */ (d.el.querySelector('#n-role'));
  const airlineField = /** @type {HTMLElement} */ (d.el.querySelector('#n-airline-field'));
  const showAirline = () => { airlineField.hidden = roleBox.value !== 'airline'; };
  roleBox.addEventListener('change', showAirline);
  showAirline();
  d.el.querySelector('#n-go').addEventListener('click', () => run((s, c) => staff.createStaff(s, {
    role: roleBox.value,
    airline_code: roleBox.value === 'airline' ? /** @type {HTMLSelectElement} */ (d.el.querySelector('#n-airline')).value : null,
    name: /** @type {HTMLInputElement} */ (d.el.querySelector('#n-name')).value,
    phone: /** @type {HTMLInputElement} */ (d.el.querySelector('#n-phone')).value,
  }, c), (u) => `${u.name} created as ${u.employee_id} (PIN 1234).`, () => { closeDrawer(); draw(); }));
}

function openDisable(id) {
  const d = openDrawer({
    title: 'Disable account',
    bodyHtml: '<div class="field"><label for="d-why">Reason <span class="req">*</span></label><input id="d-why" placeholder="Left the programme" /></div>',
    footerHtml: '<button type="button" class="btn btn-danger" id="d-go">Disable</button>',
  });
  d.el.querySelector('#d-go').addEventListener('click', () => run(
    (s, c) => staff.disableStaff(s, id, /** @type {HTMLInputElement} */ (d.el.querySelector('#d-why')).value, c),
    'Account disabled.', () => { closeDrawer(); draw(); }));
}
