/**
 * The airline documents follow-up (docs/airline-portal-plan.md §8, Phase 2): the schedule notice, the 72 h reminder,
 * the 48 h warnings, the 36 h escalation and At risk on the Forecast from 24 h. Each once per flight and cut-off, never
 * on a provisional cut-off, never to another airline.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import * as docs from '../../shared/services/airlineDocsService.js';
import * as be from '../../shared/services/backendService.js';
import * as fl from '../../shared/services/flightService.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import { createStaff } from '../../shared/services/staffService.js';
import { notificationsFor, markNotificationsRead } from '../../shared/services/notify.js';
import { submitDocuments } from '../../shared/services/airlinePortalService.js';
import { areaOutlook, outlookContext } from '../../shared/services/forecastService.js';
import { PermissionError } from '../../shared/rbac.js';
import { ROLE } from '../../shared/constants.js';
import { schedule, users, withConfig } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600e3;
let s; let SV; let GA; let OPS; let BE; let f;
const ctx = (user, now) => ({ user, now });
/** Hours before the SV flight's cut-off, as a time. */
const before = (h) => new Date(f.cut_off_at).getTime() - h * H;
const titles = (u) => notificationsFor(s, u).map((n) => n.title);
const run = (h, u = BE) => docs.airlineDocsTimeline(s, ctx(u, before(h)));
/** The schedule notices are sent and put away, so a test sees only the step it is about. */
const announced = () => { run(200); s.notifications.length = 0; };

/** From empty: SV + GA, an account each, SV 1821 on 10 Jun (cut-off 06:00 Riyadh), two verified SV travelers. */
beforeEach(() => withConfig({}, () => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  const ADM = s.users.find((u) => u.id === 'ADM-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  BE = s.users.find((u) => u.id === 'BE-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected\nGA,Garuda Indonesia,126,2,0,20,Connected', ctx(ADM, NOW));
  SV = createStaff(s, { role: ROLE.AIRLINE, name: 'Saudia desk', airline_code: 'SV' }, ctx(ADM, NOW));
  GA = createStaff(s, { role: ROLE.AIRLINE, name: 'Garuda desk', airline_code: 'GA' }, ctx(ADM, NOW));
  schedule(s, [{ code: 'SV 1821', date: '2026-06-10' }, { code: 'GA 981', date: '2026-06-20' }], NOW);
  f = s.flights.find((x) => x.code === 'SV 1821');
  const people = [['2700000001', 'Amal Saeed', 'K1000001', 'SV1001', 'BP1821701'], ['2700000002', 'Basim Odeh', 'K1000002', 'SV1002', 'BP1821702']];
  be.importNusukFile(s, ['nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', ...people.map(([n, name, p]) => `${n},${name},${p},SV 1821,Burj Al Noor,1,,Aziziyah,,`)].join('\n'), ctx(BE, NOW));
  be.importAirlineFile(s, ['booking_ref,passport,name,flight,boarding_pass_no', ...people.map(([, name, p, ref, bp]) => `${ref},${p},${name},SV 1821,${bp}`)].join('\n'), ctx(BE, NOW));
  be.importHajjMissionFile(s, ['passport,name,group_no', ...people.map(([, name, p]) => `${p},${name},G1`)].join('\n'), ctx(BE, NOW));
  for (const t of s.travelers) be.matchAndVerify(s, t.id, ctx(BE, NOW));
  s.notifications.length = 0;
}));

const DOCS = (...lines) => ['booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no', ...lines].join('\n');

describe('the follow-up timeline', () => {
  it('a flight from the schedule: the airline is told when its documents are due, once', () => {
    expect(run(200)).toBe(2); // SV 1821 and GA 981 (no travelers yet, still told)
    expect(titles(SV)).toEqual(['SV 1821 · 10 Jun: documents due 8 Jun 06:00']);
    expect(titles(GA)).toEqual(['GA 981 · 20 Jun: documents due 18 Jun 06:00']);
    expect(titles(OPS)).toEqual([]);
    expect(run(199)).toBe(0);
  });
  it('72 h: the airline is reminded of what is missing; Ops and the other airline hear nothing', () => {
    announced();
    expect(run(71)).toBe(1);
    expect(titles(SV)).toEqual(['Documents due in 23 h: SV 1821 · 10 Jun']);
    expect(notificationsFor(s, SV)[0].body).toBe('Still missing: 2 boarding pass(es), 4 tag(s), the printed pack. Due 8 Jun 06:00 (Riyadh time).');
    expect(titles(GA)).toEqual([]);
    expect(titles(OPS)).toEqual([]);
    expect(run(70)).toBe(0);
  });
  it('48 h, nothing received: Ops, Backend and the airline are warned once', () => {
    announced();
    run(71);
    expect(run(47)).toBe(1);
    for (const u of [OPS, BE]) expect(titles(u)).toContain('No airline documents yet: SV 1821 · 10 Jun');
    expect(notificationsFor(s, SV)[0]).toMatchObject({ title: 'Your documents are overdue: SV 1821 · 10 Jun', link: `#/f/${encodeURIComponent(f.id)}` });
    expect(notificationsFor(s, SV)[0].body).toBe('Nothing has been received. 2 boarding pass(es) and 4 bag tag(s) were due 8 Jun 06:00 (Riyadh time), as numbers and as the printed pack. Upload the numbers now and send the pack.');
    expect(titles(GA)).toEqual([]);
    expect(run(46)).toBe(0);
  });
  it('48 h, received but short: "short at the deadline", to Ops, Backend and the airline', () => {
    announced();
    submitDocuments(s, DOCS('SV1001,K1000001,SV 1821,,BP1821701,0651000011'), ctx(SV, before(60)));
    s.notifications.length = 0;
    expect(run(47)).toBe(1);
    expect(titles(OPS)).toEqual(['Airline documents short at the deadline: SV 1821 · 10 Jun']);
    expect(titles(SV)).toEqual(['Documents incomplete at the deadline: SV 1821 · 10 Jun']);
    expect(notificationsFor(s, SV)[0].body).toMatch(/Still missing: 1 boarding pass\(es\), 3 tag\(s\), the printed pack\./);
  });
  it('36 h, still not complete: Ops is asked to call the airline (a warning), and the airline is told', () => {
    announced();
    run(71); run(47);
    expect(run(35)).toBe(1);
    const n = notificationsFor(s, OPS)[0];
    expect(n).toMatchObject({ title: 'Call the airline: SV 1821 · 10 Jun documents 13 h overdue', severity: 'warning' });
    expect(titles(SV)[0]).toBe('Urgent: your documents are 13 h overdue: SV 1821 · 10 Jun');
    expect(titles(BE)).not.toContain(n.title);
    expect(run(30)).toBe(0);
  });
  it('a flight first seen late gets the latest message, never the reminder; with nothing received, Backend still gets the 48 h warning', () => {
    announced();
    expect(run(30)).toBe(2);
    expect(titles(OPS)).toEqual(['Call the airline: SV 1821 · 10 Jun documents 18 h overdue', 'No airline documents yet: SV 1821 · 10 Jun']);
    expect(titles(BE)).toEqual(['No airline documents yet: SV 1821 · 10 Jun']);
    expect(titles(SV)).not.toContain('Documents due in');
    expect(run(29)).toBe(0);
  });
  it('the airline reading its bell leaves the messages unread for Ops and Backend, and it never gets their wording', () => {
    announced();
    run(47); run(35);
    markNotificationsRead(s, SV);
    expect(notificationsFor(s, SV).some((n) => n.unread)).toBe(false);
    for (const u of [OPS, BE]) expect(notificationsFor(s, u).every((n) => n.unread)).toBe(true);
    expect(titles(SV).join()).not.toMatch(/Call the airline|No airline documents/);
  });
  it('late is judged by when the documents became complete, not by the first tag', () => {
    announced();
    const [a, b] = [['SV1001,K1000001', 'BP1821701'], ['SV1002,K1000002', 'BP1821702']];
    submitDocuments(s, DOCS(`${a[0]},SV 1821,,${a[1]},0651000011`), ctx(SV, before(60)));
    expect(f.airline_docs).toMatchObject({ late: false, completed_at: null });
    submitDocuments(s, DOCS(`${a[0]},SV 1821,,${a[1]},0651000022`, `${b[0]},SV 1821,,${b[1]},0651000033`, `${b[0]},SV 1821,,${b[1]},0651000044`), ctx(SV, before(8)));
    expect(f.airline_docs.late).toBe(true);
    docs.receivePack(s, f.id, ctx(BE, before(60)));
    expect(docs.docsBoard(s, BE, before(8)).find((r) => r.flight.id === f.id).status).toBe('received_late');
  });
  it('complete on time stays on time when an extra bag\'s tag comes after the deadline', () => {
    announced();
    submitDocuments(s, DOCS(...[['SV1001,K1000001', 'BP1821701', 1], ['SV1002,K1000002', 'BP1821702', 3]].flatMap(([p, bp, n]) => [n, n + 1].map((i) => `${p},SV 1821,,${bp},06510000${i}${i}`))), ctx(SV, before(60)));
    expect(f.airline_docs.late).toBe(false);
    submitDocuments(s, DOCS('SV1001,K1000001,SV 1821,,BP1821701,0651000055'), ctx(SV, before(20)));
    expect(f.airline_docs.late).toBe(false);
  });
  it('first seen late with something received: the escalation alone', () => {
    announced();
    submitDocuments(s, DOCS('SV1001,K1000001,SV 1821,,BP1821701,0651000011'), ctx(SV, before(31)));
    s.notifications.length = 0;
    expect(run(30)).toBe(1);
    expect(titles(OPS)).toEqual(['Call the airline: SV 1821 · 10 Jun documents 18 h overdue']);
  });
  it('nothing once the documents are complete; nothing on a provisional cut-off or a cancelled flight', () => {
    announced();
    submitDocuments(s, DOCS(...['0651000011', '0651000022'].map((t) => `SV1001,K1000001,SV 1821,,BP1821701,${t}`), ...['0651000033', '0651000044'].map((t) => `SV1002,K1000002,SV 1821,,BP1821702,${t}`)), ctx(SV, before(80)));
    docs.receivePack(s, f.id, ctx(BE, before(79)));
    s.notifications.length = 0;
    expect([run(71), run(47), run(35)]).toEqual([0, 0, 0]);
    f.airline_docs = null; f.airline_pack_received = null;
    f.cut_off_provisional = true;
    expect(run(35)).toBe(0);
    f.cut_off_provisional = false;
    f.status = 'Cancelled';
    expect(run(35)).toBe(0);
  });
  it('moving the cut-off starts the timeline again', () => {
    announced();
    run(71);
    fl.updateFlight(s, f.id, { cut_off_at: new Date(new Date(f.cut_off_at).getTime() + 24 * H).toISOString() }, ctx(OPS, before(70)));
    s.notifications.length = 0;
    expect(run(71)).toBe(1);
    expect(titles(SV)[0]).toMatch(/^Documents due in/);
  });
  it('the airline portal runs it for its own flights only; a role without the documents is refused', () => {
    announced();
    s.flights.find((x) => x.code === 'GA 981').airline_docs_announced_for = null; // GA's notice is still to send
    expect(docs.airlineDocsTimeline(s, ctx(GA, before(71)))).toBe(1); // its own notice; SV's flight is not GA's
    expect(titles(SV)).toEqual([]);
    expect(docs.airlineDocsTimeline(s, ctx(SV, before(71)))).toBe(1);
    expect(() => docs.airlineDocsTimeline(s, ctx(users.checkin, before(71)))).toThrow(PermissionError);
  });
  it('the hours are settings', () => withConfig({ airlineDocs: { remindHours: 60 } }, () => {
    s.flights.find((x) => x.code === 'GA 981').airline_docs_announced_for = 'x';
    s.flights.find((x) => x.code === 'GA 981').cut_off_provisional = true;
    expect(run(65)).toBe(1);
    expect(titles(SV)[0]).toMatch(/documents due 8 Jun/); // before 60 h: only the notice
    expect(run(59)).toBe(1);
    expect(titles(SV)[0]).toMatch(/^Documents due in 11 h/);
  }));
});

describe('At risk on the Forecast from cut-off − 24 h', () => {
  it('a flight still missing documents is At risk, with why; complete documents take it off', () => {
    const row = (h) => fl.listFlights(s, OPS, { now: before(h) }).find((r) => r.flight.id === f.id);
    expect(row(25).outlook.word).toBe('On time');
    expect(row(23).outlook).toMatchObject({ word: 'At risk', level: 'risk', reason: 'airline documents missing: 2 boarding pass(es), 4 tag(s), the printed pack' });
    submitDocuments(s, DOCS(...['0651000011', '0651000022'].map((t) => `SV1001,K1000001,SV 1821,,BP1821701,${t}`), ...['0651000033', '0651000044'].map((t) => `SV1002,K1000002,SV 1821,,BP1821702,${t}`)), ctx(SV, before(30)));
    expect(row(23).outlook.reason).toBe('airline documents missing: the printed pack');
    docs.receivePack(s, f.id, ctx(BE, before(29)));
    expect(row(23).outlook.reason).not.toMatch(/airline documents/);
  });
  it('an area outlook leaves it out: it is the flight\'s, not the area\'s', () => {
    const area = s.collectionAreas.find((a) => a.name === 'Aziziyah');
    const o = areaOutlook(s, area.id, outlookContext(s, before(23)));
    expect(o.reason).not.toMatch(/airline documents/);
  });
});
