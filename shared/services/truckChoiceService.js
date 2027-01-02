/**
 * truckChoiceService — which truck and driver to send. Read-only: it suggests, the Transport Manager sends
 * (transportService.dispatchCollectionTrip / dispatchAirportTrip). Worked out again each time it is asked.
 *
 *   truckPlan   for every building and warehouse waiting for a truck, in the order the trucks must leave
 *   planRun     for the buildings the Manager ticked: the visiting order, the truck, and whether two would be better
 *
 * A truck is only free when it is empty AND back: after an airport run the return drive counts too.
 */
import { truckTiming } from '../time/truckTiming.js';
import { truckTimes } from './truckTimesService.js';
import { dispatchableStops, freeTrucks, inboundTrips, truckHolds, truckShares } from './transportService.js';
import { airportPlan, buildingKey, collectionPlan, sendPlan, tripTimes } from './truckTimingService.js';

const M = 60e3;
const ms = (d) => new Date(d).getTime();

/** When a trip gives its truck back, empty and at the warehouse; a time that has passed is taken as "now". */
function backAt(state, trip, now, plan, shares, times) {
  const drive = times.airport().minutes * M;
  if (trip.type === 'Collection') return Math.max(tripTimes(state, trip, now, plan, shares, times).warehouseAt + times.receive().minutes * M, now);
  if (trip.offload?.completed_at) return ms(trip.offload.completed_at) + drive;
  if (trip.status === 'Arrived') return now + drive;
  if (trip.status === 'En Route') return Math.max(ms(trip.departed_at) + drive, now) + drive;
  const leaves = trip.status === 'Loaded' ? now : airportPlan(state, trip.warehouse_id, now, plan, shares)?.leavesAt ?? now;
  return leaves + 2 * drive;
}

/**
 * Every truck and driver on duty with the time it can leave again.
 * @returns {{ trucks: { truck: any, at: number }[], drivers: { driver: any, at: number }[] }}
 */
export function fleetTimes(state, now, plan = collectionPlan(state, now), shares = truckShares(state, now), times = truckTimes(state, now)) {
  const truckAt = new Map(); const driverAt = new Map();
  const later = (map, id, at) => map.set(id, Math.max(map.get(id) ?? now, at));
  const full = new Set(state.warehouses.flatMap((w) => inboundTrips(state, w.id)));
  for (const trip of state.trips) {
    const out = trip.type === 'Collection' ? full.has(trip)
      : ['Dispatched', 'Loaded', 'En Route', 'Arrived'].includes(trip.status);
    if (!out) continue;
    const at = backAt(state, trip, now, plan, shares, times);
    if (at <= now && trip.offload?.completed_at) continue;
    later(truckAt, trip.truck_id, at);
    // At the gate the driver is free while the warehouse still unloads the truck.
    if (!(trip.type === 'Collection' && trip.status === 'Arrived')) later(driverAt, trip.driver_id, at);
  }
  const usable = (row, map) => row.status === 'Available' || (row.status === 'Busy' && map.has(row.id));
  return {
    trucks: state.trucks.filter((t) => usable(t, truckAt)).map((truck) => ({ truck, at: truckAt.get(truck.id) ?? now })),
    drivers: state.drivers.filter((d) => usable(d, driverAt)).map((driver) => ({ driver, at: driverAt.get(driver.id) ?? now })),
  };
}

const byId = (a, b) => String(a.id).localeCompare(String(b.id));

/**
 * The smallest truck that takes them all, so the big ones stay free for the big buildings; else the one that takes most.
 * @param {any[]} trucks @param {number} bags
 */
export function bestTruck(trucks, bags) {
  const smallest = (a, b) => a.capacity_bags - b.capacity_bags || byId(a, b);
  return [...trucks].sort(smallest).find((t) => truckHolds(t) >= bags) || [...trucks].sort((a, b) => truckHolds(b) - truckHolds(a) || smallest(a, b))[0] || null;
}
/** The driver who last drove it, else the first one free. */
const bestDriver = (drivers, truck) => drivers.find((d) => d.truck_id === truck?.id) || [...drivers].sort(byId)[0] || null;

/**
 * One suggestion per waiting building (key: `buildingKey`) and per warehouse waiting for its airport truck (key: the
 * warehouse id). Worked through in the order the trucks must leave, so one truck is never suggested for two places
 * at the same time, and a truck that will be back in time counts.
 *   `picks`  the truck(s) and driver(s); more than one when the bags do not fit on one. `free` = can leave now
 *   `short`  bags no truck is there for in time; `next` = the first truck and driver that will be, or null
 * @returns {Map<string, { bags: number, leaveAt: number, picks: { truck: any, driver: any, at: number, free: boolean }[], short: number,
 *   next: { truck: any, at: number }|null }>}
 */
export function truckPlan(state, user, now) {
  const visits = collectionPlan(state, now);
  const shares = truckShares(state, now);
  const times = truckTimes(state, now);
  const { trucks, drivers } = fleetTimes(state, now, visits, shares, times);
  const send = sendPlan(state, now, visits);
  const canGo = new Set(freeTrucks(state));
  // Free this minute. A truck that is overdue counts as "back now" but is not here to be sent.
  const ready = (x) => x.at <= now && (x.truck ? canGo.has(x.truck) : x.driver.status === 'Available');
  const jobs = /** @type {any[]} */ ([]);
  for (const stop of dispatchableStops(state, user, { now })) {
    const key = buildingKey(stop.residence);
    const row = send.get(key);
    if (!row || row.readyAt === null || !stop.bags.toSend) continue;
    const drive = times.drive(stop.area).minutes * M;
    const doneAt = (from, bags) => Math.max(from + drive, row.readyAt) + times.load(bags) * M + drive + times.receive().minutes * M;
    jobs.push({ key, bags: stop.bags.toSend, from: row.from, to: row.to, rank: stop.priorityRank, doneAt });
  }
  for (const w of state.warehouses) {
    const p = airportPlan(state, w.id, now, visits, shares);
    if (p && !p.truck) jobs.push({ key: w.id, bags: p.bags, from: p.from, to: p.to, rank: 0, one: true, doneAt: (from) => Math.max(p.leavesAt, from) + 2 * times.airport().minutes * M });
  }
  jobs.sort((a, b) => a.from - b.from || a.rank - b.rank || String(a.key).localeCompare(String(b.key)));

  const plan = new Map();
  for (const job of jobs) {
    const leaveAt = Math.max(job.from, now);
    const latest = Math.max(job.to, now);
    const picks = [];
    let short = job.bags;
    while (short > 0 && !(job.one && picks.length)) { // one airport truck at a warehouse at a time
      const inTime = trucks.filter((x) => x.at <= latest);
      const driversInTime = drivers.filter((x) => x.at <= latest);
      const here = bestTruck(inTime.filter(ready).map((x) => x.truck), short);
      const truck = here && truckHolds(here) >= short ? here : bestTruck(inTime.map((x) => x.truck), short);
      const driver = truck && (bestDriver(driversInTime.filter(ready).map((x) => x.driver), truck) || bestDriver(driversInTime.map((x) => x.driver), truck));
      if (!truck || !driver) break;
      const a = trucks.find((x) => x.truck === truck); const b = drivers.find((x) => x.driver === driver);
      const at = Math.max(a.at, b.at);
      const takes = Math.min(short, truckHolds(truck));
      picks.push({ truck, driver, at, free: ready(a) && ready(b) });
      a.at = job.doneAt(Math.max(at, leaveAt), takes); b.at = a.at;
      short -= takes;
    }
    const soon = [...trucks].sort((a, b) => a.at - b.at || byId(a.truck, b.truck))[0];
    const who = [...drivers].sort((a, b) => a.at - b.at)[0];
    plan.set(job.key, { bags: job.bags, leaveAt, picks, short, next: soon && who ? { truck: soon.truck, at: Math.max(soon.at, who.at) } : null });
  }
  return plan;
}

/**
 * The buildings ticked for ONE truck: visited in the order their bags are ready. Bags that would wait more than 15
 * minutes longer than with a truck of their own are named in `better`, so a second truck can be sent there.
 * @param {any} state @param {any} user @param {string[]} residenceIds @param {number} now
 * @returns {{ residenceIds: string[], bags: number, stops: { name: string, bags: number, eta: number, extraWait: number }[], truck: any, driver: any, better: { name: string, minutes: number }[] }}
 */
export function planRun(state, user, residenceIds, now) {
  const send = sendPlan(state, now);
  const rows = dispatchableStops(state, user, { now }).filter((r) => r.residenceIds.some((id) => residenceIds.includes(id)))
    .map((r) => ({ r, send: send.get(buildingKey(r.residence)) }))
    .sort((a, b) => (a.send?.readyAt ?? Infinity) - (b.send?.readyAt ?? Infinity) || a.r.priorityRank - b.r.priorityRank);
  const bags = rows.reduce((n, x) => n + x.r.bags.toSend, 0);
  const area = rows[0]?.r.area;
  const times = truckTimes(state, now);
  const direct = now + times.drive(area).minutes * M; // it leaves when the Manager taps
  let next = direct;
  const stops = rows.map(({ r, send: s }) => {
    const readyAt = s?.readyAt ?? now;
    const eta = next;
    next = Math.max(eta, readyAt) + times.load(r.bags.toSend) * M + times.hop(area).minutes * M;
    return { name: r.residence.building, bags: r.bags.toSend, eta, extraWait: Math.max(0, Math.round((eta - Math.max(readyAt, direct)) / M)) };
  });
  const fleet = fleetTimes(state, now);
  const here = (x) => x.at <= now;
  const can = new Set(freeTrucks(state));
  // One building: what the whole plan keeps for it. Several: the best fit of what is free.
  const own = rows.length === 1 ? truckPlan(state, user, now).get(buildingKey(rows[0].r.residence))?.picks[0] : null;
  const truck = own?.free ? own.truck : bestTruck(fleet.trucks.filter((x) => here(x) && can.has(x.truck)).map((x) => x.truck), bags);
  const driver = own?.free ? own.driver : bestDriver(fleet.drivers.filter((x) => here(x) && x.driver.status === 'Available').map((x) => x.driver), truck);
  return {
    residenceIds: rows.map((x) => x.r.residence.id), bags, stops, truck, driver,
    better: stops.filter((x) => x.extraWait > truckTiming().earlyMax).map((x) => ({ name: x.name, minutes: x.extraWait })),
  };
}
