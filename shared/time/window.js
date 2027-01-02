/**
 * 12-hour window + 24-hour forecast rules (pure functions; pass `now` in).
 *
 *   cut-off −12h ─ collection 8h ─ −4h ─ warehouse 2h ─ −2h ─ drive 2h ─ cut-off
 */
import { WINDOW, BAG_STATUSES, ACCOUNTED_STATUSES, SIDE_STATUSES } from '../constants.js';

const H = 3600e3;
const M = 60e3;
const ms = (d) => new Date(d).getTime();
const iso = (n) => new Date(n).toISOString();

/**
 * @param {string|Date} cutOffAt
 * @returns {{ cutOff:string, start:string, collection:{start:string,end:string}, warehouse:{start:string,end:string}, drive:{start:string,end:string}, redAt:string }}
 */
export function windowFor(cutOffAt) {
  const c = ms(cutOffAt);
  const start = c - WINDOW.totalHours * H;
  const colEnd = start + WINDOW.collectionHours * H;
  const whEnd = colEnd + WINDOW.warehouseHours * H;
  return {
    cutOff: iso(c), start: iso(start),
    collection: { start: iso(start), end: iso(colEnd) },
    warehouse: { start: iso(colEnd), end: iso(whEnd) },
    drive: { start: iso(whEnd), end: iso(c) },
    redAt: iso(c - WINDOW.redBeforeCutoffMin * M),
  };
}

/** @returns {'before'|'collection'|'warehouse'|'drive'|'after'} */
export function stageAt(now, cutOffAt) {
  const w = windowFor(cutOffAt);
  const t = ms(now);
  if (t < ms(w.start)) return 'before';
  if (t < ms(w.collection.end)) return 'collection';
  if (t < ms(w.warehouse.end)) return 'warehouse';
  if (t < ms(w.cutOff)) return 'drive';
  return 'after';
}

/**
 * Can a residence still be visited? Collection has no booked time: it is open until the 8 h collection window ends
 * (cut-off − 4 h), worked out from the flight's cut-off every time it is asked, so a corrected cut-off applies at once.
 * @param {string|Date} cutOffAt @param {Date|string|number} now
 */
export function collectionOpen(cutOffAt, now) {
  return ms(now) < ms(windowFor(cutOffAt).collection.end);
}

/** Bags not yet accounted for / not yet past a given status. */
function stillToMove(bags) {
  return bags.filter((b) => !b.withdrawn && !ACCOUNTED_STATUSES.includes(b.status)).length;
}

/** The bags every count uses: no pre-v7 (`legacy`) bag and no bag left with the traveler at the door (`withdrawn`). */
export const countedBags = (bags) => (bags || []).filter((b) => !b.legacy && !b.withdrawn);

/**
 * The ranked forecast list (docs/forecast-plan.md §3), the one source of every P number:
 *   1. flights **past their cut-off** that still have bags not accounted for — most urgent, ranked first;
 *   2. flights with a cut-off in the next 24 h.
 * Cancelled, completed and pre-v7 flights never appear. Inside each part: earliest cut-off first; tie → more bags
 * still to move; then id (stable). The bags are counted the same way for every caller (`countedBags`).
 * `pastDue: false` gives the old list (next 24 h only).
 * @param {object[]} flights @param {object[]} bags @param {Date|string|number} now @param {{ pastDue?: boolean }} [opts]
 * @returns {object[]} flights with `priority_rank` (1 = most urgent), `bags_to_move` and `past_due`
 */
export function forecast(flights, bags, now, { pastDue = true } = {}) {
  const t = ms(now);
  const toMove = new Map();
  for (const b of countedBags(bags)) {
    if (!toMove.has(b.flight_id)) toMove.set(b.flight_id, []);
    toMove.get(b.flight_id).push(b);
  }
  const order = (a, b) => ms(a.cut_off_at) - ms(b.cut_off_at) || b.bags_to_move - a.bags_to_move || String(a.id).localeCompare(String(b.id));
  const live = (flights || []).filter((f) => f.cut_off_at && !f.legacy && !['Cancelled', 'Completed'].includes(f.status))
    .map((f) => ({ ...f, bags_to_move: stillToMove(toMove.get(f.id) || []) }));
  const late = pastDue ? live.filter((f) => ms(f.cut_off_at) <= t && f.bags_to_move > 0).map((f) => ({ ...f, past_due: true })).sort(order) : [];
  const next = live.filter((f) => ms(f.cut_off_at) > t && ms(f.cut_off_at) <= t + WINDOW.forecastHours * H).map((f) => ({ ...f, past_due: false })).sort(order);
  return [...late, ...next].map((f, i) => ({ ...f, priority_rank: i + 1 }));
}

/**
 * Stage deadlines: by the end of each stage, bags must have reached a status.
 * Amber = a stage is past its slot. Red = bags not at the airport by cut-off − 30 min.
 * @param {Date|string|number} now @param {object} flight @param {object[]} bags
 * @returns {{level:string, stage:string, count:number, message:string}[]}
 */
export function computeAlerts(now, flight, bags) {
  if (!flight?.cut_off_at || ['Cancelled', 'Completed'].includes(flight.status)) return [];
  const t = ms(now);
  const w = windowFor(flight.cut_off_at);
  const live = (bags || []).filter((b) => b.flight_id === flight.id && !b.withdrawn && !ACCOUNTED_STATUSES.includes(b.status) && (BAG_STATUSES.includes(b.status) || b.status === SIDE_STATUSES.REBOOKED));
  /** Rebooked and still on its rack: it is late for the truck and the airport, but nobody has to collect it. */
  const onRack = (b) => b.status === SIDE_STATUSES.REBOOKED || (b.status === 'Tag Assigned' && !!b.held_from_status);
  const below = (status, stage) => live.filter((b) => !(stage === 'collection' && onRack(b)) && BAG_STATUSES.indexOf(b.status) < BAG_STATUSES.indexOf(status)).length;
  const out = [];
  const rules = [
    { stage: 'collection', at: w.collection.end, needs: 'Loaded to Collection Truck', label: 'Residence collection is past its 8 h slot' },
    { stage: 'warehouse', at: w.warehouse.end, needs: 'In Transit to Airport', label: 'Warehouse stage is past its 2 h slot' },
  ];
  for (const r of rules) {
    if (t > ms(r.at)) {
      const n = below(r.needs, r.stage);
      if (n > 0) out.push({ level: 'amber', stage: r.stage, count: n, message: `${r.label} — ${n} bag(s) behind` });
    }
  }
  // No amber for the airport run itself: bags on the road during the drive slot is the normal case. A truck late for
  // the drive is caught by the warehouse amber (bags not on the road when the slot starts) and by red (docs/forecast-plan.md §4).
  if (t >= ms(w.redAt)) {
    const n = below('Received at Airport');
    if (n > 0) out.push({ level: 'red', stage: 'airport', count: n, message: `${n} bag(s) not at the airport by cut-off − ${WINDOW.redBeforeCutoffMin} min` });
  }
  return out;
}

/** The order the bands are worked in. `done` is always last and never numbered. */
export const COLLECTION_BANDS = Object.freeze(['overdue', 'at_risk', 'open', 'upcoming', 'done']);

/**
 * Which flight's residence collections come first — the one rule behind Backend → Check-in and the Check-in Staff
 * home. (The 24 h `forecast` above ranks flights for every other role and is not used here: it forgets a flight the
 * moment its cut-off passes, which is when an unfinished collection matters most.)
 *
 *   overdue   work left and collection has closed (cut-off − 4 h)
 *   at_risk   collection is open, but the visits left need more time than there is
 *   open      from cut-off − 12 h, on schedule
 *   upcoming  before that (or no cut-off yet)
 *   done      nothing left to visit or hand over
 *
 * Inside a band: earliest cut-off, most visits left, flight code. Every flight with work left gets a number.
 *
 * Time needed is worked out for all areas together (`shareAreas`), so the order of the areas changes nothing. A collector shared by two flights is
 * given to the earlier cut-off first, so the later flight is not shown as safe when nobody is free for it. A flight
 * past its cut-off takes nobody's time: those visits cannot make the flight. Visits Ops gave to one person (`staffId`)
 * take only that person's time, even when a colleague is free; `heldBy` = who cannot finish theirs in time, and their minutes.
 *
 * @param {{ flight: any, visits: { areaId: string|null, count: number, staffId?: string|null }[], pending: number }[]} rows
 *   `visits` still to make, per area; `pending` = visits left + bags checked in but not handed over
 * @param {{ id: string, areaId: string|null }[]} collectors active collectors; `areaId: null` works every area
 * @param {{ now: Date|string|number, minutesPerVisit: number }} opts
 */
export function collectionPriority(rows, collectors, { now, minutesPerVisit }) {
  const t = ms(now);
  const busy = new Map(collectors.map((c) => [c.id, 0])); // minutes from now already promised to more urgent flights
  const code = (r) => String(r.flight.code || r.flight.id);
  const cut = (r) => (r.flight.cut_off_at ? ms(r.flight.cut_off_at) : Infinity);
  const left = (r) => r.visits.reduce((n, v) => n + v.count, 0);
  const byUrgency = (a, b) => (cut(a) === cut(b) ? 0 : cut(a) - cut(b)) || left(b) - left(a) || code(a).localeCompare(code(b));

  const out = [...rows].sort(byUrgency).map((r) => {
    const w = r.flight.cut_off_at ? windowFor(r.flight.cut_off_at) : null;
    const closesAt = w ? w.collection.end : null;
    const minutesLeft = closesAt ? (ms(closesAt) - t) / M : Infinity;
    const team = new Set();
    const alone = new Map(); // each person's minutes if this were the only flight
    let heldBy = null;
    let finish = 0; // minutes from now until the last visit is done; Infinity when an area has nobody
    if (cut(r) > t) {
      const todo = r.visits.filter((x) => x.count > 0);
      for (const v of todo.filter((x) => x.staffId)) {
        team.add(v.staffId);
        const done = (busy.get(v.staffId) || 0) + v.count * minutesPerVisit;
        busy.set(v.staffId, done);
        alone.set(v.staffId, (alone.get(v.staffId) || 0) + v.count * minutesPerVisit);
        if (done > minutesLeft && done > (heldBy?.minutes || 0)) heldBy = { id: v.staffId, minutes: done };
        finish = Math.max(finish, done);
      }
      const open = new Map();
      for (const v of todo.filter((x) => !x.staffId)) open.set(v.areaId, (open.get(v.areaId) || 0) + v.count * minutesPerVisit);
      for (const c of collectors) if (open.size && (c.areaId === null || open.has(c.areaId))) team.add(c.id);
      finish = Math.max(finish, shareAreas(busy, open, collectors));
      shareAreas(alone, open, collectors);
    }
    const visitsLeft = left(r);
    const needed = Number.isFinite(finish) ? Math.max(0, ...alone.values()) : team.size ? (visitsLeft * minutesPerVisit) / team.size : 0;
    let band = 'upcoming';
    if (r.pending <= 0) band = 'done';
    else if (minutesLeft <= 0) band = 'overdue';
    else if (w && t >= ms(w.start)) band = finish > minutesLeft ? 'at_risk' : 'open';
    return {
      ...r, band, visitsLeft, closesAt, opensAt: w ? w.start : null,
      collectors: team.size,
      minutesNeeded: needed,
      minutesToFinish: finish,
      waitsForOthers: Number.isFinite(finish) && team.size > 0 && finish > needed + 1,
      heldBy: band === 'at_risk' ? heldBy : null,
    };
  });
  let n = 0;
  return out
    .sort((a, b) => COLLECTION_BANDS.indexOf(a.band) - COLLECTION_BANDS.indexOf(b.band) || byUrgency(a, b))
    .map((r) => ({ ...r, priority: r.band === 'done' ? null : (n += 1) }));
}

/**
 * Share the open work of several areas so that the last visit is done as early as possible: each area's own people
 * first, and whoever works everywhere takes what they cannot finish by then.
 * @param {Map<string, number>} busy changed @param {Map<string|null, number>} open minutes of work per area
 * @returns {number} minutes until all of it is done; Infinity when an area has nobody
 */
function shareAreas(busy, open, collectors) {
  const at = (id) => busy.get(id) || 0;
  const everywhere = collectors.filter((c) => c.areaId === null).map((c) => c.id);
  const areas = [...open].map(([areaId, work]) => ({ work, own: collectors.filter((c) => c.areaId !== null && c.areaId === areaId).map((c) => c.id) }));
  const able = areas.filter((a) => a.own.length || everywhere.length);
  if (!able.length) return areas.length ? Infinity : 0;
  const room = (ids, t) => ids.reduce((n, id) => n + Math.max(0, t - at(id)), 0);
  const over = (a, t) => Math.max(0, a.work - room(a.own, t));
  const missing = (t) => able.reduce((n, a) => n + over(a, t), 0) - room(everywhere, t);
  // `missing` falls in straight lines between these times; the answer is where it reaches zero.
  const ownDone = able.map((a) => shareWork(new Map(busy), a.own, a.work));
  const times = [...new Set([0, ...everywhere.map(at), ...able.flatMap((a) => a.own.map(at)), ...ownDone.filter(Number.isFinite)])].sort((x, y) => x - y);
  let t = times.filter((x) => missing(x) > 1e-6).at(-1) ?? 0;
  const helping = everywhere.filter((id) => at(id) <= t).length + able.reduce((n, a) => n + (over(a, t) > 1e-6 ? a.own.filter((id) => at(id) <= t).length : 0), 0);
  if (helping) t += Math.max(0, missing(t)) / helping;
  const rest = able.reduce((n, a) => n + over(a, t), 0);
  const done = able.map((a) => (a.own.length ? shareWork(busy, a.own, Math.min(a.work, room(a.own, t))) : 0));
  if (rest > 1e-6) done.push(shareWork(busy, everywhere, rest));
  return able.length < areas.length ? Infinity : Math.max(...done);
}

/** Give `work` minutes to these people, evening out who finishes when. @returns {number} minutes until it is done */
function shareWork(busy, ids, work) {
  if (!ids.length) return Infinity;
  const at = ids.map((id) => busy.get(id) || 0).sort((a, b) => a - b);
  let level = at[0];
  let rest = work;
  for (let i = 0; i < at.length; i++) {
    const next = at[i + 1] ?? Infinity;
    const room = (next - level) * (i + 1);
    if (rest <= room) { level += rest / (i + 1); break; }
    rest -= room;
    level = next;
  }
  for (const id of ids) busy.set(id, Math.max(busy.get(id) || 0, level));
  return level;
}
