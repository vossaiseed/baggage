/**
 * Runtime config for the static demo. Real deployments set window.CHECKIN_CONFIG
 * (or a server injects it from .env — see .env.example). No secrets here.
 */
const DEFAULTS = Object.freeze({
  integrations: { nusuk: 'simulated', airlineFeed: 'simulated', hajjMission: 'simulated', sgs: 'simulated', sms: 'simulated', maps: 'simulated', gps: 'simulated' },
  // The built-in sample pilgrims, flights, bags and bookings. Off: the apps start empty (staff logins,
  // areas, drivers and trucks are always there). Tests switch it on.
  demoData: false,
  // One active staff account per login role (testing). Off = Admin/Ops may add more, e.g. one Check-in staff per area.
  singleAccountPerRole: true,
  // How long one residence visit takes, until a day has enough finished visits to measure it (checkinService.visitMinutes).
  minutesPerVisit: 30,
  // The airline's pre-printed boarding passes and bag tags must reach Backend this many hours before the cut-off
  // (shared/services/airlineDocsService.js). Ops is told when they arrive; Ops and Backend are warned when they have not.
  airlineDocsLeadHours: 48,
  // The follow-up timeline before that deadline (docs/airline-portal-plan.md §8): the airline is reminded `remindHours`
  // before the cut-off while something is missing, and Ops is asked to call it `escalateHours` before. `leadHours` here,
  // when set, wins over airlineDocsLeadHours (kept as the old name).
  airlineDocs: { remindHours: 72, escalateHours: 36 },
  // Flights come only from the airline's schedule that Ops uploads (flightService.importFlightSchedule). A Nusuk or
  // airline file naming a flight that is not in it holds those pilgrims and tells Ops. Off: the imports make the flight.
  flightsFromSchedule: true,
  // Minutes used to send trucks on time (shared/time/truckTiming.js). Drive times can be set per area in Ops → Areas.
  truckTiming: {
    earlyMin: 10, earlyMax: 15,      // arrive this long before loading / screening starts
    getReadyMinutes: 15,             // warn this long before the time to send
    driveMinutes: 25,                // warehouse ↔ area
    hopMinutes: 10,                  // between two buildings of one area
    baseToWarehouseMinutes: 0,       // free trucks wait at the warehouse
    airportDriveMinutes: 120,        // warehouse ↔ airport, one way: a truck is only back after the return drive
    collectorTravelMinutes: 20,      // a collector's way to the next building (the ETA travelers are given)
    loadMinutes: 5, loadMinutesPerBag: 0.5,
    receiveMinutes: 10,
    screenMinutesPerBag: 1,
  },
  // The airline portal's server (docs/airline-security-plan.md), e.g. https://<project>.supabase.co/functions/v1/airline.
  // Empty = the demo way: the portal reads the shared data in the browser, so no real airline may use it.
  airlineServer: '',
  demoOtp: '123456',
  defaultPin: '1234',
  // Shared data between devices (shared/sync/). Both values are public by design: they go to every
  // browser, and the database's own rules decide what they allow. Never put a secret key or the
  // database password here. An empty key means "this device only", as before.
  supabase: {
    url: 'https://xvbecdugcudzabytoaph.supabase.co',
    publishableKey: 'sb_publishable_9KazcqRTnBSVaoaSNmFokQ_X5_-p5xO',
  },
});

/** @returns {typeof DEFAULTS} */
export function getConfig() {
  const override = (typeof window !== 'undefined' && /** @type {any} */ (window).CHECKIN_CONFIG) || {};
  return {
    ...DEFAULTS,
    ...override,
    integrations: { ...DEFAULTS.integrations, ...(override.integrations || {}) },
    truckTiming: { ...DEFAULTS.truckTiming, ...(override.truckTiming || {}) },
    airlineDocs: { ...DEFAULTS.airlineDocs, ...(override.airlineDocs || {}) },
    supabase: { ...DEFAULTS.supabase, ...(override.supabase || {}) },
  };
}
