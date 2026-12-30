/**
 * The airline portal's server (docs/airline-security-plan.md, step 1): what leaves it, who may ask, what it can change.
 * The database is the in-memory stand-in; the server code is the one that is deployed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import * as portal from '../../shared/services/airlinePortalService.js';
import * as be from '../../shared/services/backendService.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import { createStaff } from '../../shared/services/staffService.js';
import { notificationsFor } from '../../shared/services/notify.js';
import { postMessage, threadFor, threadsFor } from '../../shared/services/airlineMessageService.js';
import { importAirlineDocsFile, receivePack } from '../../shared/services/airlineDocsService.js';
import { airlineView, COMMAND_NAMES, MAX_CSV, runCommand } from '../../shared/server/airlineGateway.js';
import { ROLE } from '../../shared/constants.js';
import { airlineServer } from '../helpers/airlineServer.js';
import { schedule, withConfig } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const ctx = (user, now = NOW) => ({ user, now });
const DOCS = (...lines) => ['booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no', ...lines].join('\n');
let s; let SV; let GA; let BE; let sv; let ga; let srv; let clock;

beforeEach(() => withConfig({}, () => {
  clock = NOW;
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  const ADM = s.users.find((u) => u.id === 'ADM-001');
  BE = s.users.find((u) => u.id === 'BE-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected\nGA,Garuda Indonesia,126,2,0,20,Connected', ctx(ADM));
  SV = createStaff(s, { role: ROLE.AIRLINE, name: 'Saudia desk', airline_code: 'SV' }, ctx(ADM));
  GA = createStaff(s, { role: ROLE.AIRLINE, name: 'Garuda desk', airline_code: 'GA' }, ctx(ADM));
  schedule(s, [{ code: 'SV 1821', date: '2026-06-10' }, { code: 'GA 981', date: '2026-06-10' }], NOW);
  [sv, ga] = ['SV 1821', 'GA 981'].map((c) => s.flights.find((f) => f.code === c));
  const people = [['2700000001', 'Amal Saeed', 'K1000001', 'SV1001', 'BP7771', 'SV 1821'], ['2700000002', 'Budi Santoso', 'K2000002', 'GA2002', 'BP8882', 'GA 981']];
  be.importNusukFile(s, ['nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', ...people.map(([n, name, p, , , f]) => `${n},${name},${p},${f},Burj Al Noor,1,,Aziziyah,0551234567,`)].join('\n'), ctx(BE));
  be.importAirlineFile(s, ['booking_ref,passport,name,flight,boarding_pass_no', ...people.map(([, name, p, ref, bp, f]) => `${ref},${p},${name},${f},${bp}`)].join('\n'), ctx(BE));
  be.importHajjMissionFile(s, ['passport,name,group_no', ...people.map(([, name, p]) => `${p},${name},G1`)].join('\n'), ctx(BE));
  for (const t of s.travelers) be.matchAndVerify(s, t.id, ctx(BE));
  importAirlineDocsFile(s, DOCS('SV1001,K1000001,SV 1821,,BP7771,0651000011', 'GA2002,K2000002,GA 981,,BP8882,1261000011'), ctx(BE));
  receivePack(s, sv.id, ctx(BE));
  for (const [f, u] of [[sv, SV], [ga, GA]]) { postMessage(s, f.id, `from ${u.airline_code}`, ctx(u)); postMessage(s, f.id, `to ${u.airline_code}`, ctx(BE)); }
  srv = airlineServer(s, {
    'sv@test': { password: 'long password', staffId: SV.id }, 'ga@test': { password: 'x', staffId: GA.id },
    'be@test': { password: 'x', staffId: BE.id }, 'nobody@test': { password: 'x' },
  }, { now: () => clock });
}));

describe('what leaves the server', () => {
  it('nothing of another airline, and nothing private of its own passengers', () => {
    const out = JSON.stringify(airlineView(s, SV));
    expect(out).toContain('Amal Saeed');
    for (const secret of ['GA', 'Budi', 'K1000001', 'K2000002', '27000000', '055123', 'Burj', 'Aziziyah', 'BP7771', '0651000011', '"nusuk', '"mission"', '"pin"', '1234"', 'Tag Assigned', 'seen_backend', 'BE-001']) expect(out, secret).not.toContain(secret);
  });
  it('a field added to a record later stays inside', () => {
    for (const list of [s.flights, s.travelers, s.bags, s.bagTags, s.airlines, s.users, s.airlineMessages, s.notifications]) for (const r of list) r.new_secret = 'LEAK';
    portal.submitDocuments(s, DOCS('SV1001,K1000001,SV 1821,,BP7771,0651000022'), ctx(SV));
    for (const r of s.airlineSubmissions) r.new_secret = 'LEAK';
    sv.airline_docs.new_secret = 'LEAK';
    expect(JSON.stringify(airlineView(s, SV))).not.toContain('LEAK');
  });
  it('the screens show the same from it as from the whole data', () => {
    portal.submitDocuments(s, DOCS('SV1001,K1000001,SV 1821,,BP7771,0651000022', 'X,,GA 981,,,1'), ctx(SV));
    const v = JSON.parse(JSON.stringify(airlineView(s, SV)));
    const me = v.users[0];
    expect(portal.myFlights(v, me, NOW)).toEqual(portal.myFlights(s, SV, NOW));
    expect(portal.mySummary(v, me, NOW)).toEqual(portal.mySummary(s, SV, NOW));
    expect(portal.missingByPassenger(v, me, sv.id)).toEqual(portal.missingByPassenger(s, SV, sv.id));
    expect(portal.submissionsFor(v, me).map((x) => [x.id, x.status, x.refused])).toEqual(portal.submissionsFor(s, SV).map((x) => [x.id, x.status, x.refused]));
    expect(threadFor(v, me, sv.id).messages.map((m) => [m.from, m.author_name, m.text])).toEqual(threadFor(s, SV, sv.id).messages.map((m) => [m.from, m.author_name, m.text]));
    expect(threadsFor(v, me).map((t) => t.unread)).toEqual(threadsFor(s, SV).map((t) => t.unread));
    expect(notificationsFor(v, me).map((n) => n.id)).toEqual(notificationsFor(s, SV).map((n) => n.id));
  });
});

describe('who may ask', () => {
  it('only a signed-in, active airline account; the token decides who, not the request', async () => {
    expect((await srv.ask(null, { op: 'view' })).status).toBe(401);
    expect((await srv.ask('forged@test', { op: 'view' })).status).toBe(401);
    expect((await srv.ask('nobody@test', { op: 'view' })).status).toBe(401); // the person's own user_metadata names an admin: ignored
    expect((await srv.ask('be@test', { op: 'view' })).status).toBe(403);
    const r = await srv.ask('sv@test', { op: 'view', staffId: GA.id, user: { airline_code: 'GA' } });
    expect(r.body.view.users[0].airline_code).toBe('SV');
    expect(JSON.stringify(r.body)).not.toContain('Budi');
  });
  it('disabling the account stops its next request', async () => {
    const { body } = await srv.ask('sv@test', { op: 'view' });
    const row = srv.db.rows.get(`staff_users/${SV.id}`);
    srv.db.handle('app_push', { changes: [{ t: 'staff_users', id: SV.id, data: { ...row.data, status: 'Disabled' }, base: row.v }] });
    expect((await srv.ask('sv@test', { op: 'view', since: body.version })).status).toBe(403);
    expect((await srv.ask('sv@test', { op: 'do', name: 'markPackSent', args: [sv.id] })).status).toBe(403);
  });
});

describe('what it can change', () => {
  it('only the listed actions, and never on another airline\'s flight', async () => {
    expect([...COMMAND_NAMES].sort()).toEqual(['markNotificationsRead', 'markPackSent', 'markThreadRead', 'postMessage', 'submitAirlineFile', 'submitDocuments', 'submitSchedule', 'undoPackSent']);
    const writes = srv.db.writes;
    for (const name of ['receivePack', 'acceptSchedule', 'constructor', '__proto__', 'toString']) expect((await srv.ask('sv@test', { op: 'do', name, args: [sv.id] })).body).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    for (const [name, args] of [['markPackSent', [ga.id]], ['postMessage', [ga.id, 'hi']], ['markThreadRead', [ga.id]]]) expect((await srv.ask('sv@test', { op: 'do', name, args })).body.ok, name).toBe(false);
    for (const args of [undefined, null, 'x', [{ a: 1 }]]) expect((await srv.ask('sv@test', { op: 'do', name: 'submitDocuments', args })).body.ok).toBe(false);
    expect(srv.db.writes).toBe(writes);
    expect(srv.errors).toEqual([]);
    expect(() => runCommand(s, BE, 'markPackSent', [sv.id], NOW)).toThrow(/Only an airline account/);
  });
  it('a documents file: its own lines go in, the others come back refused; only changed rows are written', async () => {
    const before = new Map([...srv.db.rows].map(([k, r]) => [k, r.v]));
    const r = await srv.ask('sv@test', { op: 'do', name: 'submitDocuments', args: [DOCS('SV1001,K1000001,SV 1821,,BP7771,0651000022', 'GA2002,K2000002,GA 981,,BP8882,1261000022'), 'docs.csv'] });
    expect(r.body).toMatchObject({ ok: true, result: { status: 'Imported', file_name: 'docs.csv', result: { accepted: 1 } } });
    expect(r.body.result.refused).toHaveLength(1);
    expect(srv.db.table('bag_tags').map((t) => t.lpn)).toContain('0651000022');
    expect(srv.db.table('bag_tags').map((t) => t.lpn)).not.toContain('1261000022');
    const touched = [...srv.db.rows].filter(([k, x]) => before.get(k) !== x.v).map(([k]) => k);
    expect(touched.some((k) => k === `flights/${ga.id}` || k.startsWith('staff_users/') || k.startsWith('airlines/'))).toBe(false);
  });
  it('a file refused whole is still kept in the history', async () => {
    const r = await srv.ask('sv@test', { op: 'do', name: 'submitDocuments', args: [DOCS('GA2002,,GA 981,,,1261000022')] });
    expect(r.body).toMatchObject({ ok: false, message: expect.stringMatching(/send only SV flights/) });
    expect(r.body.view.airlineSubmissions.map((x) => x.status)).toEqual(['Not accepted']);
    expect(srv.db.table('airline_submissions')).toHaveLength(1);
  });
  it('someone saves in between: the action runs again on the new data, and neither change is lost', async () => {
    srv.beforePush = () => {
      const row = srv.db.rows.get(`flights/${sv.id}`);
      srv.db.handle('app_push', { changes: [{ t: 'flights', id: sv.id, data: { ...row.data, route: 'changed by Ops' }, base: row.v }] });
    };
    s.flights.find((f) => f.id === sv.id).airline_pack_received = null;
    srv = Object.assign(airlineServer(s, { 'sv@test': { password: 'x', staffId: SV.id } }, { now: () => clock }), { beforePush: srv.beforePush });
    expect((await srv.ask('sv@test', { op: 'do', name: 'markPackSent', args: [sv.id] })).body.ok).toBe(true);
    const f = srv.db.rows.get(`flights/${sv.id}`).data;
    expect([f.route, !!f.airline_pack_sent]).toEqual(['changed by Ops', true]);
    expect(srv.calls.filter((c) => c === 'app_push')).toHaveLength(2);
  });
  it('too large, not JSON, wrong method: refused; the browser\'s own check is answered', async () => {
    expect((await srv.ask('sv@test', { op: 'do', name: 'submitDocuments', args: ['x'.repeat(MAX_CSV + 1)] })).body).toMatchObject({ ok: false, code: 'TOO_LARGE' });
    expect((await srv.ask('sv@test', 'x'.repeat(MAX_CSV * 2))).status).toBe(413);
    expect((await srv.ask('sv@test', 'not json')).status).toBe(400);
    expect((await srv.ask('sv@test', null)).status).toBe(400);
    expect((await srv.ask('sv@test', null, 'GET')).status).toBe(405);
    expect((await srv.ask(null, null, 'OPTIONS')).status).toBe(204);
  });
  it('a fault on the server says nothing about it', async () => {
    srv.beforePush = () => { throw new Error('password=hunter2 at row 5'); };
    const r = await srv.ask('sv@test', { op: 'do', name: 'postMessage', args: [sv.id, 'hello'] });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/hunter2|row 5/);
    expect(srv.errors).toHaveLength(1);
  });
});

describe('asking for what changed', () => {
  it('answers "unchanged" without reading the data, until something changes', async () => {
    const { body } = await srv.ask('sv@test', { op: 'view' });
    srv.calls.length = 0;
    const again = (await srv.ask('sv@test', { op: 'view', since: (await srv.ask('sv@test', { op: 'view' })).body.version })).body;
    expect(again.unchanged).toBe(true);
    await srv.ask('ga@test', { op: 'do', name: 'postMessage', args: [ga.id, 'x'] });
    expect((await srv.ask('sv@test', { op: 'view', since: body.version })).body.view).toBeTruthy();
  });
  it('sends the airline its reminder when it opens the portal, once', async () => {
    clock = new Date(ga.cut_off_at).getTime() - 47 * 3600e3;
    const bell = async () => (await srv.ask('ga@test', { op: 'view' })).body.view.notifications.filter((n) => /Documents incomplete at the deadline/.test(n.title)).length;
    expect(await bell()).toBe(1);
    expect(await bell()).toBe(1);
  });
  it('data written by an older app: it may be read, not changed', async () => {
    const row = srv.db.rows.get('app_meta/__v');
    srv.db.handle('app_push', { changes: [{ t: 'app_meta', id: '__v', data: row.data - 1, base: row.v }] });
    const writes = srv.db.writes;
    expect((await srv.ask('sv@test', { op: 'view' })).status).toBe(200);
    expect((await srv.ask('sv@test', { op: 'do', name: 'markPackSent', args: [sv.id] })).body).toMatchObject({ code: 'UPDATING' });
    expect(srv.db.writes).toBe(writes);
  });
});
