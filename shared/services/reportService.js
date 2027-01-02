/**
 * reportService — read-only roll-ups for the Ops "Reports" screen (and the Admin/Monitor views).
 * Nothing here writes to the store.
 *
 *   opsReport      one object with every section the Reports screen shows
 *   opsOverview    what the Ops Reports page shows: now · one period · its flights (docs/reports-page-plan.md)
 *   bagLedger / exceptionLedger / scanLedger   flat rows, ready for CSV
 *   toCsv          the only CSV writer (RFC-4180 quoting)
 */
import { BAG_STATUSES, SIDE_STATUS_LIST, SIDE_STATUSES, ACCOUNTED_STATUSES, SCAN_METHODS, WINDOW } from '../constants.js';
import { assertCan, scopeFilter } from '../rbac.js';
import { computeAlerts, countedBags, windowFor, stageAt } from '../time/window.js';
import { bagGroups } from './flightService.js';
import { canBeHeld } from './bagService.js';
import { outlookContext, outlookFor } from './forecastService.js';
import { isOpenException } from './exceptionService.js';
import { reportSummary } from './transportService.js';
import { truckReport } from './truckTimesService.js';
import { voucherSummary } from './transportVoucherRecords.js';
import { riyadhDate, riyadhInstant } from '../flight.js';
import { MOVEMENT_LINES, lineOf } from './flightSummaryService.js';
import { isInStore } from './securityCheckService.js';

const ms = (d) => new Date(d).getTime();
const H = 3600e3;
const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

/** When a bag first reached a status (from its own history), or null. */
export function reachedAt(bag, status) {
  return (bag.status_history || []).find((h) => h.to === status)?.at ?? null;
}

/** Minutes a bag spent between two statuses, or null when it has not done both. */
function minutesBetween(bag, from, to) {
  const a = reachedAt(bag, from);
  const b = reachedAt(bag, to);
  return a && b ? Math.round((ms(b) - ms(a)) / 60000) : null;
}

/**
 * Everything the Reports screen shows, for one time range (default: the last 24 h).
 * @param {object} state @param {object} user
 * @param {{ now?: number|string|Date, sinceHours?: number, since?: string|number|Date, until?: string|number|Date }} [opts]
 */
export function opsReport(state, user, opts = {}) {
  assertCan(user, 'report:read');
  const now = ms(opts.now ?? Date.now());
  const since = opts.since != null ? ms(opts.since) : now - (opts.sinceHours ?? 24) * H;
  const until = opts.until != null ? ms(opts.until) : now;
  const inRange = (iso) => !!iso && ms(iso) >= since && ms(iso) <= until;

  const bags = countedBags(scopeFilter(user, 'bags', state.bags));
  const cancelled = new Set((state.flights || []).filter((f) => f.status === 'Cancelled').map((f) => f.id));
  const missing = new Set((state.trips || []).flatMap((t) => t.offload?.missing_bag_ids || []));
  const toDeliver = bags.filter((b) => !cancelled.has(b.flight_id) && !ACCOUNTED_STATUSES.includes(b.status));
  const flights = scopeFilter(user, 'flights', state.flights).filter((f) => !f.legacy);
  const assignments = scopeFilter(user, 'collectionAssignments', state.collectionAssignments);
  const exceptions = scopeFilter(user, 'exceptions', state.exceptions);
  const scans = (state.scanEvents || []).filter((s) => inRange(s.at));

  // ── flights: progress and window compliance
  const octx = outlookContext(state, ms(now));
  const flightRows = flights.map((f) => {
    const mine = bags.filter((b) => b.flight_id === f.id);
    const alerts = computeAlerts(now, f, mine);
    return {
      flight: f,
      counts: bagGroups(mine),
      toDeliver: toDeliver.filter((b) => b.flight_id === f.id).length,
      onAircraft: mine.filter((b) => b.status === 'Loaded on Aircraft').length,
      window: f.cut_off_at ? windowFor(f.cut_off_at) : null,
      stage: f.cut_off_at ? stageAt(now, f.cut_off_at) : null,
      alerts,
      level: alerts.some((a) => a.level === 'red') ? 'red' : (alerts.length ? 'amber' : 'green'),
      /** On time · At risk · Behind · Will miss cut-off — the words of the Forecast and the Flights page. */
      outlook: outlookFor({ flight: f, alerts, stage: f.cut_off_at ? stageAt(now, f.cut_off_at) : null }, mine, octx),
    };
  }).sort((a, b) => ms(a.flight.cut_off_at || 0) - ms(b.flight.cut_off_at || 0));

  // ── bags: where everything is right now, and what moved in the range
  const byStatus = Object.fromEntries([...BAG_STATUSES, ...SIDE_STATUS_LIST].map((s) => [s, bags.filter((b) => b.status === s).length]));
  const movedInRange = bags.filter((b) => (b.status_history || []).some((h) => inRange(h.at))).length;

  // ── check-in at the residence
  const byAssignmentStatus = /** @type {Record<string, number>} */ ({});
  for (const a of assignments) byAssignmentStatus[a.status] = (byAssignmentStatus[a.status] || 0) + 1;

  // ── time in the warehouse, of the bags that left it in the range
  const dwell = bags.filter((b) => inRange(reachedAt(b, 'Loaded to Airport Truck'))).map((b) => minutesBetween(b, 'Received at Warehouse', 'Loaded to Airport Truck')).filter((n) => n != null);

  // ── exceptions
  const open = exceptions.filter(isOpenException);
  const byType = /** @type {Record<string, number>} */ ({});
  for (const e of exceptions) byType[e.type] = (byType[e.type] || 0) + 1;
  const resolvedInRange = exceptions.filter((e) => inRange(e.resolved_at));

  // ── prohibited items at screening
  const checks = bags.flatMap((b) => (b.security_check ? [...(b.security_check.previous || []), b.security_check] : []));
  const itemsByType = /** @type {Record<string, number>} */ ({});
  for (const i of state.prohibitedItems || []) if (inRange(i.found_at) && i.status !== 'Recorded by mistake') itemsByType[i.type] = (itemsByType[i.type] || 0) + i.quantity;

  // ── scans
  const byMethod = Object.fromEntries(SCAN_METHODS.map((m) => [m, scans.filter((s) => s.method === m).length]));
  const byStep = /** @type {Record<string, number>} */ ({});
  for (const s of scans) byStep[s.step] = (byStep[s.step] || 0) + 1;

  return {
    range: { since: new Date(since).toISOString(), until: new Date(until).toISOString(), hours: Math.round((until - since) / H) },
    flights: flightRows,
    toDeliver,
    /** Bags that reached a status in the range. @param {string} status */
    bagsReached: (status) => bags.filter((b) => inRange(reachedAt(b, status))).length,
    totals: {
      flights: flights.length,
      flightsLive: flights.filter((f) => !['Cancelled', 'Completed'].includes(f.status)).length,
      flightsCancelled: flights.filter((f) => f.status === 'Cancelled').length,
      flightsClosed: flights.filter((f) => f.status === 'Completed').length,
      bags: bags.length,
      /** Bags of flights that are not cancelled and still have to get on an aircraft. */
      bagsToDeliver: toDeliver.length,
      /** On a truck that reached the airport, and not on it when it was unloaded. */
      bagsMissing: bags.filter((b) => b.status === 'In Transit to Airport' && missing.has(b.id)).length,
      bagsMovedInRange: movedInRange,
      travelers: (state.travelers || []).filter((t) => !t.legacy).length,
    },
    bags: { byStatus },
    checkin: {
      byStatus: byAssignmentStatus,
      collected: assignments.filter((a) => ['Collected', 'Handed to Transport'].includes(a.status)).length,
      absent: assignments.filter((a) => a.status === 'Traveler Absent').length,
      cancelled: assignments.filter((a) => a.status === 'Cancelled').length,
    },
    transport: reportSummary(state, { since, until }),
    transportVouchers: voucherSummary(state, scopeFilter(user, 'trips', state.trips), inRange),
    trucksOnTime: truckReport(state, user, { since, now: until }),
    warehouse: {
      received: bags.filter((b) => inRange(reachedAt(b, 'Received at Warehouse'))).length,
      screened: bags.filter((b) => inRange(reachedAt(b, 'Screened'))).length,
      loaded: bags.filter((b) => inRange(reachedAt(b, 'Loaded to Airport Truck'))).length,
      held: bags.filter((b) => b.status === SIDE_STATUSES.HELD).length,
      /** Collected, then the flight was cancelled: to be put on a rack. */
      toHold: bags.filter((b) => cancelled.has(b.flight_id) && canBeHeld(b)).length,
      avgDwellMin: avg(dwell),
      overTimerNow: bags.filter((b) => {
        const at = b.received_at_warehouse_at || reachedAt(b, 'Received at Warehouse');
        return at && b.status === 'Received at Warehouse' && (now - ms(at)) / 60000 > WINDOW.warehouseRedMin;
      }).length,
    },
    security: {
      bagsChecked: checks.filter((c) => inRange(c.opened_at)).length, byType: itemsByType,
      avgSetAsideMin: avg(checks.filter((c) => inRange(c.closed_at)).map((c) => Math.round((ms(c.closed_at) - ms(c.opened_at)) / 60000))),
      refused: checks.filter((c) => c.status === 'Refused' && inRange(c.closed_at)).length,
      inStore: (state.prohibitedItems || []).filter(isInStore).length,
    },
    airport: {
      receivedAtAirport: bags.filter((b) => inRange(reachedAt(b, 'Received at Airport'))).length,
      handedOver: bags.filter((b) => inRange(reachedAt(b, 'Handed to Airport Authority'))).length,
      loadedOnAircraft: bags.filter((b) => inRange(reachedAt(b, 'Loaded on Aircraft'))).length,
    },
    exceptions: {
      total: exceptions.length, open: open.length, byType,
      bySeverity: { Critical: open.filter((e) => e.severity === 'Critical').length, High: open.filter((e) => e.severity === 'High').length, Medium: open.filter((e) => e.severity === 'Medium').length, Low: open.filter((e) => e.severity === 'Low').length },
      resolvedInRange: resolvedInRange.length,
      avgResolutionMin: avg(resolvedInRange.map((e) => Math.round((ms(e.resolved_at) - ms(e.time)) / 60000))),
    },
    scans: { total: scans.length, byMethod, byStep, failed: scans.filter((s) => s.result !== 'OK').length },
  };
}

/* ───────────────────────── the Ops Reports page ───────────────────────── */

/** The periods of the page, in the order of its buttons. They are Riyadh days. */
export const REPORT_PERIODS = Object.freeze([['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['all', 'All']]);

/**
 * When a period starts and ends. `dayEnd` is the end of its last day: a flight whose cut-off is later today belongs to today.
 * @param {string} key @param {number} now @returns {{ key: string, label: string, since: number, until: number, dayEnd: number }}
 */
export function reportPeriod(key, now) {
  const today = ms(riyadhInstant(riyadhDate(now), '00:00'));
  const label = new Map(REPORT_PERIODS.map(([k, l]) => [k, l])).get(key);
  if (key === 'yesterday') return { key, label, since: today - 24 * H, until: today - 1, dayEnd: today - 1 };
  if (key === 'week') return { key, label, since: today - 6 * 24 * H, until: now, dayEnd: today + 24 * H - 1 };
  if (key === 'all') return { key, label, since: 0, until: now, dayEnd: Infinity };
  return { key: 'today', label: 'Today', since: today, until: now, dayEnd: today + 24 * H - 1 };
}

const BAG_STEPS = [['Collected', 'Checked-in'], ['At the warehouse', 'Received at Warehouse'], ['Screened', 'Screened'], ['At the airport', 'Received at Airport'], ['On the aircraft', 'Loaded on Aircraft']];

/**
 * The Ops Reports page: `now` (never follows the period), `done` (everything in it happened in the period) and `flights`
 * (a cut-off in the period, or a bag that moved in it). Read-only; built on `opsReport`, so the numbers cannot differ.
 * @param {any} state @param {any} user @param {{ period?: string, now?: number }} [opts]
 */
export function opsOverview(state, user, { period = 'today', now = Date.now() } = {}) {
  const p = reportPeriod(period, now);
  const r = opsReport(state, user, { now, since: p.since, until: p.until });
  const inPeriod = (iso) => !!iso && ms(iso) >= p.since && ms(iso) <= p.until;
  const live = (f) => !['Cancelled', 'Completed'].includes(f.status);

  const where = MOVEMENT_LINES.map((l) => ({
    key: l.key, label: l.key === 'not_travelling' ? 'Rebooked, waiting in holding' : l.label, count: r.toDeliver.filter((b) => lineOf(b) === l.key).length,
  })).filter((l) => l.count);

  const absent = scopeFilter(user, 'collectionAssignments', state.collectionAssignments).filter((a) => inPeriod(a.absent_at)).length;
  const reported = scopeFilter(user, 'exceptions', state.exceptions).filter((e) => inPeriod(e.time)).length;
  const onTime = [r.trucksOnTime.collection, r.trucksOnTime.airport].reduce((t, x) => ({ onTime: t.onTime + x.onTime, judged: t.judged + x.judged, waited: t.waited + x.bagsWaited }), { onTime: 0, judged: 0, waited: 0 });

  const moved = new Set(state.bags.filter((b) => (b.status_history || []).some((h) => inPeriod(h.at))).map((b) => b.flight_id));
  const inDays = (f) => !!f.cut_off_at && ms(f.cut_off_at) >= p.since && ms(f.cut_off_at) <= p.dayEnd;
  const flights = r.flights.filter((x) => p.key === 'all' || inDays(x.flight) || moved.has(x.flight.id))
    // still to do first, the earliest cut-off first; then the finished ones, the newest first
    .sort((a, b) => Number(live(b.flight)) - Number(live(a.flight)) || (live(a.flight) ? 1 : -1) * (ms(a.flight.cut_off_at || 0) - ms(b.flight.cut_off_at || 0)));

  return {
    period: { key: p.key, label: p.label, since: p.since || null, until: p.until },
    now: {
      flightsToWatch: r.flights.filter((x) => live(x.flight) && x.outlook.level !== 'green').length,
      bagsToDeliver: r.totals.bagsToDeliver,
      bagsMissing: r.totals.bagsMissing,
      openProblems: r.exceptions.open,
      where,
      also: [
        { label: 'bag(s) of a cancelled flight to put on a rack', n: r.warehouse.toHold, href: '#/' },
        { label: 'bag(s) in holding', n: r.warehouse.held, href: '#/' },
        { label: 'truck(s) waiting for the SGS signature', n: r.transportVouchers.sgsToSign, href: '#/reports/vouchers' },
      ].filter((x) => x.n),
    },
    done: {
      steps: BAG_STEPS.map(([label, status]) => ({ label, n: r.bagsReached(status) })),
      times: [
        { label: 'Drive to the warehouse', minutes: r.transport.avgMinutes, how: 'from leaving the last building' },
        { label: 'Time in the warehouse', minutes: r.warehouse.avgDwellMin, how: 'from arriving to being on the airport truck' },
        { label: 'Drive to the airport', minutes: r.transport.airportAvgMinutes, how: 'from leaving the warehouse' },
      ],
      trucks: { ...onTime, percent: onTime.judged ? Math.round((onTime.onTime / onTime.judged) * 100) : null },
      problems: [
        { label: 'flight(s) cancelled', n: r.flights.filter((x) => inPeriod(x.flight.cancelled_at)).length, href: '#/' },
        { label: 'traveler(s) absent', n: absent, href: '#/exceptions' },
        { label: 'bag(s) set aside at screening', n: r.security.bagsChecked, href: '#/items' },
        { label: 'bag(s) refused at screening', n: r.security.refused, href: '#/items' },
        { label: 'truck(s) or driver(s) changed', n: r.transport.reroutes, href: '#/reports/flights' },
        { label: 'problem(s) reported', n: reported, href: '#/exceptions' },
        { label: 'problem(s) solved', n: r.exceptions.resolvedInRange, href: '#/exceptions' },
      ].filter((x) => x.n),
    },
    flights: flights.map(({ flight, counts, toDeliver, onAircraft, outlook }) => ({ flight, bags: counts.total, toDeliver, onAircraft, outlook })),
  };
}

/* ───────────────────────── flat rows for CSV ───────────────────────── */

/** @param {object} state @param {object} user @param {{ flightId?: string }} [filters] */
export function bagLedger(state, user, filters = {}) {
  assertCan(user, 'report:read');
  return countedBags(scopeFilter(user, 'bags', state.bags)) // the same bags as the page
    .filter((b) => (filters.flightId ? b.flight_id === filters.flightId : true))
    .map((b) => {
      const t = (state.travelers || []).find((x) => x.id === b.traveler_id) || null;
      const f = (state.flights || []).find((x) => x.id === b.flight_id) || null;
      return {
        bag_id: b.id, airline_tag_no: b.airline_tag_no || '', status: b.status,
        traveler: t?.name || '', nusuk_id: t?.nusuk_id || '', flight: f?.code || '', flight_date: f?.flight_date || '', flight_status: f?.status || '',
        area: b.collection_area_id || '', weight_kg: b.weight_kg ?? '', extra: b.extra ? 'yes' : 'no',
        checked_in_at: reachedAt(b, 'Checked-in') || '', received_at_warehouse_at: reachedAt(b, 'Received at Warehouse') || '',
        screened_at: reachedAt(b, 'Screened') || '', received_at_airport_at: reachedAt(b, 'Received at Airport') || '',
        loaded_on_aircraft_at: reachedAt(b, 'Loaded on Aircraft') || '', updated_at: b.updated_at || '',
      };
    })
    .sort((a, b) => a.bag_id.localeCompare(b.bag_id));
}

/** @param {object} state @param {object} user */
export function exceptionLedger(state, user) {
  assertCan(user, 'report:read');
  return scopeFilter(user, 'exceptions', state.exceptions).map((e) => ({
    id: e.id, type: e.type, severity: e.severity, status: e.status, raised_at: e.time,
    raised_by: e.raised_by || '', owner: e.owner || e.owner_team || '', bag_id: e.bag_id || '',
    flight_id: e.flight_id || '', area_id: e.area_id || '', value: e.value || '', notes: e.notes || '',
    resolution: e.resolution || '', resolved_at: e.resolved_at || '', closed_at: e.closed_at || '',
  })).sort((a, b) => a.id.localeCompare(b.id));
}

/** @param {object} state @param {object} user @param {{ since?: string|number|Date, until?: string|number|Date }} [filters] */
export function scanLedger(state, user, filters = {}) {
  assertCan(user, 'report:read');
  const since = filters.since != null ? ms(filters.since) : 0;
  const until = filters.until != null ? ms(filters.until) : Infinity;
  return (state.scanEvents || []).filter((s) => ms(s.at) >= since && ms(s.at) <= until).map((s) => ({
    id: s.id, at: s.at, step: s.step, method: s.method, symbology: s.symbology || '', result: s.result,
    raw_value: s.raw_value, user_id: s.user_id || '', bag_id: s.bag_id || '', flight_id: s.flight_id || '', device_id: s.device_id || '',
  }));
}

/**
 * RFC-4180 CSV. `columns` keeps the order and the header names.
 * @param {string[]} columns @param {Record<string, any>[]} rows @returns {string}
 */
export function toCsv(columns, rows) {
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(','), ...(rows || []).map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n');
}
