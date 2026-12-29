/**
 * The outlook of one flight: On time · At risk · Behind · Will miss cut-off (docs/forecast-plan.md §4).
 * Read only and derived on every call — nothing here is stored and nothing decides anything.
 *
 * *Behind* and *Will miss cut-off* are the time rules that already exist (`computeAlerts`: a slot has ended, or the
 * bags are not at the airport by cut-off − 30 min). *At risk* is new: nothing is late yet, but at today's pace it
 * will be.
 *   · collection — the Check-in priority (`checkinService.flightPriorities`) says `at_risk`: the very rule Backend →
 *     Check-in and the Check-in home use, so the screens cannot disagree;
 *   · warehouse + drive — the bags already past the door but not yet on the road to the airport need more minutes
 *     (receive, screen, load, drive: `truckTimes`, measured or the settings) than are left until cut-off − 30 min;
 *   · the airline's documents — from cut-off − 24 h, boarding passes or tags still missing (`docsAtRisk`). A flight
 *     matter, so an area's outlook leaves it out.
 */
import { BAG_STATUSES } from '../constants.js';
import { windowFor, stageAt, computeAlerts, countedBags } from '../time/window.js';
import { PRE_COLLECTION_ASSIGNMENT_STATUSES } from '../constants.js';
import { flightPriorities } from './checkinService.js';
import { truckTimes } from './truckTimesService.js';
import { flightLabel } from '../flight.js';
import { docsAtRisk } from './airlineDocsService.js';

const M = 60e3;
const ms = (d) => new Date(d).getTime();
const at = (status) => BAG_STATUSES.indexOf(status);

/** Worst first: the order outlooks are compared in. */
export const OUTLOOK_ORDER = Object.freeze(['red', 'amber', 'risk', 'green']);
/** The worst of several outlooks (On time when there are none). @param {any[]} list */
export function worstOutlook(list) {
  return [...list].sort((a, b) => OUTLOOK_ORDER.indexOf(a.level) - OUTLOOK_ORDER.indexOf(b.level))[0]
    || { word: 'On time', tone: 'working', level: 'green', reason: '', stage: null };
}

/**
 * One collection area's outlook: the worst of its live flights', judged on that area's own bags, the reason prefixed
 * with the flight code. Its flights are those with a collection still to do there **or** bags handed over there and
 * not yet on a truck. Ops → Areas and Transport → Window board / Dispatch all call this, so they cannot disagree.
 * @param {any} state @param {string} areaId @param {{ now: number, priorities: Map<string, any>, times: any }} ctx
 */
export function areaOutlook(state, areaId, ctx) {
  const bags = countedBags(state.bags || []).filter((b) => b.collection_area_id === areaId);
  const flightIds = new Set(areaFlightIds(state, areaId));
  const outlooks = (state.flights || []).filter((f) => flightIds.has(f.id)).map((f) => {
    const mine = bags.filter((b) => b.flight_id === f.id);
    const o = outlookFor({ flight: f, alerts: computeAlerts(ctx.now, f, mine) }, mine, { ...ctx, docs: false });
    return { ...o, flightCode: flightLabel(f), reason: o.level === 'green' ? '' : `${flightLabel(f)}: ${o.reason}` };
  });
  return worstOutlook(outlooks);
}

/**
 * The live flights an area is working for: a collection still to do there, or bags handed over there and not yet on
 * a truck. Cancelled and Completed flights are left out. `areaOutlook` and the Window board's P number both use it.
 * @param {any} state @param {string} areaId @returns {string[]}
 */
export function areaFlightIds(state, areaId) {
  const assignments = (state.collectionAssignments || []).filter((a) => a.collection_area_id === areaId);
  const handed = new Set(assignments.filter((a) => a.status === 'Handed to Transport').flatMap((a) => a.handed_bag_ids || []));
  const ids = new Set([
    ...assignments.filter((a) => PRE_COLLECTION_ASSIGNMENT_STATUSES.includes(a.status)).map((a) => a.flight_id),
    ...(state.bags || []).filter((b) => handed.has(b.id) && b.status === 'Checked-in' && !b.collection_trip_id).map((b) => b.flight_id),
  ].filter(Boolean));
  return (state.flights || []).filter((f) => ids.has(f.id) && !['Cancelled', 'Completed'].includes(f.status)).map((f) => f.id);
}

/** "45 min", "2 h", "2 h 10 min". */
export function aboutMinutes(min) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

const STAGE_WORDS = { before: 'Not started', collection: 'Residence collection', warehouse: 'Warehouse', drive: 'Airport run', after: 'At the airport' };

/**
 * What every outlook on one screen shares, worked out once: the Check-in priorities and the truck times.
 * @param {any} state @param {number} now
 */
export function outlookContext(state, now) {
  return { now, state, priorities: new Map(flightPriorities(state, { now }).map((p) => [p.flight.id, p])), times: truckTimes(state, now) };
}

/**
 * @param {{ flight: any, alerts: any[], stage?: string|null }} row a `flightService` row (its bags are the counted ones)
 * @param {any[]} bags the flight's counted bags
 * @param {{ now: number, priorities: Map<string, any>, times: any, state?: any, docs?: boolean }} ctx from `outlookContext`
 * @returns {{ word: 'On time'|'At risk'|'Behind'|'Will miss cut-off', tone: string, level: 'green'|'risk'|'amber'|'red', reason: string, stage: string|null }}
 */
export function outlookFor(row, bags, ctx) {
  const { flight: f, alerts = [] } = row;
  const stage = f.cut_off_at ? (row.stage || stageAt(ctx.now, f.cut_off_at)) : null;
  const red = alerts.find((a) => a.level === 'red');
  if (red) return { word: 'Will miss cut-off', tone: 'stop', level: 'red', reason: red.message, stage };
  const amber = alerts.find((a) => a.level === 'amber');
  if (amber) return { word: 'Behind', tone: 'warn', level: 'amber', reason: amber.message, stage };
  const onTime = { word: /** @type {const} */ ('On time'), tone: 'working', level: /** @type {const} */ ('green'), reason: stage ? STAGE_WORDS[stage] : 'No cut-off yet', stage };
  if (!f.cut_off_at || ['Cancelled', 'Completed'].includes(f.status)) return onTime;

  const p = ctx.priorities.get(f.id);
  if (p?.band === 'at_risk') {
    const left = (ms(p.closesAt) - ctx.now) / M;
    const need = Number.isFinite(p.minutesToFinish) ? `need about ${aboutMinutes(p.minutesToFinish)}` : 'have nobody to do them';
    return { word: 'At risk', tone: 'warn', level: 'risk', reason: `${p.visitsLeft} visit(s) left ${need}; residence collection closes in ${aboutMinutes(left)}`, stage };
  }

  // Bags past the door and not yet on the road to the airport: will they make cut-off − 30 min?
  const w = windowFor(f.cut_off_at);
  const pending = bags.filter((b) => at(b.status) >= at('Loaded to Collection Truck') && at(b.status) < at('In Transit to Airport'));
  const leftMin = (ms(w.redAt) - ctx.now) / M;
  if (pending.length && leftMin > 0) {
    const onTruck = pending.filter((b) => b.status === 'Loaded to Collection Truck').length;
    const unscreened = pending.filter((b) => at(b.status) < at('Screened')).length;
    const unloaded = pending.filter((b) => at(b.status) < at('Loaded to Airport Truck')).length;
    const t = ctx.times;
    const need = (onTruck ? t.receive().minutes : 0) + (unscreened ? t.screen(unscreened) : 0) + (unloaded ? t.load(unloaded) : 0) + t.airport().minutes;
    if (need > leftMin) {
      return { word: 'At risk', tone: 'warn', level: 'risk', reason: `${pending.length} bag(s) still need about ${aboutMinutes(need)} at the warehouse and on the road; they must be at the airport in ${aboutMinutes(leftMin)}`, stage };
    }
  }
  const docs = ctx.state && ctx.docs !== false ? docsAtRisk(ctx.state, f, ctx.now) : null;
  if (docs) return { word: 'At risk', tone: 'warn', level: 'risk', reason: docs.reason, stage };
  return onTime;
}
