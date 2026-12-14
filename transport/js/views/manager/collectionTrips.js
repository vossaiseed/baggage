/** Transport Manager: every residence pickup run — open one to count, load, depart and arrive. */
import { S, user } from '../../data.js';
import * as tr from '../../../../shared/services/transportService.js';
import { esc, fmtRelative, icon } from '../../ui.js';
import { tripCard, wireTripCards } from './tripCard.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function card(t) {
  const area = S().collectionAreas.find((a) => a.id === t.area_from);
  const truck = S().trucks.find((x) => x.id === t.truck_id);
  const driver = S().drivers.find((d) => d.id === t.driver_id);
  const stops = t.stops || [];
  const done = stops.filter((x) => x.status === 'Collected').length;
  // The buildings are the run; the area is just where they are.
  const where = stops.map((x) => S().residences.find((r) => r.id === x.residence_id)?.building).filter(Boolean);
  const title = where.length ? where.join(' · ') : (area?.name || '');
  const progress = stops.length ? `${done}/${stops.length} building(s) loaded` : `${t.expected_count} bag(s) expected`;
  return tripCard(title, `${area?.name || ''} · ${truck?.id || ''} / ${driver?.name || ''} · ${progress} · dispatched ${fmtRelative(t.dispatched_at)}`, t);
}

function draw() {
  if (!el) return;
  let trips;
  try { trips = tr.listCollectionTrips(S(), user(), { includeDone: true }); }
  catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }

  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Collection trips</h1>
      <p class="page-subtitle">Residence pickups, every area — count the bags at the pickup point, then drive them to the warehouse</p></div></div>
    ${trips.length
    ? `<div class="stack gap-3">${trips.map(card).join('')}</div>`
    : `<div class="placeholder-card">${icon('route', 28)}<p class="mt">No collection trips yet. Dispatch one from the Dispatch screen once Check-in Staff hand bags over at a pickup point.</p></div>`}`;
  wireTripCards(el);
}
