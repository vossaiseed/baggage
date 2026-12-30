import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore } from '../../shared/store.js';
import { createSync, SYNC_META_KEY } from '../../shared/sync/supabaseSync.js';
import { deepEqual, mergeStates } from '../../shared/sync/merge.js';
import { META_TABLE, TABLES } from '../../shared/sync/tables.js';
import { COLLECTIONS } from '../../shared/models.js';
import { fakeSupabase } from '../helpers/fakeSupabase.js';
import * as tv from '../../shared/services/travelerService.js';
import * as be from '../../shared/services/backendService.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); } };
};

const running = [];
afterEach(() => { running.splice(0).forEach((d) => d.sync.stop()); });

/** One phone or laptop: its own local storage and store, syncing to `db`. */
function device(db, { storage = memory(), demoData = true } = {}) {
  const store = createStore({ storage, baseAccounts: true, demoData });
  store.get();
  let redraws = 0;
  const statuses = [];
  const net = { offline: false, fail: null, loseAnswer: false };
  const fetch = async (url, init) => {
    if (net.offline) throw new TypeError('Failed to fetch');
    const r = net.fail ? { status: net.fail.status, body: { code: net.fail.code, message: 'nope' } } : db.handle(url.split('/rpc/')[1], JSON.parse(init.body));
    // saved in the database, but the reply never arrives
    if (net.loseAnswer && url.endsWith('app_push')) throw new TypeError('Failed to fetch');
    return { ok: r.status < 300, status: r.status, json: async () => r.body };
  };
  const sync = createSync({
    url: 'https://example.supabase.co', key: 'sb_publishable_test', store, storage, fetch,
    debounceMs: 100000, // tests call syncNow themselves
    onRemote: () => { redraws += 1; },
    onStatus: (s) => statuses.push(s),
  });
  const d = { store, sync, storage, statuses, net, get redraws() { return redraws; }, get state() { return store.get(); } };
  running.push(d);
  return d;
}

const nameOf = (d, i) => d.state.travelers[i].name;
const rename = (d, i, name) => { d.state.travelers[i].name = name; d.store.save(); };

describe('tables', () => {
  it('every list in the state has a table, and the SQL creates every one', () => {
    expect(TABLES.map(([key]) => key).sort()).toEqual([...COLLECTIONS].sort());
    const sql = readFileSync(new URL('../../docs/supabase-schema.sql', import.meta.url), 'utf8');
    for (const [, table, fields] of [...TABLES, [null, META_TABLE, []]]) {
      expect(sql, table).toContain(`create table if not exists public.${table} (`);
      for (const f of fields) expect(sql, `${table}.${f}`).toContain(`data->>'${f.split(':').pop()}'`);
    }
  });

  it('the website can only call the two functions, never a table', () => {
    const sql = readFileSync(new URL('../../docs/supabase-schema.sql', import.meta.url), 'utf8');
    expect(sql).not.toMatch(/grant (select|insert|update|delete|all)[^;]*\bto anon\b/i);
    expect(sql.match(/grant execute on function [^;]+ to anon;/g)).toHaveLength(2);
  });
});

describe('merge', () => {
  it('ignores key order, which the database does not keep', () => {
    expect(deepEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(deepEqual([1, 2], [2, 1])).toBe(false);
  });

  it('keeps both sides’ changes, field by field, and lets mine win on a true clash', () => {
    const base = { bags: [{ id: 'B1', status: 'a', weight: 1 }, { id: 'B2', status: 'a' }] };
    const local = { bags: [{ id: 'B1', status: 'a', weight: 20 }, { id: 'B2', status: 'mine' }] };
    const remote = { bags: [{ id: 'B1', status: 'b', weight: 1 }, { id: 'B2', status: 'theirs' }, { id: 'B3', status: 'new' }] };
    expect(mergeStates(base, local, remote).bags).toEqual([
      { id: 'B1', status: 'b', weight: 20 }, { id: 'B2', status: 'mine' }, { id: 'B3', status: 'new' },
    ]);
  });

  it('keeps log rows both added, drops rows one side removed, knows airlines by code, never lowers a counter', () => {
    const base = { flights: [{ id: 'F1' }], notifications: [], airlines: [{ code: 'SV', name: 'a' }], counters: { notification: 4 } };
    const local = { flights: [], notifications: [{ id: 'N5', title: 'mine' }], airlines: [{ code: 'SV', name: 'mine' }], counters: { notification: 5 } };
    const remote = { flights: [{ id: 'F1' }, { id: 'F2' }], notifications: [{ id: 'N5', title: 'theirs' }], airlines: [{ code: 'SV', name: 'a' }, { code: 'GA' }], counters: { notification: 7 } };
    const out = mergeStates(base, local, remote);
    expect(out.flights).toEqual([{ id: 'F2' }]);
    expect(out.notifications.map((n) => n.title)).toEqual(['theirs', 'mine']);
    expect(out.airlines).toEqual([{ code: 'SV', name: 'mine' }, { code: 'GA' }]);
    expect(out.counters.notification).toBe(7);
  });
});

describe('starting empty', () => {
  it('without demo data there are staff, areas, drivers and trucks — and no pilgrims, flights or bags', () => {
    const s = createStore({ storage: memory(), baseAccounts: true, demoData: false }).get();
    expect([s.travelers, s.flights, s.airlines, s.bags, s.bagTags, s.residences, s.collectionAssignments, s.collectionSlots, s.notifications, s.auditLog].map((l) => l.length)).toEqual(Array(10).fill(0));
    expect([s.users.filter((u) => u.status !== 'Disabled').length, s.collectionAreas.length, s.drivers.length, s.trucks.length]).toEqual([8, 3, 3, 3]); // one active account for each of the 8 login roles
  });

  it('a browser still holding the old demo set is cleared once, and “reset” stays empty', () => {
    const storage = memory();
    createStore({ storage, baseAccounts: true, demoData: true }).get();
    const store = createStore({ storage, baseAccounts: true, demoData: false });
    expect(store.get().travelers).toHaveLength(0);
    store.get().flights.push({ id: 'F-mine', code: 'SV 1' });
    store.save();
    expect(createStore({ storage, baseAccounts: true, demoData: false }).get().flights.map((f) => f.id)).toEqual(['F-mine']);
    expect(store.reset().flights).toHaveLength(0);
  });
});

describe('Supabase sync', () => {
  it('the first device fills the empty database, one row per record; a second one takes that copy', async () => {
    const db = fakeSupabase();
    const a = device(db);
    rename(a, 0, 'From device A');
    await a.sync.syncNow();
    expect(db.table('travelers')).toHaveLength(14);
    expect(db.table('travelers')[0].name).toBe('From device A');
    const b = device(db);
    await b.sync.syncNow();
    expect(nameOf(b, 0)).toBe('From device A');
    expect(b.redraws).toBe(1);
    expect(db.writes).toBe(1); // joining writes nothing back
  });

  it('sends only the record that changed; an idle poll and an empty save write and redraw nothing', async () => {
    const db = fakeSupabase();
    const a = device(db);
    await a.sync.syncNow();
    const b = device(db);
    await b.sync.syncNow();
    const before = db.version;
    rename(a, 1, 'Updated');
    await a.sync.syncNow();
    expect(db.version).toBe(before + 1);
    await b.sync.syncNow();
    expect(nameOf(b, 1)).toBe('Updated');
    const [writes, redraws] = [db.writes, b.redraws];
    await a.sync.syncNow();
    await b.sync.syncNow();
    b.store.save();
    await b.sync.syncNow();
    expect([db.writes, b.redraws]).toEqual([writes, redraws]);
  });

  it('saving on an old copy merges instead of wiping the other device’s work — even on the same record', async () => {
    const db = fakeSupabase();
    const a = device(db);
    await a.sync.syncNow();
    const b = device(db);
    await b.sync.syncNow();
    rename(a, 0, 'A was here');
    await a.sync.syncNow();
    b.state.travelers[0].boarding_pass_no = 'BP-FROM-B'; // b has not seen A's change yet
    rename(b, 1, 'B was here');
    await b.sync.syncNow();
    await a.sync.syncNow();
    for (const d of [a, b]) {
      expect([nameOf(d, 0), d.state.travelers[0].boarding_pass_no, nameOf(d, 1)]).toEqual(['A was here', 'BP-FROM-B', 'B was here']);
    }
  });

  it('adds and removals travel both ways', async () => {
    const db = fakeSupabase();
    const a = device(db, { demoData: false });
    await a.sync.syncNow();
    const b = device(db, { demoData: false });
    await b.sync.syncNow();
    a.state.airlines.push({ code: 'SV', name: 'Saudia' });
    a.store.save();
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(b.state.airlines.map((x) => x.code)).toEqual(['SV']);
    b.state.airlines.length = 0;
    b.store.save();
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect([a.state.airlines.length, db.table('airlines').length]).toEqual([0, 0]);
  });

  it('keeps unsent changes while offline, even across a reload, and sends them later', async () => {
    const db = fakeSupabase();
    const a = device(db, { demoData: false });
    await a.sync.syncNow();
    const b = device(db, { demoData: false });
    await b.sync.syncNow();
    b.net.offline = true;
    b.state.airlines.push({ code: 'GA', name: 'Typed with no signal' }); // the first record of an empty list
    b.store.save();
    await b.sync.syncNow();
    expect(b.sync.status).toBe('offline');
    b.sync.stop(); // the tab is closed
    a.state.airlines.push({ code: 'PK', name: 'Meanwhile' });
    a.store.save();
    await a.sync.syncNow();
    const reopened = device(db, { storage: b.storage, demoData: false });
    await reopened.sync.syncNow();
    expect(db.table('airlines').map((x) => x.code).sort()).toEqual(['GA', 'PK']);
    expect(reopened.state.airlines.map((x) => x.code).sort()).toEqual(['GA', 'PK']);
    expect(JSON.parse(reopened.storage.getItem(SYNC_META_KEY))).toEqual({});
  });

  it('runs the upgrade steps on data an older version wrote, and saves the result', async () => {
    const db = fakeSupabase();
    await device(db, { demoData: false }).sync.syncNow();
    // what a database filled before Transport Staff was retired looks like
    db.rows.get('staff_users/TS-001').data = { id: 'TS-001', employee_id: 'TS-001', name: 'Hamza', role: 'transport_staff', pin: '1234', status: 'Active' };
    db.rows.delete('app_meta/__v');
    const later = device(db, { demoData: false });
    await later.sync.syncNow();
    const inDb = db.table('staff_users').find((u) => u.id === 'TS-001');
    expect([inDb.role, inDb.status]).toEqual(['transport_staff_legacy', 'Disabled']);
    expect(later.state.users.find((u) => u.id === 'TS-001').status).toBe('Disabled');
    expect(db.rows.get('app_meta/__v').data).toBe(later.state.__v);
  });

  it('shares the Admin’s item list, keeps two Admins’ changes, and “Reset” clears it everywhere', async () => {
    const db = fakeSupabase();
    const a = device(db, { demoData: false });
    await a.sync.syncNow();
    const b = device(db, { demoData: false });
    await b.sync.syncNow();
    const add = (d, name) => { d.state.itemTypes = { ...d.state.itemTypes, [name]: { dangerous: false, hidden: false } }; d.store.save(); };
    add(a, 'Hoverboard');
    add(b, 'Drone');
    for (const d of [a, b, a]) await d.sync.syncNow();
    for (const d of [a, b]) expect(Object.keys(d.state.itemTypes).sort()).toEqual(['Drone', 'Hoverboard']);
    b.store.reset();
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect([a.state.itemTypes, b.state.itemTypes]).toEqual([{}, {}]);
  });

  it('a copy saved before the list existed takes the one in the database', async () => {
    const db = fakeSupabase();
    const a = device(db, { demoData: false });
    a.state.itemTypes = { Drone: { dangerous: true, hidden: false } };
    a.store.save();
    await a.sync.syncNow();
    const storage = memory();
    const old = createStore({ storage, baseAccounts: true, demoData: false });
    delete old.get().itemTypes;
    old.save();
    const b = device(db, { storage, demoData: false });
    await b.sync.syncNow();
    expect(b.state.itemTypes).toEqual({ Drone: { dangerous: true, hidden: false } });
  });

  it('“Reset” replaces everyone’s copy', async () => {
    const db = fakeSupabase();
    const a = device(db, { demoData: false });
    await a.sync.syncNow();
    a.state.flights.push({ id: 'F1', code: 'SV 1' });
    a.store.save();
    await a.sync.syncNow();
    const b = device(db, { demoData: false });
    await b.sync.syncNow();
    b.store.reset();
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect([a.state.flights.length, db.table('flights').length]).toEqual([0, 0]);
  });

  it('says why when it cannot work, and the app carries on locally', async () => {
    for (const [fail, status] of [[{ status: 404, code: 'PGRST202' }, 'no-table'], [{ status: 401 }, 'refused'], [{ status: 500 }, 'offline']]) {
      const db = fakeSupabase();
      const a = device(db);
      a.net.fail = fail;
      rename(a, 0, 'Still works');
      await a.sync.syncNow();
      expect(a.sync.status).toBe(status);
      expect(a.sync.pending).toBe(true);
      expect(nameOf(a, 0)).toBe('Still works');
    }
  });
});

describe('two devices creating records before either has seen the other', () => {
  /** Two devices that have both taken the same copy. */
  async function pair() {
    const db = fakeSupabase();
    const a = device(db);
    await a.sync.syncNow();
    const b = device(db);
    await b.sync.syncNow();
    const settle = async () => { for (let i = 0; i < 2; i += 1) { await a.sync.syncNow(); await b.sync.syncNow(); } };
    return { db, a, b, settle };
  }
  const live = (s, t) => s.flights.find((f) => f.id === t.flight_id)?.status !== 'Cancelled';
  /** Two travelers with nothing booked yet. */
  function twoUnbooked(s) {
    const free = s.travelers.filter((t) => live(s, t) && t.residence_id && s.residences.find((r) => r.id === t.residence_id)?.collection_area_id
      && !s.collectionAssignments.some((x) => x.traveler_id === t.id) && tv.collectionOpenFor(s.flights.find((f) => f.id === t.flight_id)));
    if (free.length < 2) throw new Error('the seed has no two unbooked travelers');
    return { first: free[0].id, second: free[1].id };
  }
  const book = (d, travelerId, bags) => {
    tv.openCollection(d.state, travelerId, { bags }, { system: true });
    d.store.save();
  };
  const bagsOf = (d, travelerId) => d.state.bags.filter((x) => x.traveler_id === travelerId);
  const repeated = (values) => values.filter((v, i) => v && values.indexOf(v) !== i);
  const byId = (list) => [...list].sort((x, y) => x.id.localeCompare(y.id));
  const expectSameData = (a, b) => {
    for (const k of ['bags', 'bagTags', 'collectionAssignments']) expect(deepEqual(byId(a.state[k]), byId(b.state[k])), k).toBe(true);
  };

  it('keeps both bookings, under different numbers', async () => {
    const { db, a, b, settle } = await pair();
    const { first, second } = twoUnbooked(a.state);
    book(a, first, 2);
    book(b, second, 1);
    await settle();

    expect([bagsOf(a, first).length, bagsOf(a, second).length]).toEqual([2, 1]);
    expect(repeated(a.state.bags.map((x) => x.id))).toEqual([]);
    expect(a.state.collectionAssignments.filter((x) => [first, second].includes(x.traveler_id))).toHaveLength(2);
    expect(repeated(a.state.collectionAssignments.map((x) => x.id))).toEqual([]);
    expectSameData(a, b);

    const writes = db.writes; // settled: nothing left to say
    await settle();
    expect(db.writes).toBe(writes);
  });

  it('two Backend desks verifying at once never share an airline tag', async () => {
    const { a, b, settle } = await pair();
    const desk = (d) => ({ user: d.state.users.find((u) => u.id === 'BE-001') });
    const [first, second] = a.state.travelers
      .filter((t) => live(a.state, t) && !t.data_verified && t.residence_id && be.matchStatus(t).status === 'matched').map((t) => t.id);
    for (const id of [first, second]) if (!bagsOf(a, id).length) book(a, id, 1);
    await settle();

    be.matchAndVerify(a.state, first, desk(a));
    a.store.save();
    be.matchAndVerify(b.state, second, desk(b));
    b.store.save();
    await settle();

    const verified = [...bagsOf(a, first), ...bagsOf(a, second)];
    expect(verified.every((x) => x.airline_tag_no)).toBe(true);
    expect(repeated(a.state.bags.map((x) => x.airline_tag_no))).toEqual([]);
    // every tag record still says what its bag says
    for (const tag of a.state.bagTags.filter((t) => verified.some((x) => x.id === t.bag_id))) {
      const bag = verified.find((x) => x.id === tag.bag_id);
      expect(bag.airline_tag_no).toBe(tag.lpn);
    }
    expectSameData(a, b);
  });

  it('does the same for a booking made with no signal and sent after a reload', async () => {
    const { db, a, b, settle } = await pair();
    const { first, second } = twoUnbooked(a.state);
    b.net.offline = true;
    book(b, second, 1);
    await b.sync.syncNow();
    b.sync.stop(); // the tab is closed
    book(a, first, 2);
    await a.sync.syncNow();

    const reopened = device(db, { storage: b.storage });
    await reopened.sync.syncNow();
    await a.sync.syncNow();
    expect([bagsOf(a, first).length, bagsOf(a, second).length]).toEqual([2, 1]);
    expectSameData(a, reopened);
    await settle();
  });

  it('does not copy a booking whose save was answered too late to hear', async () => {
    const { db, a } = await pair();
    const { first } = twoUnbooked(a.state);
    book(a, first, 2);
    a.net.loseAnswer = true;
    await a.sync.syncNow();
    a.net.loseAnswer = false;
    await a.sync.syncNow();
    expect(db.table('bags').filter((x) => x.traveler_id === first)).toHaveLength(2);
    expect(db.table('collection_assignments').filter((x) => x.traveler_id === first)).toHaveLength(1);
  });
});

describe('two tabs of one browser', () => {
  const KEY = 'rabel_v7';
  async function tabs() {
    const db = fakeSupabase();
    const a = device(db);
    await a.sync.syncNow();
    const b = device(db, { storage: a.storage });
    await b.sync.syncNow();
    /** what the browser's "storage" event does in the tab that did not save */
    const hear = (tab) => tab.store.follow(a.storage.getItem(KEY));
    return { db, a, b, hear };
  }
  const names = (db) => db.table('travelers').map((t) => t.name);

  it('keeps both tabs\' offline work, even when they are closed before reconnecting', async () => {
    const { db, a, b, hear } = await tabs();
    a.net.offline = true;
    b.net.offline = true;
    rename(a, 0, 'from tab A');
    hear(b);
    rename(b, 1, 'from tab B');
    hear(a);
    await a.sync.syncNow();
    await b.sync.syncNow();
    a.sync.stop();
    b.sync.stop();

    const reopened = device(db, { storage: a.storage });
    await reopened.sync.syncNow();
    expect(names(db)).toEqual(expect.arrayContaining(['from tab A', 'from tab B']));
  });

  it('sends a change whose own tab closed first, keeping what another device did meanwhile', async () => {
    const { db, a, b, hear } = await tabs();
    const other = device(db);
    await other.sync.syncNow();
    a.net.offline = true;
    rename(a, 0, 'from the closed tab');
    hear(b);
    a.sync.stop();
    rename(other, 1, 'from another device');
    await other.sync.syncNow();

    await b.sync.syncNow();
    await other.sync.syncNow();
    expect(names(db)).toEqual(expect.arrayContaining(['from the closed tab', 'from another device']));
    expect([b, other].map((d) => [nameOf(d, 0), nameOf(d, 1)])).toEqual([['from the closed tab', 'from another device'], ['from the closed tab', 'from another device']]);
  });

  it('does nothing when the copy is the one it already has', async () => {
    const { a, b, hear } = await tabs();
    rename(a, 0, 'once');
    expect([hear(b), hear(b)]).toEqual([true, false]);
  });
});

describe('a tab still running an older version of the app', () => {
  it('leaves alone the rows of a table, or a shared setting, it does not know', async () => {
    const db = fakeSupabase();
    const put = (t, id, data) => db.handle('app_push', { changes: [{ t, id, data, base: null }] });
    const old = device(db);
    await old.sync.syncNow();
    put('table_added_later', 'NEW-1', { id: 'NEW-1' }); // seen by a later pull
    put(META_TABLE, 'settingAddedLater', { on: true });
    await old.sync.syncNow();
    rename(old, 0, 'any save');
    await old.sync.syncNow();
    const reopened = device(db); // and by the first pull of a tab
    await reopened.sync.syncNow();
    rename(reopened, 0, 'another save');
    await reopened.sync.syncNow();
    expect(db.gone).toEqual([]);
    expect(db.table('table_added_later')).toEqual([{ id: 'NEW-1' }]);
    expect(db.table(META_TABLE)).toContainEqual({ on: true });
    expect(db.table('travelers').map((t) => t.name)).toContain('another save');
    expect(reopened.statuses.every((x) => x === 'ok')).toBe(true);
  });
});
