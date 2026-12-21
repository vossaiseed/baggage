/**
 * When a truck must leave to arrive 10–15 minutes before it is needed (pure functions; pass `now` in).
 * The minutes come from `getConfig().truckTiming`; an area may carry its own drive times (Ops → Areas).
 */
import { getConfig } from '../config.js';

const M = 60e3;

export const truckTiming = () => getConfig().truckTiming;
/** Minutes between the warehouse and the area, one way. */
export const driveMinutes = (area) => area?.truck_drive_min ?? truckTiming().driveMinutes;
/** Minutes between two buildings of the area. */
export const hopMinutes = (area) => area?.truck_hop_min ?? truckTiming().hopMinutes;
export const loadMinutes = (bags) => (bags ? truckTiming().loadMinutes + truckTiming().loadMinutesPerBag * bags : 0);
export const screenMinutes = (bags) => truckTiming().screenMinutesPerBag * bags;

/** The order the Transport Manager works them in. */
export const SEND_LABELS = Object.freeze(['late', 'send_now', 'get_ready', 'later']);

/**
 *   later      more than 15 min before the time to send
 *   get_ready  15 min or less before it — or it is time by an ESTIMATE only (the collector has not set off)
 *   send_now   leaving now arrives before the bags (or screening) are ready
 *   late       leaving now arrives after that; `waitMinutes` is how long they wait
 * @param {{ readyAt: number, drive: number, now: number, estimate?: boolean }} p epoch ms, minutes
 * @returns {{ from: number, to: number, label: string, waitMinutes: number }}
 */
export function sendWindow({ readyAt, drive, now, estimate = false }) {
  const t = truckTiming();
  const from = readyAt - (t.earlyMax + drive) * M;
  const to = readyAt - (t.earlyMin + drive) * M;
  const waitMinutes = Math.max(0, Math.round((now + drive * M - readyAt) / M));
  let label = 'later';
  if (now >= from) label = estimate ? 'get_ready' : waitMinutes > 0 ? 'late' : 'send_now';
  else if (now >= from - t.getReadyMinutes * M) label = 'get_ready';
  return { from, to, label, waitMinutes };
}
