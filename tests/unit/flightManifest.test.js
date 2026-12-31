/** The flight manifest (docs/printed-documents-plan.md §6): who is on it, their bags, and when it is final. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { makeBag, makeFlight, makeTrip } from '../../shared/models.js';
import { can, PermissionError } from '../../shared/rbac.js';
import { departureUpdate } from '../../shared/services/departureUpdateService.js';
import { flightManifest, manifestLedger } from '../../shared/services/flightManifestService.js';
import { importAirlineFile } from '../../shared/services/backendService.js';
import { importAirlineDocsFile } from '../../shared/services/airlineDocsService.js';
import { submitAirlineFile } from '../../shared/services/airlinePortalService.js';
import { manifestHtml } from '../../shared/ui/flightManifestPrint.js';
import { toCsv } from '../../shared/services/reportService.js';

const OPEN = Date.parse('2026-06-02T01:00:00Z'); // collection runs until 05:00Z
const CLOSED = Date.parse('2026-06-02T06:00:00Z');
let s; let BE; let OPS;
const manifest = (now = CLOSED, id = 'F1') => flightManifest(s, BE, id, { now });
const row = (name, now) => manifest(now).rows.find((r) => r.name === name);
const visitOf = (id) => s.collectionAssignments.find((a) => a.traveler_id === id);
const bag = (id) => s.bags.find((b) => b.id === id);

/** Three bags, one bag, no bags, and one still at home. */
beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  BE = s.users.find((u) => u.id === 'BE-001'); OPS = s.users.find((u) => u.id === 'OPS-001');
  s.airlines.push({ code: 'SV', name: 'Saudia', btic_codes: ['065'], bags_allowed: 2, extra_bags_max: 1, max_bag_weight_kg: 23 });
  const flight = (id, code, extra) => s.flights.push(makeFlight({ id, code, airline_code: 'SV', flight_date: '2026-06-02', cut_off_at: '2026-06-02T09:00:00Z', departure_at: '2026-06-02T15:00:00Z', airport_id: 'JED', route: 'JED → CGK', status: 'Scheduled', ...extra }));
  flight('F1', 'SV 1821'); flight('F2', 'SV 1900');
  [['T1', 'Zaid', 3], ['T2', 'Amal', 1], ['T3', 'Badr', 0], ['T4', 'Dina', 2]].forEach(([id, name, n]) => {
    s.travelers.push({ id, name, passport: `P-${id}`, booking_ref: `REF${id}`, flight_id: 'F1', airline_code: 'SV', airline: { boarding_pass_no: null } });
    const done = id !== 'T4';
    s.collectionAssignments.push({ id: `A-${id}`, traveler_id: id, flight_id: 'F1', status: done ? 'Handed to Transport' : 'Assigned', collected_at: done ? '2026-06-02T00:30:00Z' : null });
    for (let i = 1; i <= n; i++) s.bags.push(makeBag({ id: `${id}-${i}`, traveler_id: id, flight_id: 'F1', status: done ? 'Checked-in' : 'Tag Assigned', airline_tag_no: `0650${id.slice(1)}0000${i}`, weight_kg: done ? 20.1 : null }));
  });
});

describe('the rows and totals', () => {
  it('lists passengers by name; the totals equal the bags checked in', () => {
    const m = manifest();
    expect(m.rows.map((r) => [r.name, r.state, r.pcs, r.weight])).toEqual([['Amal', 'checked_in', 1, 20.1], ['Badr', 'checked_in', 0, 0], ['Dina', 'no_show', 0, 0], ['Zaid', 'checked_in', 3, 60.3]]);
    expect(m.totals).toEqual({ pax: 4, noShow: 1, checkedIn: 3, toVisit: 0, pcs: 4, weight: 80.4 });
    expect(m.tagColumns).toBe(3);
    expect(row('Zaid').bags.map((b) => b.tag)).toEqual(['0650100001', '0650100002', '0650100003']);
  });

  it('keeps two tag columns when nobody has more, and leaves out bags kept by the traveler', () => {
    bag('T1-3').withdrawn = true; bag('T1-2').withdrawn = true;
    expect(manifest()).toMatchObject({ tagColumns: 2, totals: { pcs: 2 } });
  });

  it('lists bags that do not travel under the totals, and still counts them as checked in', () => {
    bag('T1-1').status = 'Refused at Screening';
    bag('T1-2').status = 'In Transit to Airport';
    bag('T1-3').status = 'Received at Airport';
    s.trips.push({ ...makeTrip({ id: 'TRIP-1', type: 'Airport', status: 'Arrived', bag_ids: ['T1-2', 'T1-3'] }), offload: { completed_at: 'x', missing_bag_ids: ['T1-2'] }, sgs_refused: [{ bag_id: 'T1-3', tag: '1', reason: 'Torn', cleared_at: null }] });
    const m = manifest();
    expect(m.notTravelling.map((b) => [b.id, b.reason])).toEqual([['T1-1', 'Refused at screening'], ['T1-2', 'Missing at the airport'], ['T1-3', 'Not taken by SGS: Torn']]);
    expect(m.totals.pcs).toBe(4);
    expect(m.travelling).toEqual({ pcs: 1, weight: 20.1 });
    bag('T1-2').status = 'Received at Airport'; // found after all
    expect(manifest().notTravelling).toHaveLength(2);
  });

  it('someone rebooked with all their bags is on the new flight as checked in; bags alone are listed apart', () => {
    const t = s.travelers.find((x) => x.id === 'T1');
    for (const i of [1, 2, 3]) bag(`T1-${i}`).flight_id = 'F2';
    Object.assign(t, { flight_id: 'F2', previous_flight_id: 'F1' });
    Object.assign(bag('T1-1'), { retag_required: true });
    bag('T2-1').flight_id = 'F2'; // Amal stays on F1
    const m = manifest(CLOSED, 'F2');
    expect(m.rows).toMatchObject([{ name: 'Zaid', state: 'checked_in', pcs: 3 }]);
    expect(m.rows[0].bags[0]).toMatchObject({ tag: '', retag: true }); // never the old flight's tag
    expect(m).toMatchObject({ draft: true, waiting: ['1 bag(s) need a new tag'], withoutPassenger: [{ id: 'T2-1', name: 'Amal' }], travelling: { pcs: 4 } });
    const day = departureUpdate(s, OPS, '2026-06-02', { now: CLOSED });
    expect(day.rows.map((r) => [r.flight.id, r.pax, r.paxCheckedIn]).sort()).toEqual([['F1', 3, 2], ['F2', 1, 1]]);
  });
});

describe('Draft or Final', () => {
  it('is a draft while collection is open and someone is not checked in, absent people included', () => {
    expect(manifest(OPEN)).toMatchObject({ draft: true, waiting: ['1 passenger(s) not visited yet'], totals: { toVisit: 1, noShow: 0 } });
    visitOf('T4').status = 'Traveler Absent';
    expect(manifest(OPEN)).toMatchObject({ draft: true, waiting: ['1 absent passenger(s) can still be visited'], totals: { noShow: 1 } });
    expect(manifest(CLOSED)).toMatchObject({ draft: false, waiting: [], totals: { noShow: 1 } });
  });

  it('waits for a collector who is still at the door after collection closed, but not past the cut-off', () => {
    visitOf('T4').status = 'Arrived';
    expect(manifest(CLOSED)).toMatchObject({ draft: true, totals: { toVisit: 1 } });
    expect(manifest(Date.parse('2026-06-02T09:00:00Z'))).toMatchObject({ draft: false, totals: { noShow: 1 } });
  });

  it('is final at once when everyone is checked in; an unconfirmed cut-off keeps it a draft otherwise', () => {
    s.flights[0].cut_off_provisional = true;
    expect(manifest(CLOSED).waiting).toEqual(['1 passenger(s) not visited yet', 'the cut-off is not confirmed']);
    visitOf('T4').collected_at = 'x';
    expect(manifest(OPEN).draft).toBe(false);
  });
});

describe('who may open it, and what is printed', () => {
  it('Backend and Ops only; a cancelled flight has none', () => {
    expect(s.users.filter((u) => can(u, 'flight_manifest:read')).map((u) => u.role).filter((r, i, all) => all.indexOf(r) === i).sort()).toEqual(['backend', 'ops_manager']);
    expect(() => flightManifest(s, s.users.find((u) => u.id === 'TM-001'), 'F1')).toThrow(PermissionError);
    s.flights[0].status = 'Cancelled';
    expect(() => manifest()).toThrow(/cancelled/);
  });

  it('prints blanks for missing tags, never 0, and escapes names', () => {
    s.travelers[1].name = '<b>Amal</b>';
    const html = manifestHtml(manifest(), CLOSED);
    expect(html).toContain('&lt;b&gt;Amal');
    expect(html).toContain('Saudia flight manifest');
    expect(html).toContain('Jeddah (JED) to Jakarta (CGK)');
    expect(html.match(/class="no-show"/g)).toHaveLength(1);
    expect(html).toContain('<td class="nw">0650200001</td><td class="nw"></td><td class="nw"></td><td class="n">1</td>');
    expect(html).not.toContain('DRAFT');
    expect(manifestHtml(manifest(OPEN), OPEN)).toContain('DRAFT: 1 passenger(s) not visited yet');
  });

  it('gives the CSV one line per passenger with a column per tag', () => {
    const { columns, rows } = manifestLedger(manifest());
    const csv = toCsv(columns, rows).split('\r\n');
    expect(csv[0]).toBe('flight,flight_date,manifest,no,seat,gender,name,document_no,status,tag_1,tag_2,tag_3,pcs,weight_kg,bags_not_travelling');
    expect(csv[1]).toBe('SV 1821,2026-06-02,Final,1,,,Amal,P-T2,Checked in,0650200001,,,1,20.1,');
    expect(csv[3]).toBe('SV 1821,2026-06-02,Final,3,,,Dina,P-T4,No show,,,,,,');
  });
});

describe('seat and gender, both optional', () => {
  const at = () => ({ user: BE, now: OPEN });
  const list = (gender, header = ',gender') => importAirlineFile(s, `booking_ref,passport,name,flight,flight_date${header}\nREFT1,P-T1,Zaid,SV 1821,2026-06-02${gender}`, at());
  const docs = (...lines) => importAirlineDocsFile(s, ['booking_ref,flight,flight_date,tag_no,seat', ...lines.map(([tag, seat]) => `REFT4,SV 1821,2026-06-02,${tag},${seat}`)].join('\n'), at());

  it('reads the gender; an empty cell or an older file never removes it; another word is refused', () => {
    list(',female'); expect(row('Zaid').gender).toBe('F');
    list(','); list('', ''); expect(row('Zaid').gender).toBe('F');
    expect(() => list(',Mr')).toThrow(/line 2: "gender" must be M, F or X/);
  });

  it('from the airline portal, only the line with a wrong gender is refused', () => {
    const user = { id: 'AIR-SV', name: 'Saudia', role: 'airline', airline_code: 'SV', status: 'Active' };
    const sub = submitAirlineFile(s, 'booking_ref,passport,name,flight,flight_date,gender\nREFT1,P-T1,Zaid,SV 1821,2026-06-02,m\nREFT2,P-T2,Amal,SV 1821,2026-06-02,?', { user, now: OPEN }, { fileName: 'p.csv' });
    expect(sub.refused).toEqual([{ line: 3, reason: '"gender" must be M, F or X, or empty.' }]);
    expect([row('Zaid').gender, row('Amal').gender]).toEqual(['M', '']);
  });

  it('reads the seat, keeps it when empty, takes a new one, and refuses a line that contradicts', () => {
    expect(docs(['0651234560', '12-a'], ['0651234570', '']).accepted).toBe(2);
    expect(row('Dina').seat).toBe('12A');
    expect(docs(['0651234560', '14C'])).toMatchObject({ already: 1, rejected: [] });
    expect(row('Dina').seat).toBe('14C');
    expect(docs(['0651234560', '14C'], ['0651234570', '15C']).rejected).toMatchObject([{ line: 3, reason: expect.stringContaining('has seat 14C on another line') }]);
    expect(docs(['0651234560', 'window seat']).rejected[0].reason).toContain('is not a seat number');
  });

  it('does not carry the seat to another flight', () => {
    docs(['0651234560', '12A']);
    s.travelers.find((t) => t.id === 'T4').flight_id = 'F2';
    expect(manifest(CLOSED, 'F2').rows[0].seat).toBe('');
  });
});
