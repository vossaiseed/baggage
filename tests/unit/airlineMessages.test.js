/**
 * Messages between an airline and Check In (docs/airline-portal-plan.md §5.3, Phase 3): one thread per flight, who may
 * read and write, each reader's own read mark, and the automatic reminders kept in the thread.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import * as msg from '../../shared/services/airlineMessageService.js';
import { airlineDocsTimeline, importAirlineDocsFile, receivePack } from '../../shared/services/airlineDocsService.js';
import * as be from '../../shared/services/backendService.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import { createStaff, disableStaff } from '../../shared/services/staffService.js';
import { notificationsFor } from '../../shared/services/notify.js';
import { scopeFilter, PermissionError } from '../../shared/rbac.js';
import { renumberClashes } from '../../shared/sync/clashes.js';
import { ROLE } from '../../shared/constants.js';
import { schedule, users, withConfig } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600e3;
let s; let SV; let GA; let OPS; let BE; let ADM; let sv; let ga; let clock;
/** Each action a minute after the last, so the order is by time. */
const ctx = (user, now = (clock += 60000)) => ({ user, now });
const titles = (u) => notificationsFor(s, u).filter((n) => n.unread).map((n) => n.title);

beforeEach(() => withConfig({}, () => {
  clock = NOW;
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  ADM = s.users.find((u) => u.id === 'ADM-001'); OPS = s.users.find((u) => u.id === 'OPS-001'); BE = s.users.find((u) => u.id === 'BE-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected\nGA,Garuda Indonesia,126,2,0,20,Connected', ctx(ADM));
  SV = createStaff(s, { role: ROLE.AIRLINE, name: 'Saudia desk', airline_code: 'SV' }, ctx(ADM));
  GA = createStaff(s, { role: ROLE.AIRLINE, name: 'Garuda desk', airline_code: 'GA' }, ctx(ADM));
  schedule(s, [{ code: 'SV 1821', date: '2026-06-10' }, { code: 'GA 981', date: '2026-06-20' }], NOW);
  sv = s.flights.find((f) => f.code === 'SV 1821'); ga = s.flights.find((f) => f.code === 'GA 981');
  s.notifications.length = 0;
}));

describe('a thread', () => {
  it('goes both ways, oldest first, and names who wrote', () => {
    msg.postMessage(s, sv.id, '  When do you need the tags?\r\nToday? ', ctx(SV));
    msg.postMessage(s, sv.id, 'By 06:00 please.', ctx(BE));
    for (const u of [SV, BE, OPS]) {
      expect(msg.threadFor(s, u, sv.id).messages.map((m) => [m.from, m.author_id, m.text])).toEqual([['airline', SV.id, 'When do you need the tags?\nToday?'], ['check_in', 'BE-001', 'By 06:00 please.']]);
    }
    expect(s.auditLog.filter((a) => a.action === 'airline_thread.post').map((a) => a.user_id)).toEqual([SV.id, 'BE-001']);
  });
  it('an airline reads and writes only about its own flights', () => {
    msg.postMessage(s, ga.id, 'For Garuda only', ctx(OPS));
    expect(() => msg.threadFor(s, SV, ga.id)).toThrow(/not one of yours/);
    expect(() => msg.postMessage(s, ga.id, 'x', ctx(SV))).toThrow(/not one of yours/);
    expect(() => msg.markThreadRead(s, ga.id, ctx(SV))).toThrow(/not one of yours/);
    expect(msg.threadsFor(s, SV)).toEqual([]);
    expect(msg.flightsToWriteAbout(s, SV).map((f) => f.label)).toEqual(['SV 1821 · 10 Jun']);
    expect(scopeFilter(SV, 'airlineMessages', s.airlineMessages)).toEqual([]);
    expect(notificationsFor(s, SV)).toEqual([]);
    expect(titles(GA)).toEqual(['Check In wrote about GA 981 · 20 Jun']);
  });
  it('other roles neither read nor write', () => {
    for (const u of [ADM, users.checkin, s.users.find((x) => x.id === 'TM-001'), s.users.find((x) => x.id === 'WM-001')]) {
      expect(() => msg.threadFor(s, u, sv.id)).toThrow(PermissionError);
      expect(() => msg.postMessage(s, sv.id, 'x', ctx(u))).toThrow(PermissionError);
      expect(msg.unreadMessages(s, u).count).toBe(0);
    }
  });
  it('refuses an empty or too long message, and a closed flight (which can still be read)', () => {
    expect(() => msg.postMessage(s, sv.id, ' \n ', ctx(SV))).toThrow(/Write a message first/);
    expect(() => msg.postMessage(s, sv.id, 'x'.repeat(msg.MAX_MESSAGE + 1), ctx(SV))).toThrow(/limit is 1000/);
    msg.postMessage(s, sv.id, 'Thanks', ctx(SV));
    sv.status = 'Completed';
    expect(() => msg.postMessage(s, sv.id, 'More', ctx(BE))).toThrow(/is closed/);
    expect(msg.threadFor(s, BE, sv.id)).toMatchObject({ canWrite: false, messages: [{ text: 'Thanks' }] });
  });
  it('says when the airline has no account to read it', () => {
    expect(msg.threadFor(s, BE, sv.id).noAccount).toBe(false);
    disableStaff(s, SV.id, 'Left', ctx(ADM));
    expect(msg.threadFor(s, BE, sv.id).noAccount).toBe(true);
  });
});

describe('unread, per reader', () => {
  it('an airline message is new for Backend and for Ops; one reading it leaves the other\'s unread', () => {
    msg.postMessage(s, sv.id, 'Hello', ctx(SV));
    expect([BE, OPS, SV].map((u) => msg.unreadMessages(s, u).count)).toEqual([1, 1, 0]);
    expect(notificationsFor(s, BE)[0]).toMatchObject({ title: 'SV wrote about SV 1821 · 10 Jun', body: 'Hello', link: `#/airline-docs/messages/${encodeURIComponent(sv.id)}` });
    expect(notificationsFor(s, OPS)[0].link).toBe(`#/messages/${encodeURIComponent(sv.id)}`);
    expect(msg.markThreadRead(s, sv.id, ctx(BE))).toBe(2); // the message and the bell
    expect(msg.markThreadRead(s, sv.id, ctx(BE))).toBe(0);
    expect([BE, OPS].map((u) => msg.unreadMessages(s, u).count)).toEqual([0, 1]);
    expect([titles(BE), titles(OPS)]).toEqual([[], ['SV wrote about SV 1821 · 10 Jun']]);
  });
  it('an answer deals with it for both Check In roles, and is new for the airline', () => {
    msg.postMessage(s, sv.id, 'Hello', ctx(SV));
    msg.postMessage(s, sv.id, 'Yes?', ctx(BE));
    expect([BE, OPS, SV].map((u) => msg.unreadMessages(s, u).count)).toEqual([0, 0, 1]);
    expect(titles(OPS)).toEqual([]);
    expect(msg.unreadMessages(s, SV)).toMatchObject({ byFlight: { [sv.id]: 1 }, first: { label: 'SV 1821 · 10 Jun' } });
  });
  it('several messages before they are read are one bell; after reading, a new one', () => {
    msg.postMessage(s, sv.id, 'One', ctx(SV)); msg.postMessage(s, sv.id, 'Two', ctx(SV));
    expect(notificationsFor(s, BE).map((n) => n.body)).toEqual(['Two']);
    msg.markThreadRead(s, sv.id, ctx(BE));
    msg.postMessage(s, sv.id, 'Three', ctx(SV));
    expect(notificationsFor(s, BE).map((n) => [n.body, n.unread])).toEqual([['Three', true], ['Two', false]]);
    expect(notificationsFor(s, OPS)).toHaveLength(1);
  });
  it('conversations: unread first, then the latest', () => {
    msg.postMessage(s, sv.id, 'a', ctx(SV)); msg.postMessage(s, ga.id, 'b', ctx(GA));
    expect(msg.threadsFor(s, BE).map((t) => t.airline_code)).toEqual(['GA', 'SV']);
    msg.markThreadRead(s, ga.id, ctx(BE));
    expect(msg.threadsFor(s, BE).map((t) => [t.airline_code, t.unread])).toEqual([['SV', 1], ['GA', 0]]);
  });
});

describe('the automatic reminders in the thread', () => {
  const at = (h) => new Date(sv.cut_off_at).getTime() - h * H;
  beforeEach(() => {
    be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark\n2700000001,Amal Saeed,K1000001,SV 1821,Burj Al Noor,1,,Aziziyah,,', ctx(BE));
    be.importAirlineFile(s, 'booking_ref,passport,name,flight,boarding_pass_no\nSV1001,K1000001,Amal Saeed,SV 1821,BP1', ctx(BE));
  });
  const run = (h) => airlineDocsTimeline(s, ctx(BE, at(h)));
  const system = () => msg.threadFor(s, OPS, sv.id).messages.filter((m) => m.from === 'system').map((m) => m.title);

  it('holds what the airline was told, in the airline\'s words, and never what only Check In was told', () => {
    run(200); run(71); run(47); run(35);
    expect(system()).toEqual(['SV 1821 · 10 Jun: documents due 8 Jun 06:00', 'Documents due in 23 h: SV 1821 · 10 Jun', 'Your documents are overdue: SV 1821 · 10 Jun', 'Urgent: your documents are 13 h overdue: SV 1821 · 10 Jun']);
    expect(JSON.stringify(s.airlineMessages)).not.toMatch(/Call the airline|No airline documents yet/);
  });
  it('never counts as unread and starts no conversation: the bell already has it', () => {
    run(71);
    expect(titles(SV)).toContain('Documents due in 23 h: SV 1821 · 10 Jun');
    expect(msg.unreadMessages(s, SV).count).toBe(0);
    expect(msg.threadsFor(s, SV)).toEqual([]);
  });
  it('notes once when the documents are complete: the numbers and the printed pack', () => {
    const file = (...tags) => ['booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no', ...tags.map((t) => `SV1001,K1000001,SV 1821,,BP1,${t}`)].join('\n');
    importAirlineDocsFile(s, file('0651000011'), ctx(BE, at(60)));
    expect(system()).toEqual(['Documents still missing: SV 1821 · 10 Jun']);
    importAirlineDocsFile(s, file('0651000022'), ctx(BE, at(59)));
    importAirlineDocsFile(s, file('0651000022'), ctx(BE, at(58)));
    expect(system().filter((t) => /^All numbers received, now the printed pack/.test(t))).toHaveLength(1);
    expect(system().some((t) => /^Documents complete/.test(t))).toBe(false);
    receivePack(s, sv.id, ctx(BE, at(57)));
    importAirlineDocsFile(s, file('0651000022'), ctx(BE, at(56)));
    expect(system().filter((t) => t === 'Documents complete: SV 1821 · 10 Jun')).toHaveLength(1);
  });
  it('the same reminder sent by two devices is shown once', () => {
    run(71);
    s.airlineMessages.push({ ...s.airlineMessages.at(-1), id: 'AMSG-000999' });
    expect(system().filter((t) => /due in 23 h/.test(t))).toHaveLength(1);
  });
});

it('two devices writing at once keep both messages', () => {
  const m = { id: 'AMSG-000001', flight_id: sv.id, at: '2026-06-01T06:00:00.000Z', text: 'mine' };
  s.airlineMessages = [m];
  const theirs = new Map([['airline_messages/AMSG-000001', { data: { ...m, text: 'theirs' } }]]);
  expect(renumberClashes(s, new Map(), theirs)).toEqual([{ from: 'AMSG-000001', to: 'AMSG-000002' }]);
  expect(s.airlineMessages[0]).toMatchObject({ id: 'AMSG-000002', text: 'mine' });
});
