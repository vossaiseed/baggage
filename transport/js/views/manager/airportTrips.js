/** Transport Manager: the warehouse → airport runs — drive a load that has its Transport voucher, arrive at the gate. */
import { S, user } from '../../data.js';
import * as tr from '../../../../shared/services/transportService.js';
import { voucherNo, voucherStatus } from '../../../../shared/transportVoucher.js';
import { vouchersLink } from '../../../../shared/ui/transportVoucherPage.js';
import { esc, fmtRelative, icon } from '../../ui.js';
import { tripCard, wireTripCards } from './tripCard.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function card(t) {
  const warehouse = S().warehouses.find((w) => w.id === t.warehouse_id);
  const airport = S().airports.find((a) => a.id === t.airport_id);
  const truck = S().trucks.find((x) => x.id === t.truck_id);
  const driver = S().drivers.find((d) => d.id === t.driver_id);
  const onBoard = t.bag_ids.length || t.expected_count || 0;
  return tripCard(
    `${warehouse?.name || 'Warehouse'} → ${airport?.code || 'airport'}`,
    `${truck?.id || ''} / ${driver?.name || ''} · ${onBoard} bag(s)${t.transport_voucher ? ` · ${voucherNo(t)}${t.offload?.completed_at ? ` ${voucherStatus(t).label.toLowerCase()}` : ''}` : ''}${t.seal_no ? ` · seal ${t.seal_no}` : ''} · dispatched ${fmtRelative(t.dispatched_at)}`,
    t,
  );
}

function draw() {
  if (!el) return;
  let trips;
  try { trips = tr.listAirportTrips(S(), user(), { includeDone: true }); }
  catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }

  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Airport trips</h1>
      <p class="page-subtitle">Warehouse to airport. The warehouse loads and seals the truck and issues its transport voucher; then drive it to the gate</p></div>${vouchersLink('#/airport-trips/vouchers')}</div>
    ${trips.length
    ? `<div class="stack gap-3">${trips.map(card).join('')}</div>`
    : `<div class="placeholder-card">${icon('route', 28)}<p class="mt">No airport runs yet. Dispatch one from the Dispatch screen once a warehouse has screened bags waiting.</p></div>`}`;
  wireTripCards(el);
}
