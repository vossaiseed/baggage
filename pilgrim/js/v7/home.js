import * as v7 from './api.js';
import { esc, toast, fmtDateTime } from '../ui.js';
import { navigate } from '../router.js';
import { residenceHtml, maskPassport, bannersHtml, noCollectionText } from './format.js';
import { statusChip } from '../components/status-chip.js';
import { sampleRecordsOn } from '../../../shared/sample.js';
import { flightLabel } from '../../../shared/flight.js';

let appEl = null;

export function render(params, app) {
  appEl = app;
  draw();
  return { destroy, refresh: draw, poll: draw, activeBagId: () => null };
}
export function destroy() { appEl = null; }

function draw() {
  if (!appEl) return;
  let t; let tr; let pol;
  try { t = v7.me(); tr = v7.tracking(); pol = v7.policy(); } catch (err) { appEl.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }
  const res = tr.residence;
  const a = tr.assignment;
  appEl.innerHTML = `
    <div class="stack gap-1" style="margin-block-end:var(--s5)">
      <p class="greeting">Welcome, ${esc(t.name.split(' ')[0])}</p>
      <p class="muted fs-sm">${esc(flightLabel(tr.flight) || '')} · ${esc(tr.flight?.route || '')}</p>
    </div>
    ${bannersHtml(tr.banners)}
    <div class="stack gap-4">
      <div class="card stack gap-3" id="track-card">
        <h2 class="section-title" style="margin:0">Bag tracking</h2>
        ${a ? `<div class="row gap-2 wrap">${statusChip(a.status)}</div>` : tr.bags.length ? '' : `<p class="fs-sm muted">${esc(noCollectionText(tr))}</p>`}
        ${a || tr.bags.length ? '<div class="action-bar"><button type="button" class="btn btn-primary btn-lg" data-go="#/track">Track my bags</button></div>' : ''}
      </div>

      <div class="card stack gap-3" id="receipt-card">
        <h2 class="section-title" style="margin:0">Baggage handover receipt</h2>
        ${tr.receipt
    ? `<p class="fs-sm">${esc(tr.receipt.no)} · ${tr.receipt.bags.length} bag${tr.receipt.bags.length === 1 ? '' : 's'}</p>
          <div class="action-bar"><button type="button" class="btn btn-secondary" data-go="#/receipt/latest">View receipt</button></div>`
    : '<p class="fs-sm muted">Appears here once our collector has checked in your bags at your residence.</p>'}
      </div>

      <div class="card stack gap-3" id="nusuk-card">
        <div class="row" style="justify-content:space-between;gap:var(--s2)">
          <h2 class="section-title" style="margin:0">Synced from Nusuk</h2>
          ${!t.nusuk_id ? '<span class="chip chip-amber">Airline booking</span>' : sampleRecordsOn() ? '<button type="button" class="btn btn-secondary" id="sync-btn">Sync again</button>' : ''}
        </div>
        <p class="fs-xs muted">${t.nusuk_synced_at ? `Last synced ${esc(fmtDateTime(t.nusuk_synced_at))}` : 'Not synced yet'}</p>
        <dl class="kv">
          <div><dt>Name</dt><dd>${esc(t.name)}</dd></div>
          <div><dt>Passport</dt><dd>${esc(maskPassport(t.passport))}</dd></div>
          <div><dt>Flight</dt><dd>${esc(flightLabel(tr.flight) || '—')} · ${esc(tr.airline?.name || '')}</dd></div>
          <div><dt>Residence</dt><dd>${residenceHtml(res)}</dd></div>
        </dl>
        <p class="fs-sm">Bag allowance: <strong>${pol.bags_allowed}</strong>${pol.extra_bags_max ? ` (+${pol.extra_bags_max} extra with airline approval)` : ''} · up to <strong>${pol.max_bag_weight_kg} kg</strong> per bag (${esc(pol.airline.name)} policy).</p>
      </div>
    </div>`;
  appEl.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.go)));
  appEl.querySelector('#sync-btn')?.addEventListener('click', () => {
    try { v7.sync(); toast('Synced from Nusuk.', 'success'); draw(); } catch (err) { toast(err.message, 'error'); }
  });
}
