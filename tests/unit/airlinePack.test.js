/**
 * The printed pack (docs/airline-portal-plan.md §7, Phase 4): the airline marks it sent, Backend marks it received, and a
 * flight's documents are complete only with the numbers and the pack. The ticks block nothing.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import * as docs from '../../shared/services/airlineDocsService.js';
import * as portal from '../../shared/services/airlinePortalService.js';
import * as be from '../../shared/services/backendService.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import { createStaff } from '../../shared/services/staffService.js';
import { notificationsFor } from '../../shared/services/notify.js';
import { PermissionError } from '../../shared/rbac.js';
import { ROLE } from '../../shared/constants.js';
import { docsStatusWord, packText } from '../../shared/ui/airlineDocsStatus.js';
import { schedule, users, withConfig } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600e3;
let s; let SV; let GA; let OPS; let BE; let f;
const ctx = (user, now = NOW) => ({ user, now });
const before = (h) => new Date(f.cut_off_at).getTime() - h * H;
const titles = (u) => notificationsFor(s, u).map((n) => n.title);
const thread = () => s.airlineMessages.filter((m) => m.flight_id === f.id).map((m) => m.title);
const row = (h = 100) => docs.docsBoard(s, BE, before(h)).find((r) => r.flight.id === f.id);
const send = (h, ...tags) => portal.submitDocuments(s, ['booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no', ...tags.map((t) => `SV1001,K1000001,SV 1821,,BP1,${t}`)].join('\n'), ctx(SV, before(h)));
const numbers = (h = 100) => send(h, '0651000011', '0651000022');

/** One verified SV traveler (one boarding pass, two tags) on SV 1821, 10 Jun. */
beforeEach(() => withConfig({}, () => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  const ADM = s.users.find((u) => u.id === 'ADM-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  BE = s.users.find((u) => u.id === 'BE-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected\nGA,Garuda Indonesia,126,2,0,20,Connected', ctx(ADM));
  SV = createStaff(s, { role: ROLE.AIRLINE, name: 'Saudia desk', airline_code: 'SV' }, ctx(ADM));
  GA = createStaff(s, { role: ROLE.AIRLINE, name: 'Garuda desk', airline_code: 'GA' }, ctx(ADM));
  schedule(s, [{ code: 'SV 1821', date: '2026-06-10' }], NOW);
  f = s.flights.find((x) => x.code === 'SV 1821');
  be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark\n2700000001,Amal Saeed,K1000001,SV 1821,Burj Al Noor,1,,Aziziyah,,', ctx(BE));
  be.importAirlineFile(s, 'booking_ref,passport,name,flight,boarding_pass_no\nSV1001,K1000001,Amal Saeed,SV 1821,BP1', ctx(BE));
  be.importHajjMissionFile(s, 'passport,name,group_no\nK1000001,Amal Saeed,G1', ctx(BE));
  be.matchAndVerify(s, s.travelers[0].id, ctx(BE));
  s.notifications.length = 0;
}));

describe('complete needs both', () => {
  it('numbers first, then the pack', () => {
    numbers();
    expect(row().status).toBe('pack');
    expect(titles(SV)).toContain('All numbers received, now the printed pack: SV 1821 · 10 Jun');
    docs.receivePack(s, f.id, ctx(BE, before(90)));
    expect(row().status).toBe('received');
    expect(thread().filter((t) => /^Documents complete/.test(t))).toHaveLength(1);
  });
  it('the pack first, then the numbers', () => {
    docs.receivePack(s, f.id, ctx(BE, before(100)));
    expect(row()).toMatchObject({ status: 'short', received: null });
    expect(row(40).status).toBe('overdue'); // past the deadline without a single number
    expect(notificationsFor(s, SV)[0].body).toBe('Still missing: 1 boarding pass(es), 2 tag(s).');
    expect(thread().some((t) => /^Documents complete/.test(t))).toBe(false);
    numbers(90);
    expect(row().status).toBe('received');
    expect(thread().filter((t) => /^Documents complete/.test(t))).toHaveLength(1);
  });
  it('late when either came after the deadline, and moving the cut-off later does not change it', () => {
    numbers();
    docs.receivePack(s, f.id, ctx(BE, before(47)));
    expect(row(40).status).toBe('received_late');
    f.cut_off_at = new Date(before(-48)).toISOString();
    expect(row(40).status).toBe('received_late');
  });
});

describe('the ticks', () => {
  it('the airline marks it sent: Backend is told, the documents are not complete yet, and it may take it back', () => {
    numbers();
    docs.markPackSent(s, f.id, ctx(SV, before(90)));
    expect(f.airline_pack_sent).toMatchObject({ by: SV.id });
    expect(titles(BE)).toContain('SV sent the printed pack: SV 1821 · 10 Jun');
    expect(row().status).toBe('pack');
    expect(() => docs.markPackSent(s, f.id, ctx(SV))).toThrow(/already marked as sent/);
    docs.undoPackSent(s, f.id, ctx(SV, before(89)));
    expect(f.airline_pack_sent).toBe(null);
    expect(() => docs.undoPackSent(s, f.id, ctx(SV))).toThrow(/not marked as sent/);
    expect(s.auditLog.map((a) => a.action)).toEqual(expect.arrayContaining(['airline_pack.sent', 'airline_pack.sent_undone']));
  });
  it('Backend may receive a pack never marked as sent; once received the airline can change nothing; Backend can undo', () => {
    numbers();
    docs.receivePack(s, f.id, ctx(BE, before(90)));
    for (const fn of [docs.markPackSent, docs.undoPackSent]) expect(() => fn(s, f.id, ctx(SV))).toThrow(/has the printed pack already/);
    expect(() => docs.receivePack(s, f.id, ctx(BE))).toThrow(/already marked as received/);
    docs.undoPackReceived(s, f.id, ctx(BE, before(80)));
    expect(row().status).toBe('pack');
    expect(titles(SV)[0]).toBe('Printed pack not received after all: SV 1821 · 10 Jun');
    expect(() => docs.undoPackReceived(s, f.id, ctx(BE))).toThrow(/not marked as received/);
  });
  it('each tick has one owner, an airline only its own flights, and a cancelled flight takes none', () => {
    for (const u of [BE, OPS, users.checkin]) expect(() => docs.markPackSent(s, f.id, ctx(u))).toThrow(PermissionError);
    for (const u of [SV, OPS, users.checkin]) expect(() => docs.receivePack(s, f.id, ctx(u))).toThrow(PermissionError);
    expect(() => docs.markPackSent(s, f.id, ctx(GA))).toThrow(/not one of yours/);
    f.status = 'Cancelled';
    expect(() => docs.markPackSent(s, f.id, ctx(SV))).toThrow(/is cancelled/);
    expect(() => docs.receivePack(s, f.id, ctx(BE))).toThrow(/is cancelled/);
  });
});

describe('the follow-up chases the pack alone', () => {
  const run = (h) => { s.notifications.length = 0; return docs.airlineDocsTimeline(s, ctx(BE, before(h))); };
  it('72 h, the deadline and 36 h name only the pack, and say when it was sent', () => {
    numbers();
    expect(run(71)).toBe(1);
    expect(notificationsFor(s, SV)[0].body).toMatch(/^Still missing: the printed pack\./);
    docs.markPackSent(s, f.id, ctx(SV, before(60)));
    expect(run(47)).toBe(1);
    for (const u of [OPS, BE]) expect(titles(u)).toEqual(['Printed pack not received at the deadline: SV 1821 · 10 Jun']);
    expect(titles(SV)).toEqual(['Your printed pack is overdue: SV 1821 · 10 Jun']);
    expect(notificationsFor(s, SV)[0].body).toMatch(/the printed pack \(sent 7 Jun 18:00, not received yet\)/);
    expect(run(35)).toBe(1);
    expect(titles(OPS)).toEqual(['Call the airline: SV 1821 · 10 Jun documents 13 h overdue']);
  });
  it('the pack alone in hand is not "nothing received"', () => {
    docs.receivePack(s, f.id, ctx(BE, before(80)));
    run(47);
    expect(titles(OPS)).toEqual(['Airline documents short at the deadline: SV 1821 · 10 Jun']);
  });
});

it('the boards count it: Backend acts once the pack is overdue, the airline while it has not sent it', () => {
  numbers();
  expect(docs.docsSummary(s, BE, before(60))).toMatchObject({ pack: 1, packOverdue: 0, needsAction: 0 });
  expect(docs.docsSummary(s, BE, before(40))).toMatchObject({ pack: 1, packOverdue: 1, needsAction: 1 });
  expect(portal.mySummary(s, SV, before(60)).packToSend).toBe(1);
  docs.markPackSent(s, f.id, ctx(SV, before(60)));
  expect(portal.mySummary(s, SV, before(60)).packToSend).toBe(0);
});

it('the words', () => {
  expect(docsStatusWord({ status: 'pack', minutesLeft: 60 })).toEqual(['Printed pack to come', 'amber']);
  expect(docsStatusWord({ status: 'pack', minutesLeft: 60, packSentAt: 'x' })).toEqual(['Printed pack on its way', 'amber']);
  expect(docsStatusWord({ status: 'pack', minutesLeft: -1, packSentAt: 'x' })).toEqual(['Printed pack overdue', 'red']);
  expect(packText(null, null)).toBe('Not sent');
});
