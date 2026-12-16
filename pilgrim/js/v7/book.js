import * as v7 from './api.js';
import { esc, toast } from '../ui.js';
import { navigate } from '../router.js';
import { residenceHtml } from './format.js';

let appEl = null;
export function render(params, app) { appEl = app; draw({}); return { destroy, refresh: () => draw({}), activeBagId: () => null }; }
export function destroy() { appEl = null; }

function draw(sel, error = '') {
  if (!appEl) return;
  const t = v7.me();
  const tr = v7.tracking();
  const pol = v7.policy();
  if (tr.flight?.status === 'Cancelled') { appEl.innerHTML = `<div class="banner-alert amber"><strong>Your flight was cancelled — collection cannot be booked.</strong></div>`; return; }
  if (tr.assignment && tr.assignment.status !== 'Traveler Absent') {
    appEl.innerHTML = `<div class="state-block"><p>You already have a collection booked.</p><button type="button" class="btn btn-primary" id="go-track">Track my bags</button></div>`;
    appEl.querySelector('#go-track').addEventListener('click', () => navigate('#/track'));
    return;
  }
  if (tr.assignment) { navigate('#/track'); return; } // absent → ask for another visit on the Track page
  if (!v7.collectionOpen()) { appEl.innerHTML = `<div class="banner-alert amber"><strong>Residence collection for your flight has closed. Please contact support.</strong></div>`; return; }
  const bags = sel.bags ?? pol.bags_allowed;
  const max = pol.bags_allowed + pol.extra_bags_max;
  appEl.innerHTML = `
    <h1 class="page-title" style="margin-block-end:var(--s4)">Book bag collection</h1>
    ${error ? `<div class="banner-alert amber" role="alert"><strong>${esc(error)}</strong></div>` : ''}
    <form class="stack gap-4" id="book-form" novalidate>
      <div class="card stack gap-1"><span class="fs-xs muted">Flight</span><strong>${esc(tr.flight?.code || '')} · ${esc(tr.flight?.route || '')}</strong></div>
      <div class="card stack gap-2">
        <label class="fw-semibold" for="bag-count">Number of bags</label>
        <div class="row gap-3"><button type="button" class="btn btn-secondary btn-icon" data-step="-1" aria-label="Fewer bags">−</button>
          <output id="bag-count" class="fs-xl fw-bold" style="min-width:2ch;text-align:center">${bags}</output>
          <button type="button" class="btn btn-secondary btn-icon" data-step="1" aria-label="More bags">+</button></div>
        <p class="fs-sm">${bags > pol.bags_allowed ? `<span class="chip chip-amber">${bags - pol.bags_allowed} extra — airline approval</span>` : `Within your ${pol.airline.code} allowance of ${pol.bags_allowed}.`}</p>
        <p class="fs-xs muted">${pol.extra_bags_max ? `Up to ${pol.extra_bags_max} extra bag${pol.extra_bags_max > 1 ? 's are' : ' is'} allowed with airline approval.` : 'This airline does not allow extra bags.'}</p>
        <p class="fs-sm">Bag weight: up to <strong>${pol.max_bag_weight_kg} kg</strong> per bag (${esc(pol.airline.name)} policy).</p>
      </div>
      <div class="card stack gap-1"><span class="fs-xs muted">Collection address (from Nusuk)</span>${residenceHtml(tr.residence)}</div>
      <p class="fs-sm muted">No time to choose. A collector comes to this address before your flight, and you get a message with the arrival time when they are on the way.</p>
      <button type="submit" class="btn btn-primary btn-lg btn-block">Confirm booking</button>
    </form>`;
  const form = appEl.querySelector('#book-form');
  form.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
    const next = Math.min(max, Math.max(1, bags + Number(b.dataset.step)));
    draw({ bags: next });
  }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      const r = v7.book(bags);
      toast('Collection booked.', 'success');
      navigate(`#/booking/${r.assignment.id}`);
    } catch (err) { draw({ bags }, err.message); }
  });
  void t;
}
