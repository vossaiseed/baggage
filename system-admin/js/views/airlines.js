/**
 * Airlines — each airline's baggage rules and its login for the airline portal, in one row. System Admin is the only role
 * that makes, resets or disables an airline login. The rules: bags allowed, extra bags, maximum weight, the BTIC issuer codes that make an
 * airline tag valid, and whether the airline's data feed is connected. These are the numbers the
 * traveler's booking, the residence weigh-in and the tag validator all read.
 *
 * Each row also carries that airline's travelers: how many there are, how many are data-verified
 * and how many bags sit behind them. Those counts come from the same read model as the Backend
 * desk's "By airline" grouping (collectionDataService), so the two can never disagree — and they
 * are counts only: a System Admin holds no `traveler:read`, and this screen names no traveler.
 */
import { S, run, read, chip } from '../data.js';
import { toast } from '../ui.js';
import * as adm from '../../../shared/services/adminService.js';
import * as staff from '../../../shared/services/staffService.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { esc, fmtDateTime, openDrawer, closeDrawer, emptyState } from '../ui.js';

let el = null;

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

/** The airline's login: its username, and the one thing worth knowing about it. */
function loginCell(l, code) {
  if (!l) return `<button type="button" class="btn btn-secondary" data-login="${esc(code)}">Create login</button>`;
  const state = l.status === 'Disabled' ? chip('Disabled', 'red') : l.must_change ? chip('Password not changed', 'amber') : chip('Active', 'green');
  return `<span class="mono">${esc(l.username)}</span> ${state}<div class="fs-xs muted">${l.last_sign_in_at ? `Last sign-in ${esc(fmtDateTime(l.last_sign_in_at))}` : 'Never signed in'}</div>`;
}

function actions(a, l) {
  const items = [{ label: 'Edit baggage rules', data: { edit: a.code }, iconName: 'pencil' }];
  if (l?.status === 'Disabled') items.push({ label: 'Enable login', data: { enable: l.id }, iconName: 'power' });
  else if (l) items.push({ label: 'Reset password', data: { reset: l.id }, iconName: 'key-round' }, { label: 'Disable login', data: { disable: l.id }, iconName: 'power', danger: true });
  return `<span class="row-actions">${overflowHtml({ label: `More actions for ${a.name || a.code}`, items })}</span>`;
}

function row(r) {
  const a = r.airline;
  return `<tr>
    <td class="mono">${esc(a.code)}</td>
    <td>${esc(a.name)}</td>
    <td>${loginCell(r.login, a.code)}</td>
    <td>${a.bags_allowed} + ${a.extra_bags_max} extra · ${a.max_bag_weight_kg} kg</td>
    <td class="mono">${(a.btic_codes || []).map(esc).join(', ') || '—'}</td>
    <td>${chip(a.data_feed_status, a.data_feed_status === 'Connected' ? 'green' : 'grey')}</td>
    <td class="num">${r.flights}</td>
    <td class="num">${r.travelers}</td>
    <td class="num">${r.travelers
    ? `${r.verified}/${r.travelers}${r.airlineOnlyVerified ? `<br>${chip(`${r.airlineOnlyVerified} flight data only`, 'amber')}` : ''}`
    : '—'}</td>
    <td class="num">${r.bags}</td>
    <td>${actions(a, r.login)}</td>
  </tr>`;
}

/**
 * Travelers whose airline code has no policy row (or no airline at all). Until it is added, every
 * one of that airline's 10-digit tags fails `validateLpn` on its issuer code, so the flight falls
 * without airline tags, so its bags cannot be checked in.
 */
function gapCard(gaps) {
  if (!gaps.length) return '';
  return `<div class="card" style="margin-block-end:var(--s4);border-inline-start:4px solid var(--danger)">
    <strong>${gaps.reduce((n, g) => n + g.travelers, 0)} traveler(s) sit under an airline this table does not hold</strong>
    <ul class="stack gap-1 fs-sm mt">${gaps.map((g) => `<li>
      ${g.code ? `<span class="mono">${esc(g.code)}</span>` : '<em>no airline named</em>'} —
      ${g.travelers} traveler(s), ${g.bags} bag(s) across ${g.flights.map((f) => esc(f.label)).join(', ') || 'no flight'}.
      ${g.code ? 'Add it below so its tags can validate.' : 'Their flight names no airline — fix the flight under Operations.'}
    </li>`).join('')}</ul></div>`;
}

function draw() {
  if (!el) return;
  const rows = read((s, u) => adm.listAirlines(s, u), []) || [];
  const gaps = read((s, u) => adm.unknownAirlines(s, u), []) || [];
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Airlines</h1>
        <p class="page-subtitle">Each airline's login for the airline portal, what it allows, and which issuer codes its tags must start with</p></div>
      <div class="row gap-2 wrap"><button type="button" class="btn btn-secondary" id="import">Import policy file</button>
        <button type="button" class="btn btn-primary" id="new">Add airline</button></div>
    </div>
    ${gapCard(gaps)}
    <div class="table-wrap"><table><thead><tr>
        <th>Code</th><th>Airline</th><th>Portal login</th><th>Bags allowed</th>
        <th>BTIC</th><th>Data feed</th><th class="num">Flights</th><th class="num">Travelers</th>
        <th class="num">Verified</th><th class="num">Bags</th><th></th></tr></thead>
      <tbody>${rows.map(row).join('') || `<tr><td colspan="11">${emptyState({ message: 'No airlines yet.' })}</td></tr>`}</tbody></table></div>
    <p class="fs-sm muted mt">A change applies to what happens next — bookings and weigh-ins from now on. A bag already weighed at a
    residence keeps the verdict it was given there.</p>`;

  el.querySelector('#new').addEventListener('click', openCreate);
  el.querySelector('#import').addEventListener('click', openImport);
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEdit(b.getAttribute('data-edit'), rows)));
  el.querySelectorAll('[data-login]').forEach((b) => b.addEventListener('click', () => openLogin(rows.find((r) => r.airline.code === b.getAttribute('data-login')).airline)));
  el.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', () => openReset(rows.find((r) => r.login?.id === b.getAttribute('data-reset')).login)));
  el.querySelectorAll('[data-disable]').forEach((b) => b.addEventListener('click', () => openDisable(b.getAttribute('data-disable'))));
  el.querySelectorAll('[data-enable]').forEach((b) => b.addEventListener('click', () => run((s, c) => staff.enableStaff(s, b.getAttribute('data-enable'), c), 'Login enabled.', draw)));
  mountOverflows(el);
  window.lucide?.createIcons?.();
}

const passwordField = () => `<div class="field"><label for="l-pass">First password <span class="req">*</span></label>
    <input id="l-pass" class="mono" autocomplete="off" spellcheck="false" value="${esc(staff.newPassword())}" />
    <div class="fs-xs muted">Made up for you; type another if you prefer (${staff.PASSWORD_MIN} characters or more, no spaces). The airline must change it at its first sign-in.</div></div>`;
const val = (d, id) => /** @type {HTMLInputElement} */ (d.el.querySelector(id)).value;

function openLogin(a) {
  const d = openDrawer({
    title: `Create login — ${a.code}`,
    bodyHtml: `
      <p class="fs-sm muted">${esc(a.name || a.code)} will sign in to the airline portal and see only its own flights and uploads.</p>
      <div class="field"><span class="label">Username</span><div class="mono" id="l-user">${esc(staff.nextEmployeeId(S(), 'airline', a.code))}</div></div>
      <div class="field"><label for="l-name">Name <span class="req">*</span></label><input id="l-name" value="${esc(`${a.name || a.code} baggage desk`)}" /></div>
      <div class="field"><label for="l-phone">Phone</label><input id="l-phone" /></div>${passwordField()}`,
    footerHtml: '<button type="button" class="btn btn-primary" id="l-go">Create login</button>',
  });
  d.el.querySelector('#l-go').addEventListener('click', () => run((s, c) => staff.createStaff(s, {
    role: 'airline', airline_code: a.code, name: val(d, '#l-name'), phone: val(d, '#l-phone'), pin: val(d, '#l-pass').trim(),
  }, c), (u) => `Login ${u.employee_id} created.`, (u) => { draw(); showLogin(u); }));
}

function openReset(l) {
  const d = openDrawer({
    title: `Reset password — ${l.username}`,
    bodyHtml: `<p class="fs-sm muted">The old password stops working at once.</p>${passwordField()}`,
    footerHtml: '<button type="button" class="btn btn-primary" id="l-go">Reset password</button>',
  });
  d.el.querySelector('#l-go').addEventListener('click', () => run((s, c) => staff.resetPin(s, l.id, val(d, '#l-pass').trim(), c), 'Password reset.', (u) => { draw(); showLogin(u); }));
}

/** The only time the password is shown: what Admin passes on to the airline. */
function showLogin(u) {
  closeDrawer();
  const address = new URL('../airline-portal/', location.href.split('#')[0]).href;
  const text = `Check In airline portal\nAddress: ${address}\nUsername: ${u.employee_id}\nPassword: ${u.pin}\nYou will choose your own password when you first sign in.`;
  const d = openDrawer({
    title: `Give this to ${u.name}`,
    bodyHtml: `<p class="fs-sm">The password is shown only now. If it is lost, use Reset password.</p><pre class="mono" id="l-card" style="white-space:pre-wrap;user-select:all">${esc(text)}</pre>`,
    footerHtml: '<button type="button" class="btn btn-secondary" id="l-copy">Copy</button><button type="button" class="btn btn-primary" id="l-done">Done</button>',
  });
  d.el.querySelector('#l-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); toast('Copied.', 'success'); } catch { toast('Could not copy: select the text and copy it.', 'error'); }
  });
  d.el.querySelector('#l-done').addEventListener('click', () => closeDrawer());
}

function openDisable(id) {
  const d = openDrawer({
    title: 'Disable login',
    bodyHtml: '<p class="fs-sm muted">The airline can no longer sign in. Its flights, uploads and messages stay.</p><div class="field"><label for="d-why">Reason <span class="req">*</span></label><input id="d-why" placeholder="Contact person left" /></div>',
    footerHtml: '<button type="button" class="btn btn-danger" id="d-go">Disable login</button>',
  });
  d.el.querySelector('#d-go').addEventListener('click', () => run((s, c) => staff.disableStaff(s, id, val(d, '#d-why'), c), 'Login disabled.', () => { closeDrawer(); draw(); }));
}

const fields = (a = {}) => `
  <div class="row gap-2">
    <div class="field grow"><label for="p-bags">Bags allowed</label><input id="p-bags" type="number" min="0" max="9" value="${a.bags_allowed ?? 2}" /></div>
    <div class="field grow"><label for="p-extra">Extra bags allowed</label><input id="p-extra" type="number" min="0" max="9" value="${a.extra_bags_max ?? 0}" /></div>
  </div>
  <div class="field"><label for="p-weight">Maximum bag weight (kg)</label><input id="p-weight" type="number" min="1" max="50" step="0.5" value="${a.max_bag_weight_kg ?? 23}" /></div>
  <div class="field"><label for="p-btic">BTIC issuer codes</label>
    <input id="p-btic" value="${esc((a.btic_codes || []).join(', '))}" placeholder="065, 126" />
    <div class="fs-xs muted">The first 3 digits of this airline's 10-digit tags. Comma-separated, 3 digits each.</div></div>
  <div class="field"><label for="p-feed">Data feed</label>
    <select id="p-feed">
      <option ${a.data_feed_status === 'Connected' ? 'selected' : ''}>Connected</option>
      <option ${a.data_feed_status !== 'Connected' ? 'selected' : ''}>Not connected</option>
    </select>
    <div class="fs-xs muted">"Not connected" means Backend cannot pull this airline's manifest — its bags wait for airline tags.</div></div>`;

const readFields = (d) => ({
  bags_allowed: Number(/** @type {HTMLInputElement} */ (d.el.querySelector('#p-bags')).value),
  extra_bags_max: Number(/** @type {HTMLInputElement} */ (d.el.querySelector('#p-extra')).value),
  max_bag_weight_kg: Number(/** @type {HTMLInputElement} */ (d.el.querySelector('#p-weight')).value),
  btic_codes: /** @type {HTMLInputElement} */ (d.el.querySelector('#p-btic')).value,
  data_feed_status: /** @type {HTMLSelectElement} */ (d.el.querySelector('#p-feed')).value,
});

function openImport() {
  const columns = adm.AIRLINE_FILE_COLUMNS.join(',');
  const d = openDrawer({
    title: 'Import airline policy',
    bodyHtml: `
      <p class="fs-sm muted">CSV columns: <span class="mono">${esc(adm.AIRLINE_FILE_COLUMNS.join(', '))}</span>. The first three are required.
        Keep the leading zero in BTIC codes (065); separate several with a space. An airline already in the table is updated.</p>
      <p class="fs-sm"><a href="data:text/csv;charset=utf-8,${encodeURIComponent(`${columns}\r\n`)}" download="airline-policy.csv">Download a blank file</a></p>
      <div class="field"><label for="p-file">File</label><input id="p-file" type="file" accept=".csv,text/csv" /></div>
      <div class="field"><label for="p-csv">…or paste CSV</label><textarea id="p-csv" class="mono" rows="6"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="p-go">Import</button>',
  });
  const box = /** @type {HTMLTextAreaElement} */ (d.el.querySelector('#p-csv'));
  d.el.querySelector('#p-file').addEventListener('change', async (e) => { const f = /** @type {HTMLInputElement} */ (e.target).files[0]; if (f) box.value = await f.text(); });
  d.el.querySelector('#p-go').addEventListener('click', () => run((s, c) => adm.importAirlinePolicyFile(s, box.value, c),
    (r) => `Airline policy: ${r.added} added, ${r.updated} updated.${r.flights_created.length ? ` Flight ${r.flights_created.join(', ')} created for pilgrims already uploaded.` : ''}`, () => { closeDrawer(); draw(); }));
}

function openCreate() {
  const d = openDrawer({
    title: 'Add airline',
    bodyHtml: `
      <div class="row gap-2">
        <div class="field" style="flex:0 0 120px"><label for="p-code">Code <span class="req">*</span></label><input id="p-code" maxlength="2" placeholder="EK" /></div>
        <div class="field grow"><label for="p-name">Name</label><input id="p-name" placeholder="Emirates" /></div>
      </div>${fields()}`,
    footerHtml: '<button type="button" class="btn btn-primary" id="p-go">Add airline</button>',
  });
  d.el.querySelector('#p-go').addEventListener('click', () => run((s, c) => adm.createAirline(s, {
    code: /** @type {HTMLInputElement} */ (d.el.querySelector('#p-code')).value,
    name: /** @type {HTMLInputElement} */ (d.el.querySelector('#p-name')).value,
    ...readFields(d),
  }, c), (a) => `${a.code} added.`, () => { closeDrawer(); draw(); }));
}

function openEdit(code, rows) {
  const a = rows.find((r) => r.airline.code === code).airline;
  const d = openDrawer({
    title: `${a.code} — ${a.name}`,
    bodyHtml: fields(a),
    footerHtml: '<button type="button" class="btn btn-primary" id="p-go">Save policy</button>',
  });
  d.el.querySelector('#p-go').addEventListener('click', () => run(
    (s, c) => adm.updateAirlinePolicy(s, code, readFields(d), c), 'Policy saved.', () => { closeDrawer(); draw(); }));
}
