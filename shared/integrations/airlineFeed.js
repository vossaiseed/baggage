/**
 * Airline data / tag feed adapter:
 *   fetchReservations() -> AirlineRecord[]
 *   fetchManifest(state, flight) -> { feed: 'Connected'|'Not connected', lpns: string[] }
 *   canIssueTags(state, flight) -> boolean        does the airline have tags to give this flight?
 *   issueTags(state, flight, bookingRefs) -> { booking_ref, lpn }[]   one 10-digit tag per bag (Check In cannot make these)
 * Simulated: reservations come from simulatedData.js; the "airline manifest" is
 * derived from the airline tags on bags that reached Handed to Airport Authority or later
 * (the airline owns tag numbers, so only tagged bags appear), minus any bag listed in
 * state.simulated.manifestDrops[flightId] (used to demo a manifest gap).
 */
import { AIRLINE_RECORDS } from './simulatedData.js';
import { BAG_STATUSES } from '../constants.js';
import { sampleRecordsOn } from '../sample.js';
import { getConfig } from '../config.js';

/**
 * The simulated airline's next unused tag number for an issuer: issuer + 6-digit serial + check digit.
 * @param {any} state @param {string} issuer @param {Set<string|null>} taken gains the number drawn
 * @returns {string}
 */
export function drawLpn(state, issuer, taken) {
  state.simulated ||= {};
  const serials = (state.simulated.tagSerials ||= {});
  let lpn;
  do {
    serials[issuer] = (serials[issuer] || 100000) + 1;
    const body = `${issuer}${String(serials[issuer]).padStart(6, '0')}`;
    lpn = `${body}${[...body].reduce((sum, d) => sum + Number(d), 0) % 10}`;
  } while (taken.has(lpn));
  taken.add(lpn);
  return lpn;
}

export const simulatedAirlineFeed = {
  mode: 'simulated',
  fetchReservations() { return sampleRecordsOn() ? structuredClone([...AIRLINE_RECORDS]) : []; },
  /**
   * The simulated airline answers with tags only where the sample records are on (Node, the tests, the seed script),
   * like `fetchReservations`. In the apps it gives none: the airline sends its tags in the airline documents file,
   * which Backend imports (`airlineDocsService.importAirlineDocsFile`). Check In never makes a tag number.
   * With sample records, every flight whose airline has an issuer (BTIC) code has tags. `simulatedAirlineTags` in the
   * config switches it on without the sample records, for a test that sets its own config; never in an app.
   * @param {any} state @param {{airline_code?:string}|null} flight
   */
  canIssueTags(state, flight) {
    if (!flight || !(sampleRecordsOn() || /** @type {any} */ (getConfig()).simulatedAirlineTags)) return false;
    return !!state.airlines.find((a) => a.code === flight.airline_code)?.btic_codes?.length;
  },
  /**
   * One tag per booking ref: issuer (the airline's first BTIC code) + 6-digit serial + a check digit, never a number
   * already on file. Serials continue from where the last request stopped (kept in `state.simulated.tagSerials`).
   * A live adapter would call the airline's API instead; the caller never knows the difference.
   * @param {any} state @param {{airline_code:string}} flight @param {string[]} bookingRefs
   * @returns {{ booking_ref: string, lpn: string }[]}
   */
  issueTags(state, flight, bookingRefs) {
    const issuer = state.airlines.find((a) => a.code === flight.airline_code).btic_codes[0];
    const taken = new Set(state.bagTags.filter((t) => t.lpn).map((t) => t.lpn));
    state.simulated ||= {};
    return bookingRefs.map((booking_ref) => ({ booking_ref, lpn: drawLpn(state, issuer, taken) }));
  },
  /** @param {any} state @param {{id:string, airline_code?:string}} flight */
  fetchManifest(state, flight) {
    const airline = state.airlines.find((a) => a.code === flight.airline_code);
    const feed = airline?.data_feed_status === 'Connected' ? 'Connected' : 'Not connected';
    if (feed !== 'Connected') return { feed, lpns: [] };
    const drops = new Set(state.simulated?.manifestDrops?.[flight.id] || []);
    const from = BAG_STATUSES.indexOf('Handed to Airport Authority');
    const lpns = state.bags
      .filter((b) => b.flight_id === flight.id && b.airline_tag_no && BAG_STATUSES.indexOf(b.status) >= from && !drops.has(b.airline_tag_no))
      .map((b) => b.airline_tag_no);
    return { feed, lpns };
  },
};
