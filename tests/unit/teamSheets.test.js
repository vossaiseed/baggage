/** The team schedule of a day and the information sheet of a flight (docs/printed-documents-plan.md §13). */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { makeBag, makeFlight, makeTrip } from '../../shared/models.js';
import { PermissionError } from '../../shared/rbac.js';
import { collectionDays, flightSheet, teamSchedule } from '../../shared/services/teamSheetService.js';
import { flightSheetHtml, hoursText, teamScheduleHtml } from '../../shared/ui/teamSheetPrint.js';

const NOW = Date.parse('2026-06-18T06:00:00Z');
let s; let OPS;
const person = (id, flight, building, extra = {}) => {
  s.residences.push({ id: `R-${id}`, building, district: 'Aziziyah', collection_area_id: 'AREA-AZIZIYAH' });
  s.travelers.push({ id, name: id, passport: `P-${id}`, flight_id: flight, residence_id: `R-${id}`, ...extra });
};
const teams = (date) => teamSchedule(s, OPS, date).teams.map((t) => [t.no, t.flight.code, t.building, t.pax]);

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  OPS = s.users.find((u) => u.id === 'OPS-001');
  const flight = (id, code, cut, extra) => s.flights.push(makeFlight({ id, code, airline_code: code.slice(0, 2), flight_date: '2026-06-20', cut_off_at: cut, departure_at: '2026-06-19T23:00:00Z', airport_id: 'JED', route: 'JED → CGK', ...extra }));
  flight('NIGHT', 'SV 1', '2026-06-19T19:00:00Z'); // leaves 20 Jun 02:00 Riyadh, collected on the 19th from 10:00
  flight('DAY', 'GA 2', '2026-06-20T15:00:00Z');
  flight('OFF', 'PK 3', '2026-06-19T19:00:00Z', { status: 'Cancelled' });
  person('A', 'NIGHT', 'Tower 10'); person('B', 'NIGHT', 'Tower 2'); person('C', 'NIGHT', 'tower-2'); person('D', 'NIGHT', null);
  person('E', 'DAY', 'Safa'); person('F', 'OFF', 'Safa');
});

describe('the team schedule', () => {
  it('goes by the day collection opens, not the flight date, and leaves cancelled flights out', () => {
    expect(collectionDays(s, OPS, { now: NOW })).toEqual({ days: [{ date: '2026-06-19', flights: 1 }, { date: '2026-06-20', flights: 1 }], start: '2026-06-19' });
    expect(teams('2026-06-20')).toEqual([[1, 'GA 2', 'Safa', 1]]);
  });

  it('makes one team per building, numbers in order, and names what is missing', () => {
    expect(teams('2026-06-19')).toEqual([[1, 'SV 1', 'Tower 2', 2], [2, 'SV 1', 'Tower 10', 1]]);
    s.flights[0].cut_off_provisional = true; s.flights[0].departure_at = null;
    expect(teamSchedule(s, OPS, '2026-06-19').missing.map((m) => m.what)).toEqual(['departure time', 'confirmed cut-off', 'address of some passengers']);
  });

  it('sends no team to someone rebooked here after their check-in, and still lists those collected for this flight', () => {
    s.collectionAssignments.push({ id: 'X1', traveler_id: 'A', flight_id: 'OFF', collected_at: 'x', status: 'Handed to Transport' }, { id: 'X2', traveler_id: 'B', flight_id: 'NIGHT', collected_at: 'x', status: 'Collected' });
    expect(teams('2026-06-19')).toEqual([[1, 'SV 1', 'Tower 2', 2]]);
  });

  it('prints a block per team with the warehouse to bring the bags to, and escapes names', () => {
    s.residences[0].building = '<i>x</i>';
    const html = teamScheduleHtml(teamSchedule(s, OPS, '2026-06-19'), NOW);
    expect(html.match(/<section/g)).toHaveLength(2);
    expect(html).toContain('Group No. 01');
    expect(html).toContain('direct to Check In Central Warehouse');
    expect(html).toContain('&lt;i&gt;');
    expect(hoursText('2026-06-19T17:00:00Z', '2026-06-20T01:00:00Z')).toBe('19 Jun 20:00 – 20 Jun 04:00');
  });
});

describe('the staff Ops assigned', () => {
  const visit = (who, flight, staff, extra = {}) => s.collectionAssignments.push({ id: `V-${who}`, traveler_id: who, flight_id: flight, residence_id: `R-${who}`, collection_area_id: 'AREA-AZIZIYAH', status: 'Assigned', assigned_staff_id: staff, ...extra });
  const staff = () => teamSchedule(s, OPS, '2026-06-19').teams.map((t) => [t.building, t.staff, t.unassigned]);
  const last = (html) => html.match(/<td>([^<]*(?:<br>[^<]*)*)<\/td><\/tr><\/tbody>/)[1];
  beforeEach(() => {
    for (const [id, name] of [['Y', 'Yusuf'], ['Z', 'Zaid <b>']]) s.users.push({ ...s.users.find((u) => u.id === 'CHK-001'), id, name });
  });

  it('are named on their own building, once each, and nobody is made up', () => {
    visit('A', 'NIGHT', null, { check_in_staff_id: 'CHK-001' }); visit('B', 'NIGHT', 'Z'); visit('C', 'NIGHT', 'Y');
    expect(staff()).toEqual([['Tower 2', ['Yusuf', 'Zaid <b>'], 0], ['Tower 10', [], 1]]);
    const html = teamScheduleHtml(teamSchedule(s, OPS, '2026-06-19'), NOW);
    expect(html.split('<section').slice(1).map(last)).toEqual(['Yusuf<br>Zaid &lt;b&gt;', '']);
  });

  it('follow whoever really went, and leave out cancelled visits and disabled people', () => {
    visit('A', 'NIGHT', 'Y', { status: 'Collected', check_in_staff_id: 'Z' }); visit('B', 'NIGHT', 'Y', { status: 'Cancelled' }); visit('C', 'NIGHT', 'Y');
    s.users.find((u) => u.id === 'Y').status = 'Disabled';
    expect(staff()).toEqual([['Tower 2', [], 1], ['Tower 10', ['Zaid <b>'], 0]]);
  });

  it('fill the lines of the information sheet; a third name shares the last line', () => {
    const names = () => flightSheetHtml(flightSheet(s, OPS, 'NIGHT'), NOW).split('Staff names')[1].split('<h2>')[0];
    expect(names()).not.toContain('Yusuf');
    visit('A', 'NIGHT', 'Y'); visit('B', 'NIGHT', 'Z'); visit('D', 'NIGHT', 'CHK-001');
    for (const n of ['Yusuf', 'Zaid &lt;b&gt;', s.users.find((u) => u.id === 'CHK-001').name]) expect(names()).toContain(n);
  });
});

describe('the flight information sheet', () => {
  const trip = (id, extra) => s.trips.push(makeTrip({ id, type: 'Collection', status: 'Dispatched', driver_id: 'DRV-001', truck_id: 'TRK-001', dispatched_at: `2026-06-19T0${id.length}:00:00Z`, ...extra }));

  it('has the hotels, the duty manager and the remark, and no more than is known', () => {
    Object.assign(s.flights[0], { duty_manager: 'Duty', remarks: 'Late crew' });
    const sheet = flightSheet(s, OPS, 'NIGHT');
    expect(sheet).toMatchObject({ pax: 4, unknown: 1, drivers: [], dutyManager: 'Duty', places: [{ building: 'Tower 2', pax: 2 }, { building: 'Tower 10', pax: 1 }] });
    const html = flightSheetHtml(sheet, NOW);
    expect(html).toContain('Late crew');
    expect(html.split('f-drivers')[1].match(/<tr><td>/g)).toHaveLength(3);
  });

  it('names a driver sent to its hotels, then only the trucks that really carry its bags', () => {
    s.bags.push(makeBag({ id: 'B1', traveler_id: 'A', flight_id: 'NIGHT' }), makeBag({ id: 'B2', traveler_id: 'E', flight_id: 'DAY' }));
    trip('T', { stops: [{ residence_id: 'R-A', residence_ids: ['R-A'], status: 'Pending' }] });
    expect(flightSheet(s, OPS, 'NIGHT').drivers).toMatchObject([{ name: 'Hamza Qureshi', phone: '+966500000101', truck: 'RBL 1001', run: 'Hotels to warehouse' }]);
    s.trips[0].bag_ids = ['B2'];
    trip('TT', { type: 'Airport', driver_id: 'DRV-002', bag_ids: ['B1'] });
    trip('TTT', { driver_id: 'DRV-003', bag_ids: ['B1'], status: 'Cancelled' });
    expect(flightSheet(s, OPS, 'NIGHT').drivers.map((d) => [d.name, d.run])).toEqual([['Idris Mwangi', 'Warehouse to airport']]);
  });

  it('is for Ops, and not for a cancelled flight', () => {
    const tm = s.users.find((u) => u.id === 'TM-001');
    expect(() => flightSheet(s, tm, 'NIGHT')).toThrow(PermissionError);
    expect(() => teamSchedule(s, tm, '2026-06-19')).toThrow(PermissionError);
    expect(() => flightSheet(s, OPS, 'OFF')).toThrow(/cancelled/);
  });
});
