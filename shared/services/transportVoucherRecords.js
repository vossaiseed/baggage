/**
 * transportVoucherRecords — every Transport voucher, current and cancelled, for the list page, the CSV and the Ops
 * report (docs/transport-voucher-plan.md, Phase 3). Read-only: issuing and cancelling are in transportVoucherService.
 */
import { assertCan, getPreset, scopeFilter } from '../rbac.js';
import { roadChanges, sgsState, voucherNo, voucherStatus } from '../transportVoucher.js';
import { flightLabel } from '../flight.js';

const has = (value, q) => String(value ?? '').toUpperCase().includes(q);

/** The states a voucher can be filtered by, in the order it goes through them. */
export const VOUCHER_FILTERS = Object.freeze([
  ['issued', 'Issued, not left'], ['road', 'On the road'], ['airport', 'At the airport'], ['received', 'Received in full'],
  ['difference', 'Received with a difference'], ['to_sign', 'Waiting for the SGS signature'], ['refused', 'Refused by SGS'], ['signed', 'Signed by SGS'], ['cancelled', 'Cancelled'],
]);

/**
 * Every voucher this person may see, newest first: the Warehouse Manager their warehouse, the Airport Coordinator the
 * trucks to their airport, Transport and Ops all.
 * `query` is a voucher number, truck, plate, driver, seal or airline tag (or part of one). A tag replaced since is found
 * by both numbers. `seal` is null for the Coordinator until the seal check, and they cannot search for it either.
 * @param {any} state @param {any} user @param {{ query?: string, filter?: string, flightId?: string }} [filters]
 * @returns {{ trip: any, voucher: any, no: string, status: any, sgs: any, changes: any[], seal: string|null, sealHidden: boolean, tags: { id: string, tag: string, flight: string, now: string, status: string, missing: boolean }[], matched: any[] }[]}
 */
export function voucherRecords(state, user, { query = '', filter = '', flightId = '' } = {}) {
  assertCan(user, 'transport_voucher:read');
  const q = String(query).trim().toUpperCase();
  const bags = new Map(state.bags.map((b) => [b.id, b]));
  const airport = getPreset(user.role)?.scope === 'airport';
  const rows = [];
  for (const trip of scopeFilter(user, 'trips', state.trips)) {
    for (const voucher of [trip.transport_voucher, ...(trip.cancelled_vouchers || [])].filter(Boolean)) {
      const status = voucherStatus(trip, voucher);
      const sgs = voucher.cancelled_at ? null : sgsState(state, trip);
      if ((filter && status.key !== filter && sgs?.key !== filter) || (flightId && !voucher.flights.some((f) => f.flight_id === flightId))) continue;
      const sealHidden = airport && !trip.seal_check;
      const changes = voucher.cancelled_at ? [] : roadChanges(state, trip).map((c) => ({ ...c, seal: sealHidden ? null : c.seal }));
      const seal = sealHidden ? null : voucher.seal_no;
      const no = voucherNo(trip, voucher);
      const tags = voucher.flights.flatMap((f) => f.bags.map((b) => ({
        id: b.id, tag: b.tag || '', flight: flightLabel(f) || '', now: bags.get(b.id)?.airline_tag_no || '', status: bags.get(b.id)?.status || '', missing: !!status.missing?.includes(b.id),
      })));
      const matched = q ? tags.filter((t) => has(t.tag, q) || has(t.now, q)) : [];
      const texts = [no, voucher.truck.id, voucher.truck.plate_no, voucher.driver.name, seal, ...(sgs ? (trip.sgs_signatures || []).map((x) => x.officer) : []), ...changes.flatMap((c) => [c.text, c.seal])];
      if (q && !matched.length && !texts.some((t) => has(t, q))) continue;
      rows.push({ trip, voucher, no, status, sgs, changes, seal, sealHidden, tags, matched });
    }
  }
  return rows.sort((a, b) => b.voucher.issued_at.localeCompare(a.voucher.issued_at) || b.no.localeCompare(a.no));
}

export const VOUCHER_COLUMNS = Object.freeze(['voucher', 'state', 'warehouse', 'airport', 'truck', 'plate_no', 'driver', 'driver_phone', 'driver_licence', 'seal', 'flights', 'bags', 'weight_kg',
  'received', 'missing', 'missing_tags', 'issued_at', 'issued_by', 'departed_at', 'arrived_at', 'received_at', 'sgs', 'sgs_signed_at', 'sgs_officer', 'sgs_bags', 'sgs_refused_tags', 'changed_on_the_road', 'new_seal', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'airline_tags']);

/** The same records as flat rows, ready for CSV. A cancelled voucher has no departure or arrival: its truck left on another one. */
export function voucherLedger(state, user, filters = {}) {
  const person = (id) => (id ? state.users.find((u) => u.id === id)?.name || id : '');
  return voucherRecords(state, user, filters).map(({ trip, voucher: v, no, status, sgs, changes, seal, tags }) => {
    const live = v.cancelled_at ? {} : trip;
    return {
      voucher: no, state: status.label, warehouse: v.warehouse.name || v.warehouse.id, airport: v.airport.code || v.airport.id,
      truck: v.truck.id, plate_no: v.truck.plate_no, driver: v.driver.name, driver_phone: v.driver.phone, driver_licence: v.driver.license_no,
      seal: seal ?? '', flights: v.flights.map((f) => `${flightLabel(f) || '—'} (${f.bags.length})`).join('; '), bags: v.bag_count, weight_kg: v.weight_kg,
      received: status.received ?? '', missing: status.missing?.length ?? '', missing_tags: tags.filter((t) => t.missing).map((t) => t.tag).join(' '),
      issued_at: v.issued_at, issued_by: v.issued_by_name, departed_at: live.departed_at || '', arrived_at: live.arrived_at || '', received_at: live.offload?.completed_at || '',
      sgs: sgs?.label || '', sgs_signed_at: (live.sgs_signatures || []).map((x) => x.at).join(' '), sgs_officer: (live.sgs_signatures || []).map((x) => x.officer).join('; '),
      sgs_bags: sgs ? sgs.signed : '', sgs_refused_tags: (sgs?.refused || []).map((r) => r.tag).join(' '),
      changed_on_the_road: changes.map((c) => c.text).join(' '), new_seal: changes.map((c) => c.seal).filter(Boolean).join(' '),
      cancelled_at: v.cancelled_at || '', cancelled_by: person(v.cancelled_by), cancel_reason: v.cancel_reason || '', airline_tags: tags.map((t) => t.tag).join(' '),
    };
  });
}

/** Counts for the Ops report. The caller checks `report:read`. @param {any} state @param {any[]} trips @param {(iso: any) => boolean} inRange */
export function voucherSummary(state, trips, inRange) {
  const current = trips.filter((t) => t.transport_voucher).map((t) => ({ trip: t, status: voucherStatus(t) }));
  const cancelled = trips.flatMap((t) => t.cancelled_vouchers || []);
  const received = current.filter((r) => inRange(r.trip.offload?.completed_at));
  return {
    issued: [...current.map((r) => r.trip.transport_voucher), ...cancelled].filter((v) => inRange(v.issued_at)).length,
    cancelled: cancelled.filter((v) => inRange(v.cancelled_at)).length,
    received: received.filter((r) => r.status.key === 'received').length,
    difference: received.filter((r) => r.status.key === 'difference').length,
    missingBags: received.reduce((n, r) => n + r.status.missing.length, 0),
    sgsSigned: current.filter((r) => (r.trip.sgs_signatures || []).some((x) => inRange(x.at))).length,
    sgsToSign: current.filter((r) => ['to_sign', 'refused'].includes(sgsState(state, r.trip)?.key || '')).length,
    onRoad: current.filter((r) => ['road', 'airport'].includes(r.status.key)).length,
  };
}
