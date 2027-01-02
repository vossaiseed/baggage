/**
 * The status of a trip as people read it. Derived on every call, never stored.
 *
 * A collection trip stays `Dispatched` in the data until its first building is loaded. Once the Check-in Staff have
 * scanned the truck at a building (`transportService.confirmTruckArrival`) it reads "Arrived at building".
 * The stored `Arrived` is another thing: the truck is at the warehouse (or airport) gate, and receiving waits for it.
 * So decide with `trip.status`, and show `shownTripStatus(trip)`.
 */
export const ARRIVED_AT_BUILDING = 'Arrived at building';

/** Check-in has confirmed the truck at this stop, and it is not loaded or left behind yet. @param {any} stop */
export const truckIsAt = (stop) => !!stop.arrived_marked && ['Pending', 'Mismatch'].includes(stop.status);

/** @param {any} trip @returns {string} */
export const shownTripStatus = (trip) => (trip.type === 'Collection' && trip.status === 'Dispatched' && (trip.stops || []).some(truckIsAt)
  ? ARRIVED_AT_BUILDING : trip.status);

/**
 * How far a truck run is, for a report. The stored `Arrived` covers the gate and the emptied truck, so it is split here.
 * @param {any} trip @returns {{ key: string, label: string, tone: string, received?: number, total?: number, missing?: string[] }}
 */
export function tripProgress(trip) {
  const collection = trip.type === 'Collection';
  const total = (trip.bag_ids || []).length;
  if (trip.status === 'Cancelled') return { key: 'cancelled', label: 'Cancelled', tone: 'grey' };
  if (collection ? trip.received_at : trip.offload?.completed_at) {
    const missing = trip.offload?.missing_bag_ids || [];
    const received = total - missing.length;
    return { key: 'received', label: `Received ${received} of ${total}`, tone: missing.length ? 'red' : 'green', received, total, missing };
  }
  if (trip.status === 'Arrived') return { key: 'gate', label: collection ? 'At the warehouse gate' : 'At the airport', tone: 'amber' };
  if (trip.status === 'En Route') return { key: 'road', label: 'On the road', tone: 'amber' };
  if (!collection && trip.status === 'Loaded') return { key: 'ready', label: 'Ready to leave', tone: 'blue' };
  if (total) return { key: 'loading', label: 'Loading', tone: 'blue' };
  if (shownTripStatus(trip) === ARRIVED_AT_BUILDING) return { key: 'building', label: ARRIVED_AT_BUILDING, tone: 'blue' };
  return { key: 'sent', label: 'Sent', tone: 'grey' };
}
