/**
 * A stand-in for `app_pull` / `app_push` (docs/supabase-schema.sql), in memory, for unit and browser tests.
 * Same rules: every change gets the next number; a save is all-or-nothing and refused if any record was
 * based on an out-of-date copy.
 */
export function fakeSupabase() {
  const db = {
    /** `table/id` -> { t, id, data, v, s } */
    rows: new Map(),
    gone: [],
    version: 0,
    writes: 0,
    /** @returns {any[]} the records in one table */
    table: (t) => [...db.rows.values()].filter((r) => r.t === t).map((r) => r.data),
    /** @param {'app_pull'|'app_push'|'app_latest'} fn @param {any} body @returns {{status:number, body:any}} */
    handle(fn, body) {
      if (fn === 'app_latest') return { status: 200, body: db.version };
      if (fn === 'app_pull') {
        const newer = (r) => r.v > body.since;
        return { status: 200, body: JSON.parse(JSON.stringify({ rows: [...db.rows.values()].filter(newer), gone: db.gone.filter(newer) })) };
      }
      const stale = body.changes.filter((c) => (db.rows.get(`${c.t}/${c.id}`)?.v ?? null) !== c.base);
      if (stale.length) return { status: 200, body: { ok: false, stale } };
      const done = body.changes.map((c) => {
        const key = `${c.t}/${c.id}`;
        if (c.data === null) {
          db.rows.delete(key);
          db.gone.push({ t: c.t, id: c.id, v: ++db.version });
          return { t: c.t, id: c.id, v: null };
        }
        const s = db.rows.get(key)?.s ?? ++db.version;
        db.rows.set(key, { t: c.t, id: c.id, data: JSON.parse(JSON.stringify(c.data)), v: ++db.version, s });
        return { t: c.t, id: c.id, v: db.version };
      });
      db.writes += 1;
      return { status: 200, body: { ok: true, done } };
    },
  };
  return db;
}
