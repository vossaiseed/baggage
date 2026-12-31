/** The daily departure update (docs/printed-documents-plan.md §5): one line per flight, all of it worked out. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { makeBag, makeFlight, makeTrip } from '../../shared/models.js';
import { PermissionError } from '../../shared/rbac.js';
import { cancelFlight, setFlightNotes } from '../../shared/services/flightService.js';
import { departureDays, departureLedger, departureUpdate, dayTitle, DEPARTURE_COLUMNS } from '../../shared/services/departureUpdateService.js';
import { collectionText, departureHtml, placesText } from '../../shared/ui/departureUpdatePrint.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime(); // 09:00 Riyadh
const DAY = '2026-06-02';
let s; let OPS;
const at = (id) => ({ user: s.users.find((u) => u.id === id), now: NOW });
const update = (date = DAY) => departureUpdate(s, OPS, date, { now: NOW });
const line = (code) => update().rows.find((r) => r.flight.code === code);

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  OPS = s.users.find((u) => u.id === 'OPS-001');
  const flight = (id, code, extra) => s.flights.push(makeFlight({ id, code, airline_code: code.slice(0, 2), flight_date: DAY, cut_off_at: '2026-06-02T09:00:00Z', airport_id: 'JED', ...extra }));
  flight('F1', 'ET 8441', { departure_at: '2026-06-02T15:00:00Z', route: 'JED → NDJ' });
  flight('F2', 'SV 1821', { departure_at: '2026-06-02T12:00:00Z' }); // leaves first, no destination
  flight('F3', 'GA 981', { departure_at: '2026-06-02T18:00:00Z', route: 'JED → CGK' });
  flight('F4', 'SV 1821', { flight_date: '2026-06-05', cut_off_at: '2026-06-05T09:00:00Z', departure_at: '2026-06-05T12:00:00Z', route: 'JED → CGK' });
  const hotels = ['Burj Al Noor', 'burj al-noor', 'Safa Palace', null];
  hotels.forEach((building, i) => {
    s.residences.push({ id: `R${i}`, building, street: null, district: 'Aziziyah', collection_area_id: 'AREA-AZIZIYAH' });
    s.travelers.push({ id: `T${i}`, name: `Traveler ${i}`, passport: `P000${i}`, flight_id: 'F1', residence_id: `R${i}` });
    s.collectionAssignments.push({ id: `A${i}`, traveler_id: `T${i}`, flight_id: 'F1', residence_id: `R${i}`, status: 'Assigned' });
    s.bags.push(makeBag({ id: `B${i}`, traveler_id: `T${i}`, flight_id: 'F1', airline_tag_no: `071000000${i}` }));
  });
  s.bags.push({ ...makeBag({ id: 'B9', traveler_id: 'T0', flight_id: 'F1' }), withdrawn: true });
});

const voucher = (tripId, bagIds, seq = 1) => {
  const trip = makeTrip({ id: tripId, type: 'Airport', status: 'En Route', bag_ids: bagIds });
  trip.transport_voucher = { seq, flights: [{ flight_id: 'F1', bags: bagIds.map((id) => ({ id })) }], truck: {}, driver: {} };
  s.trips.push(trip);
  return trip;
};

describe('the departure update', () => {
  it('has the flights of that day only, by departure time, and opens on the next day that has any', () => {
    expect(update().rows.map((r) => r.flight.code)).toEqual(['SV 1821', 'ET 8441', 'GA 981']);
    expect(departureDays(s, OPS, { now: NOW })).toEqual({ days: [{ date: DAY, flights: 3 }, { date: '2026-06-05', flights: 1 }], start: DAY });
    expect(departureDays(s, OPS, { now: NOW + 30 * 86400e3 }).start).toBe('2026-06-05');
    expect(dayTitle(DAY)).toBe('Tue 2 Jun 2026');
  });

  it('names every voucher of a flight and counts each bag once; a cancelled voucher is left out', () => {
    voucher('TRIP-000002', ['B0', 'B1']);
    voucher('TRIP-000003', ['B1', 'B2'], 2).cancelled_vouchers.push({ seq: 1, cancelled_at: 'x', flights: [{ flight_id: 'F1', bags: [{ id: 'B3' }] }] });
    expect(line('ET 8441')).toMatchObject({ covered: 3, bags: 4, vouchers: [{ no: 'TRV-000002', bags: 2 }, { no: 'TRV-000003-2', bags: 2 }] });
    expect(line('GA 981')).toMatchObject({ covered: 0, vouchers: [] });
  });

  it('puts passengers of one hotel together, and says when an address is not known', () => {
    const r = line('ET 8441');
    expect(r.places.map((p) => [p.name, p.pax])).toEqual([['Burj Al Noor', 2], ['Safa Palace', 1]]);
    expect(decodeURIComponent(r.places[0].mapsUrl)).toContain('Burj Al Noor, Aziziyah, Makkah');
    expect(placesText(r)).toBe('Burj Al Noor (2), Safa Palace (1), address not known (1)');
  });

  it('shows the collection hours, then the real first and last collection once no visit is left', () => {
    expect(collectionText(line('ET 8441'))).toBe('00:00 – 08:00');
    s.collectionAssignments.forEach((a, i) => { if (i < 3) Object.assign(a, { status: 'Collected', collected_at: `2026-06-02T0${i + 1}:00:00Z` }); });
    expect(line('ET 8441')).toMatchObject({ paxCheckedIn: 3, pax: 4, collection: { done: false } });
    s.collectionAssignments[3].status = 'Traveler Absent';
    expect(line('ET 8441').collection).toEqual({ from: '2026-06-02T01:00:00Z', to: '2026-06-02T03:00:00Z', done: true });
    s.flights[0].cut_off_at = '2026-06-02T01:00:00Z'; // collection starts the evening before
    s.collectionAssignments = [];
    expect(collectionText(line('ET 8441'))).toBe('1 Jun 16:00 – 2 Jun 00:00');
  });

  it('says what is missing before printing, but not for a cancelled flight, which stays on the list', () => {
    s.flights[2].cut_off_provisional = true;
    expect(update().missing).toEqual([{ what: 'destination', flights: ['SV 1821'] }, { what: 'confirmed cut-off', flights: ['GA 981'] }]);
    cancelFlight(s, 'F2', { reason: 'Airline cancelled' }, at('OPS-001'));
    const u = update();
    expect(u.missing.map((m) => m.what)).toEqual(['confirmed cut-off']);
    expect(u.rows).toHaveLength(3);
    expect(u.rows.find((r) => r.flight.id === 'F2')).toMatchObject({ state: { word: 'Cancelled' }, collection: null });
    expect(u.totals).toMatchObject({ flights: 2, cancelled: 1, pax: 4, bags: 4 });
  });

  it('keeps the duty manager and the remark, on the paper and in the CSV, with no traveler name on either', () => {
    setFlightNotes(s, 'F1', { dutyManager: '  Test   Manager ', remarks: 'Check-in <stopped>' }, at('OPS-001'));
    expect(s.auditLog?.at(-1)?.action ?? 'flight.notes').toBe('flight.notes');
    const u = update();
    const html = departureHtml(u, NOW);
    const [, et] = departureLedger(u);
    expect(et).toMatchObject({ no: 2, flight: 'ET 8441', depart_time: '18:00', destination: 'NDJ', country: 'Chad', origin: 'JED', total_pax: 4, duty_manager: 'Test Manager', collection_from: '2026-06-02 00:00' });
    expect(Object.keys(et).sort()).toEqual([...DEPARTURE_COLUMNS].sort());
    for (const x of ['Test Manager', 'Check-in &lt;stopped&gt;', 'Chad', 'Tue 2 Jun 2026', '<strong>missing</strong>']) expect(html).toContain(x);
    expect(html + JSON.stringify(departureLedger(u))).not.toMatch(/Traveler \d|undefined|NaN/);
    setFlightNotes(s, 'F1', { dutyManager: '', remarks: '' }, at('OPS-001'));
    expect(line('ET 8441')).toMatchObject({ dutyManager: '', remarks: '' });
  });

  it('is for Ops', () => {
    for (const id of ['WM-001', 'CHK-001']) {
      expect(() => departureUpdate(s, at(id).user, DAY)).toThrow(PermissionError);
      expect(() => setFlightNotes(s, 'F1', { remarks: 'x' }, at(id))).toThrow(PermissionError);
    }
  });
});
