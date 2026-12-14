/**
 * Nusuk adapter. Screens talk ONLY to this interface:
 *   probe(state?)                          -> { ok, note }           does Nusuk answer right now?
 *   fetchTraveler({ nusukId?, passport? }, state?) -> NusukRecord | null
 *   fetchAll(state?)                       -> NusukRecord[]
 * The simulated implementation reads shared/integrations/simulatedData.js.
 * A live implementation (CHECKIN_NUSUK_MODE=live) would call the Nusuk API here.
 *
 * Outage: `state.simulated.outages.nusuk` makes this adapter behave like the real thing when
 * Nusuk is down — `probe` reports it and every fetch throws `NUSUK_UNAVAILABLE`. That is what
 * puts the Backend desk into flight-data-only mode (collectionDataService); it is the same
 * `state.simulated.*` demo switch shape the SGS adapter uses for a voucher mismatch.
 */
import { NUSUK_RECORDS, BOARDING_PASS_OVERRIDES } from './simulatedData.js';
import { sampleRecordsOn } from '../sample.js';

/** The made-up records; none when sample data is off (Nusuk data is then uploaded as a file). */
const records = () => (sampleRecordsOn() ? NUSUK_RECORDS : []);

/** Nusuk carries the boarding-pass number the traveler holds; two demo travelers hold a wrong one. */
const withBp = (r) => ({ ...structuredClone(r), boarding_pass_no: BOARDING_PASS_OVERRIDES[r.nusuk_id] ?? null });

/** @typedef {typeof NUSUK_RECORDS[number]} NusukRecord */

const isOffline = (state) => !!state?.simulated?.outages?.nusuk;

/** The error a live adapter would throw on a timeout — carries a code so services can tell it apart. */
function unavailable() {
  const err = new Error('Nusuk is not answering.');
  /** @type {any} */ (err).code = 'NUSUK_UNAVAILABLE';
  return err;
}

export const simulatedNusuk = {
  mode: 'simulated',
  /** Read-only health check — never throws. @param {object} [state] @returns {{ok:boolean, note:string}} */
  probe(state) {
    if (isOffline(state)) return { ok: false, note: 'Nusuk did not answer (simulated outage).' };
    if (!sampleRecordsOn()) return { ok: true, note: 'No sample records: Nusuk data is uploaded as a file.' };
    return { ok: records().length > 0, note: `${records().length} traveler record(s) available.` };
  },
  /** @param {{nusukId?:string, passport?:string}} q @param {object} [state] @returns {NusukRecord|null} */
  fetchTraveler(q, state) {
    if (isOffline(state)) throw unavailable();
    const r = records().find((x) => x.nusuk_id === String(q.nusukId || '').trim()
      && (!q.passport || x.passport.toUpperCase() === String(q.passport).trim().toUpperCase()));
    return r ? withBp(r) : null;
  },
  /** @param {object} [state] @returns {NusukRecord[]} */
  fetchAll(state) {
    if (isOffline(state)) throw unavailable();
    return records().map(withBp);
  },
};
