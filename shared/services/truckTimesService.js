/**
 * truckTimesService — how long trucks really take, and whether they were on time. Read-only: everything comes from
 * the taps people already make (Truck arrived, count & load, Depart, Arrived, Receive, Start screening, Mark screened).
 *
 *   truckTimes    the minutes every estimate uses: measured once there are enough trips, else the settings
 *   truckReport   on time / early / late for every truck of a period, and the measured times beside the settings
 */
import { assertCan } from '../rbac.js';
import { addressKey } from '../address.js';
import { driveMinutes, hopMinutes, loadMinutes, screenMinutes, truckTiming } from '../time/truckTiming.js';

const M = 60e3;
const ms = (d) => (d ? new Date(d).getTime() : NaN);
/** Fewer than this in the last 24 h says too little (the same rule as `visitMinutes`). */
export const MEASURED_TRIPS = 10;
const RECENT = 24 * 3600e3; // traffic changes by the hour: yesterday's drive says nothing about today's

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** `{ trip, at, minutes }` for one leg; two buttons tapped together, or a trip left open for hours, are not a drive. */
const leg = (trip, from, to) => ({ trip, at: ms(to), minutes: (ms(to) - ms(from)) / M });
const plausible = (min) => (x) => x.minutes >= min && x.minutes <= 300;

/**
 * Every measured leg. A trip whose truck or driver was swapped on the way is left out: its drive had a breakdown in it.
 * @param {any} state @param {number} since epoch ms
 */
function legs(state, since) {
  const swapped = new Set((state.rerouteLogs || []).map((r) => r.trip_id));
  const out = { drive: /** @type {any[]} */ ([]), hop: /** @type {any[]} */ ([]), load: /** @type {any[]} */ ([]), receive: /** @type {any[]} */ ([]), airport: /** @type {any[]} */ ([]) };
  const handedAt = new Map((state.collectionAssignments || []).flatMap((a) => (a.handed_bag_ids || []).map((id) => [id, ms(a.handed_at)])));
  for (const trip of state.trips || []) {
    if (!(Math.max(ms(trip.dispatched_at), ms(trip.departed_at) || 0, ms(trip.arrived_at) || 0, ms(trip.receiving?.completed_at) || 0) >= since)) continue;
    if (trip.receiving?.completed_at && trip.arrived_at) out.receive.push(leg(trip, trip.arrived_at, trip.receiving.completed_at));
    if (swapped.has(trip.id)) continue;
    if (trip.type === 'Airport') { if (trip.departed_at && trip.arrived_at) out.airport.push(leg(trip, trip.departed_at, trip.arrived_at)); continue; }
    if (trip.departed_at && trip.arrived_at) out.drive.push(leg(trip, trip.departed_at, trip.arrived_at));
    const visited = (trip.stops || []).filter((x) => x.arrived_at).sort((a, b) => ms(a.arrived_at) - ms(b.arrived_at));
    if (visited[0]?.arrived_marked) out.drive.push(leg(trip, trip.dispatched_at, visited[0].arrived_at));
    visited.slice(1).forEach((stop, i) => { if (stop.arrived_marked && visited[i].loaded_at) out.hop.push(leg(trip, visited[i].loaded_at, stop.arrived_at)); });
    // Loading is only seen cleanly with one building: from truck and bags both there until the truck leaves.
    if (visited.length === 1 && visited[0].arrived_marked && trip.departed_at && trip.bag_ids?.length) {
      const ready = Math.max(ms(visited[0].arrived_at), ...trip.bag_ids.map((id) => handedAt.get(id)).filter(Number.isFinite));
      out.load.push({ ...leg(trip, ready, trip.departed_at), bags: trip.bag_ids.length });
    }
  }
  for (const k of ['drive', 'hop', 'airport']) out[k] = out[k].filter(plausible(2));
  for (const k of ['load', 'receive']) out[k] = out[k].filter(plausible(1));
  return out;
}

/** Loads started with Start screening and finished: minutes per bag. A bag set aside with a problem is not normal screening. */
function screened(state, since) {
  const batches = new Map();
  for (const b of state.bags || []) if (b.screening_started_at && !b.legacy && !b.security_check) batches.set(b.screening_started_at, [...(batches.get(b.screening_started_at) || []), b]);
  return [...batches.values()].filter((bags) => bags.every((b) => b.screened_at)).map((bags) => {
    const end = Math.max(...bags.map((b) => ms(b.screened_at)));
    return { trip: bags[0].screening_started_at, at: end, minutes: (end - ms(bags[0].screening_started_at)) / M, bags: bags.length };
  }).filter((x) => x.at >= since).filter(plausible(1));
}

/**
 * The minutes to plan with. A time Ops enters counts from that moment: only trips made after it can replace it, so
 * raising the drive in heavy traffic works at once.
 *   `minutes` in use · `measured` whether it is the measured one · `setting` · `middle` what the trips so far say · `trips`
 * @param {any} state @param {number} now
 */
export function truckTimes(state, now) {
  const since = now - RECENT;
  /** @type {ReturnType<typeof legs>|null} */ let all = null;
  const of = (kind) => { all = all || legs(state, since); return all[kind].filter((x) => x.at >= since && x.at <= now); };
  const memo = new Map();
  const once = (key, make) => { if (!memo.has(key)) memo.set(key, make()); return memo.get(key); };
  const pick = (samples, setting, value = (x) => x.minutes, round = Math.round) => {
    const trips = new Set(samples.map((x) => x.trip)).size;
    const mid = median(samples.map(value));
    const middle = mid === null ? null : round(mid);
    const measured = trips >= MEASURED_TRIPS;
    return { minutes: measured ? middle : setting, measured, setting, middle, trips };
  };
  const inArea = (kind, area, setAt) => of(kind).filter((x) => x.trip.area_from === area?.id && !(x.at <= ms(setAt)));
  const cents = (n) => Math.round(n * 100) / 100;
  const t = truckTiming();
  const times = {
    drive: (area) => once(`d${area?.id}`, () => pick(inArea('drive', area, area?.truck_drive_set_at), driveMinutes(area))),
    hop: (area) => once(`h${area?.id}`, () => pick(inArea('hop', area, area?.truck_hop_set_at), hopMinutes(area))),
    airport: () => once('a', () => pick(of('airport'), t.airportDriveMinutes)),
    receive: () => once('r', () => pick(of('receive'), t.receiveMinutes)),
    /** Loading and screening depend on the number of bags, so what is measured is how they compare with the setting. */
    loadRate: () => once('l', () => pick(of('load'), 1, (x) => x.minutes / loadMinutes(x.bags), cents)),
    screenRate: () => once('s', () => pick(screened(state, since).filter((x) => x.at <= now), 1, (x) => x.minutes / screenMinutes(x.bags), cents)),
    load: (bags) => loadMinutes(bags) * times.loadRate().minutes,
    screen: (bags) => screenMinutes(bags) * times.screenRate().minutes,
  };
  return times;
}

/** @typedef {{ trip: any, type: string, place: string, bags: number, sentAt: number, arrivedAt: number|null, readyAt: number|null, early: number|null, verdict: 'on_time'|'early'|'late'|'not_recorded' }} Arrival */

/**
 * On time = there before the bags (or screening) were ready, by 15 minutes at most. Early = longer than that, so the
 * truck stood waiting. Late = the bags waited. Without a Truck arrived tap a collection truck cannot be judged.
 */
function verdictOf(arrivedAt, readyAt) {
  if (!Number.isFinite(arrivedAt) || !Number.isFinite(readyAt)) return { early: null, verdict: /** @type {const} */ ('not_recorded') };
  const early = Math.round((readyAt - arrivedAt) / M);
  return { early, verdict: early < 0 ? /** @type {const} */ ('late') : early > truckTiming().earlyMax ? /** @type {const} */ ('early') : /** @type {const} */ ('on_time') };
}

/**
 * @param {any} state @param {any} user @param {{ since?: number|string|Date|null, now?: number }} [opts]
 * @returns {{ arrivals: Arrival[], collection: ReturnType<typeof tally>, airport: ReturnType<typeof tally>, areas: any[], shared: any }}
 */
export function truckReport(state, user, { since = null, now = Date.now() } = {}) {
  assertCan(user, 'report:read');
  const from = since ? new Date(since).getTime() : 0;
  const residences = new Map((state.residences || []).map((r) => [r.id, r]));
  const place = (id) => addressKey(residences.get(id)) || id;
  const visitOf = new Map((state.collectionAssignments || []).flatMap((a) => (a.handed_bag_ids || []).map((id) => [id, a])));
  const bagsById = new Map((state.bags || []).map((b) => [b.id, b]));
  const arrivals = /** @type {Arrival[]} */ ([]);
  /** A truck belongs to the period it reached the place in (not scanned: when it was loaded). */
  const inPeriod = (t) => t >= from && t <= now;
  for (const trip of state.trips || []) {
    const row = { trip, type: trip.type, sentAt: ms(trip.dispatched_at) };
    if (trip.type === 'Airport') {
      const starts = (trip.bag_ids || []).map((id) => bagsById.get(id)).map((b) => ms(b?.screening_started_at || b?.screened_at)).filter(Number.isFinite);
      if (!trip.bag_ids?.length) continue;
      const arrivedAt = row.sentAt + truckTiming().baseToWarehouseMinutes * M;
      if (!inPeriod(arrivedAt)) continue;
      const readyAt = starts.length ? Math.min(...starts) : NaN;
      arrivals.push({ ...row, place: (state.warehouses || []).find((w) => w.id === trip.warehouse_id)?.name || 'Warehouse', bags: trip.bag_ids.length, arrivedAt, readyAt: readyAt || null, ...verdictOf(arrivedAt, readyAt) });
      continue;
    }
    for (const stop of (trip.stops || []).filter((x) => x.loaded_count > 0)) {
      const key = place(stop.residence_id);
      const handed = (trip.bag_ids || []).map((id) => visitOf.get(id)).filter((a) => a && place(a.residence_id) === key).map((a) => ms(a.handed_at)).filter(Number.isFinite);
      const arrivedAt = stop.arrived_marked ? ms(stop.arrived_at) : NaN;
      if (!inPeriod(arrivedAt || ms(stop.loaded_at) || row.sentAt)) continue;
      const readyAt = handed.length ? Math.max(...handed) : NaN;
      arrivals.push({ ...row, place: residences.get(stop.residence_id)?.building || stop.residence_id, bags: stop.loaded_count, arrivedAt: arrivedAt || null, readyAt: readyAt || null, ...verdictOf(arrivedAt, readyAt) });
    }
  }
  arrivals.sort((a, b) => b.sentAt - a.sentAt || String(a.place).localeCompare(String(b.place)));
  const times = truckTimes(state, now);
  return {
    arrivals,
    collection: tally(arrivals.filter((a) => a.type !== 'Airport')),
    airport: tally(arrivals.filter((a) => a.type === 'Airport')),
    areas: (state.collectionAreas || []).map((area) => ({ area, drive: times.drive(area), hop: times.hop(area) })),
    shared: { airport: times.airport(), receive: times.receive(), load: times.loadRate(), screen: times.screenRate() },
  };
}

/** @param {Arrival[]} rows */
function tally(rows) {
  const n = (v) => rows.filter((r) => r.verdict === v).length;
  const judged = rows.length - n('not_recorded');
  return {
    onTime: n('on_time'), early: n('early'), late: n('late'), notRecorded: n('not_recorded'), judged,
    percent: judged ? Math.round((n('on_time') / judged) * 100) : null,
    truckWaited: rows.reduce((sum, r) => sum + Math.max(0, r.early ?? 0), 0),
    bagsWaited: rows.reduce((sum, r) => sum + Math.max(0, -(r.early ?? 0)), 0),
  };
}
