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
