import * as v7 from './api.js';
import { esc, toast, fmtDateTime } from '../ui.js';
import { maskPassport } from './format.js';

let appEl = null;
export function render(params, app) { appEl = app; draw(); return { destroy }; }
export function destroy() { appEl = null; }

function draw() {
  if (!appEl) return;
  const t = v7.me();
  const res = v7.tracking().residence;
  appEl.innerHTML = `
    <h1 class="page-title" style="margin-block-end:var(--s4)">Profile</h1>
    <div class="stack gap-4">
      <div class="card stack gap-3">
        <dl class="kv"><div><dt>Name</dt><dd>${esc(t.name)}</dd></div><div><dt>Nusuk ID</dt><dd>${esc(t.nusuk_id || '—')}</dd></div>
          <div><dt>Booking reference</dt><dd>${esc(t.booking_ref || '—')}</dd></div><div><dt>Passport</dt><dd>${esc(maskPassport(t.passport))}</dd></div></dl>
      </div>

      <form class="card stack gap-3" id="contact-form" novalidate>
        <h2 class="section-title" style="margin:0">Check your contact details</h2>
        <p class="fs-xs muted">You can correct only the flat number, landmark and phone. Every change is logged.</p>
        <div class="field"><label for="flat_no">Flat number</label><input id="flat_no" value="${esc(res?.flat_no || '')}" ${res ? '' : 'disabled'} /></div>
        <div class="field"><label for="landmark">Landmark</label><input id="landmark" value="${esc(res?.landmark || '')}" ${res ? '' : 'disabled'} /></div>
        <div class="field"><label for="contact_phone">Contact phone</label><input id="contact_phone" inputmode="tel" value="${esc(res?.contact_phone || '')}" ${res ? '' : 'disabled'} /></div>
        <div id="contact-msg" class="fs-sm" role="status"></div>
        <button type="submit" class="btn btn-secondary" ${res ? '' : 'disabled'}>Save changes</button>
        ${res?.change_log?.length ? `<p class="fs-xs muted">${res.change_log.length} change${res.change_log.length === 1 ? '' : 's'} logged — last ${esc(fmtDateTime(res.change_log.at(-1).at))}.</p>` : ''}
      </form>
      <button type="button" class="btn btn-secondary" id="logout">Log out</button>
    </div>`;
  appEl.querySelector('#logout').addEventListener('click', () => { v7.logout(); window.location.href = '../index.html'; });
  appEl.querySelector('#contact-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const msg = appEl.querySelector('#contact-msg');
    try {
      const r = v7.saveContact({ flat_no: appEl.querySelector('#flat_no').value, landmark: appEl.querySelector('#landmark').value, contact_phone: appEl.querySelector('#contact_phone').value });
      toast(r.changed ? `${r.changed} change${r.changed === 1 ? '' : 's'} saved.` : 'Nothing changed.', r.changed ? 'success' : 'info');
      draw();
    } catch (err) { msg.innerHTML = `<span style="color:var(--danger)">${esc(err.message)}</span>`; }
  });
}
