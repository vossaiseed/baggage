import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore } from '../../shared/store.js';
import { createSync, SYNC_META_KEY } from '../../shared/sync/supabaseSync.js';
import { deepEqual, mergeStates } from '../../shared/sync/merge.js';
import { META_TABLE, TABLES } from '../../shared/sync/tables.js';
import { COLLECTIONS } from '../../shared/models.js';
import { fakeSupabase } from '../helpers/fakeSupabase.js';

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
  const net = { offline: false, fail: null };
  const fetch = async (url, init) => {
    if (net.offline) throw new TypeError('Failed to fetch');
    const r = net.fail ? { status: net.fail.status, body: { code: net.fail.code, message: 'nope' } } : db.handle(url.split('/rpc/')[1], JSON.parse(init.body));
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
    expect([s.users.length > 10, s.collectionAreas.length, s.drivers.length, s.trucks.length]).toEqual([true, 3, 3, 3]);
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
