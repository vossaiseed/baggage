/** The forecast board and the outlook (docs/forecast-plan.md): the right flights, one P number, At risk before late. */
import { docsReceived } from './helpers.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import * as fl from '../../shared/services/flightService.js';
import * as mon from '../../shared/services/monitorService.js';
import { forecast, computeAlerts } from '../../shared/time/window.js';
import { flightPriorities } from '../../shared/services/checkinService.js';
import { aboutMinutes, worstOutlook } from '../../shared/services/forecastService.js';
import { listAreas } from '../../shared/services/areaService.js';
import { opsReport } from '../../shared/services/reportService.js';
import { windowBoard } from '../../shared/services/transportService.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600e3;
const at = (h) => new Date(NOW + h * H).toISOString();

let s; let OPS; let MON; let SV;
beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  docsReceived(s, NOW); // the documents rule has its own tests (airlineDocsTimeline.test.js)
  OPS = s.users.find((u) => u.id === 'OPS-001');
  MON = s.users.find((u) => u.id === 'MON-001');
  SV = s.flights.find((f) => f.code === 'SV 1821');
});
const board = () => fl.forecastBoard(s, OPS, { now: NOW });
const onBoard = (id) => board().find((r) => r.flight.id === id);
const bagsOf = (id) => s.bags.filter((b) => b.flight_id === id);

describe('which flights are on the board', () => {
  it('an imported flight (provisional cut-off 48 h ahead) is listed under "Cut-off to confirm", not ranked', () => {
    s.flights.forEach((f) => { f.cut_off_at = at(48); f.cut_off_provisional = true; });
    const sec = fl.forecastSections(s, OPS, { now: NOW });
    expect(board()).toEqual([]);
    expect(sec.toConfirm.map((r) => r.flight.code)).toEqual(s.flights.filter((f) => !['Cancelled', 'Completed'].includes(f.status)).map((f) => f.code).sort());
    expect(sec.toConfirm.every((r) => r.priorityRank === null)).toBe(true);
    expect(sec.laterCount).toBe(0);
    expect(mon.wallBoard(s, MON, { now: NOW }).toConfirm).toHaveLength(sec.toConfirm.length);
  });

  it('a flight later than 24 h with a real cut-off is only counted', () => {
    SV.cut_off_at = at(30);
    const sec = fl.forecastSections(s, OPS, { now: NOW });
    expect(sec.toConfirm).toEqual([]);
    expect(sec.laterCount).toBe(1);
    expect(onBoard(SV.id)).toBeUndefined();
  });

  it('a flight past its cut-off with bags still to move stays on the board, ranked first, and leaves once every bag is accounted for', () => {
    SV.cut_off_at = at(-10 / 60);
    bagsOf(SV.id).forEach((b) => { b.status = 'In Transit to Airport'; });
    const r = onBoard(SV.id);
    expect(r).toMatchObject({ priorityRank: 1, pastDue: true, level: 'red' });
    expect(r.outlook.word).toBe('Will miss cut-off');
    expect(fl.forecastSections(s, OPS, { now: NOW }).pastDue.map((x) => x.flight.id)).toEqual([SV.id]);
    bagsOf(SV.id).forEach((b) => { b.status = 'Loaded on Aircraft'; });
    expect(onBoard(SV.id)).toBeUndefined();
  });

  it('a past flight with no bags is not on the board', () => {
    SV.cut_off_at = at(-1);
    s.bags = s.bags.filter((b) => b.flight_id !== SV.id);
    expect(onBoard(SV.id)).toBeUndefined();
  });

  it('every screen gets the same P number: pre-v7 and withdrawn bags never count', () => {
    const flights = [{ id: 'A', cut_off_at: at(5), status: 'Scheduled' }, { id: 'B', cut_off_at: at(5), status: 'Scheduled' }];
    const bags = [makeBag({ id: 'b1', flight_id: 'A', status: 'Declared' }), { ...makeBag({ id: 'b2', flight_id: 'B', status: 'Declared' }), legacy: true },
      { ...makeBag({ id: 'b3', flight_id: 'B', status: 'Declared' }), withdrawn: true }, { ...makeBag({ id: 'b4', flight_id: 'B', status: 'Declared' }), legacy: true }];
    expect(forecast(flights, bags, NOW).map((f) => [f.id, f.bags_to_move])).toEqual([['A', 1], ['B', 0]]);
  });

  it('cancelled, completed and pre-v7 flights are never ranked', () => {
    const flights = [{ id: 'x', cut_off_at: at(3), status: 'Cancelled' }, { id: 'y', cut_off_at: at(-1), status: 'Completed' }, { id: 'z', cut_off_at: at(3), status: 'Scheduled', legacy: true }];
    expect(forecast(flights, [makeBag({ id: 'b', flight_id: 'y', status: 'Screened' })], NOW)).toEqual([]);
  });
});

describe('no false alarm during the airport run', () => {
  it('bags on the road while the truck drives raise nothing; bags not on the road when the drive should start are Behind', () => {
    const flight = { id: 'F', cut_off_at: at(1), status: 'Scheduled' };
    expect(computeAlerts(NOW, flight, [makeBag({ id: 'a', flight_id: 'F', status: 'In Transit to Airport' })])).toEqual([]);
    expect(computeAlerts(NOW, flight, [makeBag({ id: 'b', flight_id: 'F', status: 'Screened' })]).map((a) => a.stage)).toEqual(['warehouse']);
  });
});

describe('At risk: warned before a flight is late', () => {
  it('residence collection: At risk exactly when Backend → Check-in says at_risk, with why', () => {
    SV.cut_off_at = at(4.5); // collection closes in 30 min, six bags still with travelers
    const band = flightPriorities(s, { now: NOW }).find((p) => p.flight.id === SV.id).band;
    const r = onBoard(SV.id);
    expect(band).toBe('at_risk');
    expect(r.alerts).toEqual([]);
    expect(r.outlook).toMatchObject({ word: 'At risk', level: 'risk' });
    expect(r.outlook.reason).toMatch(/visit\(s\) left need about .*residence collection closes in 30 min/);
    SV.cut_off_at = at(3.9); // collection has closed: now it is late, not at risk
    expect(onBoard(SV.id).outlook.word).toBe('Behind');
  });

  it('warehouse and drive: bags at the warehouse with less time left than receiving, screening, loading and the drive need', () => {
    bagsOf(SV.id).forEach((b) => { b.status = 'Received at Warehouse'; });
    SV.cut_off_at = at(3.9); // at the airport by 3 h 24 min: screening + loading + a 2 h drive fit
    expect(onBoard(SV.id).outlook.word).toBe('On time');
    SV.cut_off_at = at(2.55); // warehouse slot still open (ends at cut-off − 2 h), but only 2 h 3 min to the red line
    const r = onBoard(SV.id);
    expect(r.alerts).toEqual([]);
    expect(r.outlook).toMatchObject({ word: 'At risk', level: 'risk' });
    expect(r.outlook.reason).toMatch(/6 bag\(s\) still need about .* at the warehouse and on the road; they must be at the airport in 2 h 3 min/);
  });

  it('On time names the stage, and nothing is stored on the flight or the bags', () => {
    SV.cut_off_at = at(10);
    expect(onBoard(SV.id).outlook).toMatchObject({ word: 'On time', level: 'green', reason: 'Residence collection' });
    expect(SV.outlook).toBeUndefined();
    expect(fl.listFlights(s, OPS, { now: NOW }).find((r) => r.flight.id === SV.id).outlook.word).toBe('On time');
  });

  it('the summary counts each outlook on the ranked board', () => {
    SV.cut_off_at = at(4.5);
    const sum = fl.forecastSections(s, OPS, { now: NOW }).summary;
    expect(sum.risk).toBe(1);
    expect(sum.red + sum.amber + sum.risk + sum.green).toBe(board().length);
  });

  it('minutes read as people say them', () => {
    expect([aboutMinutes(45), aboutMinutes(120), aboutMinutes(130), aboutMinutes(-5)]).toEqual(['45 min', '2 h', '2 h 10 min', '0 min']);
  });
});

describe('the same words on Areas and Reports', () => {
  it('a report row carries the flight\'s outlook, the same one the Forecast shows', () => {
    SV.cut_off_at = at(4.5);
    const row = opsReport(s, OPS, { now: NOW, sinceHours: 24 }).flights.find((f) => f.flight.id === SV.id);
    expect(row.outlook).toEqual(onBoard(SV.id).outlook);
    expect(row.outlook.word).toBe('At risk');
  });

  it('an area takes the worst outlook of its open flights, naming the flight', () => {
    SV.cut_off_at = at(4.5);
    const areas = listAreas(s, OPS, { now: NOW });
    const withSv = areas.filter((r) => s.collectionAssignments.some((a) => a.collection_area_id === r.area.id && a.flight_id === SV.id && ['Assigned', 'En Route', 'Arrived'].includes(a.status)));
    expect(withSv.length).toBeGreaterThan(0);
    for (const r of withSv) {
      expect(['At risk', 'Behind', 'Will miss cut-off']).toContain(r.outlook.word);
      expect(r.outlook.reason).toMatch(/^[A-Z]{2} \d+ · \d+ [A-Z][a-z]{2}: /);
    }
    SV.cut_off_at = at(10);
    expect(listAreas(s, OPS, { now: NOW }).filter((r) => withSv.some((w) => w.area.id === r.area.id)).every((r) => r.outlook.reason === '' || !r.outlook.reason.startsWith('SV 1821'))).toBe(true);
  });

  it('Transport\'s Window board shows each area the same outlook as Ops → Areas', () => {
    SV.cut_off_at = at(4.5);
    const TM = s.users.find((u) => u.id === 'TM-001');
    const ops = new Map(listAreas(s, OPS, { now: NOW }).map((r) => [r.area.id, r.outlook]));
    const rows = windowBoard(s, TM, { now: NOW });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.outlook).toEqual(ops.get(r.area.id));
    expect(rows.some((r) => r.outlook.word === 'At risk')).toBe(true);
  });

  it('worstOutlook orders red, amber, at risk, on time', () => {
    const o = (level) => ({ level, word: level });
    expect(worstOutlook([o('green'), o('risk'), o('amber')]).level).toBe('amber');
    expect(worstOutlook([o('green'), o('red')]).level).toBe('red');
    expect(worstOutlook([]).word).toBe('On time');
  });
});
