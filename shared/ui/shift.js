/**
 * The shift clock shown in the top bar of the field consoles (Check-in Staff, Warehouse Manager).
 *
 * Both consoles keep their session in localStorage and restore it on boot, so without a staleness
 * rule a session opened on Monday is still "running" on Friday and the timer reads `336h 4m`.
 * A shift is a working day, not a session: anything older than `MAX_SHIFT_MS` is over, and the
 * next boot starts a new one.
 *
 * Pure functions — pass `now` in — so they are testable without a clock.
 */

/** Longest a single shift can run before we treat it as finished (12 h — the departure window). */
export const MAX_SHIFT_MS = 12 * 3600e3;

const ms = (iso) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
};

/**
 * Is this stored shift start too old to still be the current shift?
 * Absent, unparseable and future-dated starts are all stale — none of them can time a shift.
 * @param {string|null|undefined} startIso
 * @param {number} [now]
 * @returns {boolean}
 */
export function isStaleShift(startIso, now = Date.now()) {
  const t = ms(startIso);
  if (t == null) return true;
  return now - t >= MAX_SHIFT_MS || t > now;
}

/**
 * Minutes elapsed in the current shift, or null when there isn't one running.
 * @param {string|null|undefined} startIso
 * @param {number} [now]
 * @returns {number|null}
 */
export function shiftMinutes(startIso, now = Date.now()) {
  if (isStaleShift(startIso, now)) return null;
  return Math.max(0, Math.round((now - /** @type {number} */ (ms(startIso))) / 60000));
}

/**
 * The top-bar label: `2h 14m`, `7m`, or `—` when no shift is running.
 * @param {string|null|undefined} startIso
 * @param {number} [now]
 * @returns {string}
 */
export function fmtShift(startIso, now = Date.now()) {
  const mins = shiftMinutes(startIso, now);
  if (mins == null) return '—';
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

/**
 * The shift start to use when a console boots: keep a live one, restart a stale one.
 * @param {string|null|undefined} startIso
 * @param {number} [now]
 * @returns {string} ISO timestamp
 */
export function currentShiftStart(startIso, now = Date.now()) {
  return isStaleShift(startIso, now) ? new Date(now).toISOString() : String(startIso);
}
