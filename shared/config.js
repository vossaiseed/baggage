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
    supabase: { ...DEFAULTS.supabase, ...(override.supabase || {}) },
  };
}
