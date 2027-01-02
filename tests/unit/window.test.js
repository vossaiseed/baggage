import { describe, it, expect } from 'vitest';
import { windowFor, stageAt, collectionOpen, collectionPriority, forecast, computeAlerts } from '../../shared/time/window.js';
import { makeFlight } from '../../shared/models.js';

const H = 3600e3;
const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const at = (h) => new Date(NOW + h * H).toISOString();

describe('12-hour window', () => {
  it('splits into 8 h collection, 2 h warehouse, 2 h drive ending at cut-off', () => {
    const w = windowFor(at(12));
    expect(w.start).toBe(at(0));
    expect(w.collection).toEqual({ start: at(0), end: at(8) });
    expect(w.warehouse).toEqual({ start: at(8), end: at(10) });
    expect(w.drive).toEqual({ start: at(10), end: at(12) });
    expect(w.redAt).toBe(new Date(NOW + 11.5 * H).toISOString());
  });
  it('makeFlight derives window_start_at = cut-off − 12 h', () => {
    expect(makeFlight({ id: 'F', cut_off_at: at(12) }).window_start_at).toBe(at(0));
  });
  it('stageAt', () => {
    const c = at(12);
    expect([stageAt(at(-1), c), stageAt(at(1), c), stageAt(at(9), c), stageAt(at(11), c), stageAt(at(13), c)]).toEqual(['before', 'collection', 'warehouse', 'drive', 'after']);
  });
  it('residence collection is open until the 8 h collection window ends (cut-off − 4 h)', () => {
    expect(collectionOpen(at(12), at(7))).toBe(true);
    expect(collectionOpen(at(12), at(8))).toBe(false);
  });
});

describe('24-hour forecast & priority', () => {
  const f = (id, h, extra = {}) => ({ id, cut_off_at: at(h), status: 'Scheduled', ...extra });
  const bags = (flight, n, status = 'Declared') => Array.from({ length: n }, (_, i) => ({ id: `${flight}-${i}`, flight_id: flight, status }));

  it('ranks earliest cut-off first, tie -> more bags still to move', () => {
    const r = forecast([f('C', 10), f('A', 5), f('B', 5)], [...bags('A', 2), ...bags('B', 7), ...bags('C', 1)], NOW);
    expect(r.map((x) => [x.id, x.priority_rank])).toEqual([['B', 1], ['A', 2], ['C', 3]]);
  });
  it('accounted bags do not count towards "still to move"', () => {
    const r = forecast([f('A', 5), f('B', 5)], [...bags('A', 5, 'Loaded on Aircraft'), ...bags('B', 1)], NOW);
    expect(r[0].id).toBe('B');
  });
  it('excludes flights beyond 24 h, in the past, cancelled and completed', () => {
    const r = forecast([f('far', 25), f('past', -1), f('x', 3, { status: 'Cancelled' }), f('y', 3, { status: 'Completed' }), f('ok', 24)], [], NOW);
    expect(r.map((x) => x.id)).toEqual(['ok']);
  });
});

describe('alerts', () => {
  const flight = { id: 'F', cut_off_at: at(12), status: 'Scheduled' };
  const bag = (status) => ({ id: Math.random().toString(), flight_id: 'F', status });

  it('no alert while on time', () => expect(computeAlerts(at(3), flight, [bag('Declared')])).toEqual([]));
  it('amber when collection is past its 8 h slot with bags not yet on a collection truck', () => {
    const a = computeAlerts(at(8.5), flight, [bag('Checked-in'), bag('Loaded to Collection Truck')]);
    expect(a).toEqual([expect.objectContaining({ level: 'amber', stage: 'collection', count: 1 })]);
  });
  it('red when bags are not at the airport by cut-off − 30 min', () => {
    expect(computeAlerts(at(11.4), flight, [bag('In Transit to Airport')]).some((x) => x.level === 'red')).toBe(false);
    const a = computeAlerts(at(11.5), flight, [bag('In Transit to Airport'), bag('Received at Airport')]);
    expect(a.find((x) => x.level === 'red')).toMatchObject({ count: 1 });
  });
  it('cancelled flights raise no alerts', () => expect(computeAlerts(at(11.9), { ...flight, status: 'Cancelled' }, [bag('Declared')])).toEqual([]));
});

describe('collection priority (Backend → Check-in and the Check-in Staff home)', () => {
  const T = new Date('2026-06-01T12:00:00Z').getTime();
  const H1 = 3600e3;
  const row = (code, cutInHours, visits, { area = 'A', pending = visits } = {}) => ({
    flight: { id: code, code, cut_off_at: cutInHours === null ? null : new Date(T + cutInHours * H1).toISOString() },
    visits: visits ? [{ areaId: area, count: visits }] : [], pending,
  });
  const one = [{ id: 'C1', areaId: null }];
  const rank = (rows, team = one) => collectionPriority(rows, team, { now: T, minutesPerVisit: 30 });
  const show = (rows, team) => rank(rows, team).map((r) => [r.flight.code, r.band, r.priority]);

  it('the band changes exactly at cut-off − 12 h and cut-off − 4 h, and stays overdue past the cut-off', () => {
    const band = (h) => rank([row('F', h, 1)])[0].band;
    expect(band(12 + 1 / 60)).toBe('upcoming');
    expect(band(12)).toBe('open');
    expect(band(4.5)).toBe('open'); // exactly the 30 minutes one visit needs
    expect(band(4.4)).toBe('at_risk');
    expect(band(4)).toBe('overdue');
    expect(band(0)).toBe('overdue');
    expect(band(-3)).toBe('overdue');
    expect(band(null)).toBe('upcoming');
  });
  it('orders by band, then cut-off, then most visits left, then code; finished flights sink and have no number', () => {
    expect(show([row('DONE', 1, 0), row('UP', 20, 1), row('B', 9, 1), row('A', 9, 1), row('BIG', 9, 2), row('LATE', -7, 3)], [{ id: 'C1', areaId: null }])).toEqual([
      ['LATE', 'overdue', 1], ['BIG', 'open', 2], ['A', 'open', 3], ['B', 'open', 4], ['UP', 'upcoming', 5], ['DONE', 'done', null],
    ]);
  });
  it('bags checked in but not handed over keep a flight unfinished, without needing visit time', () => {
    expect(rank([row('F', 6, 0, { pending: 1 })])[0]).toMatchObject({ band: 'open', priority: 1, visitsLeft: 0 });
    expect(rank([row('F', 3, 0, { pending: 1 })])[0].band).toBe('overdue');
  });
  it('a collector shared by two flights counts for the earlier cut-off first', () => {
    const rows = [row('FIRST', 6, 3), row('SECOND', 6.5, 4)]; // 1.5 h of work in 2 h; then 2 h of work in 2.5 h
    expect(rank([rows[1]])[0].band).toBe('open'); // alone it fits
    const both = rank(rows);
    expect(both.map((r) => [r.flight.code, r.band, r.waitsForOthers])).toEqual([['SECOND', 'at_risk', true], ['FIRST', 'open', false]]);
    expect(rank(rows, [...one, { id: 'C2', areaId: null }]).every((r) => r.band === 'open')).toBe(true); // a second collector solves it
  });
  it('only collectors who work the area count; an area with nobody is at risk', () => {
    const area = [{ id: 'C1', areaId: 'B' }];
    expect(rank([row('F', 11, 1)], area)[0]).toMatchObject({ band: 'at_risk', collectors: 0 });
    expect(rank([row('F', 11, 1, { area: 'B' })], area)[0]).toMatchObject({ band: 'open', collectors: 1, minutesNeeded: 30 });
  });
  it('a flight past its cut-off takes no collector time from the live ones', () => {
    expect(show([row('GONE', -1, 50), row('LIVE', 5, 2)])).toEqual([['GONE', 'overdue', 1], ['LIVE', 'open', 2]]);
  });
  it('shares several areas out together: the order of the areas changes nothing', () => {
    const mixed = [{ id: 'ALL', areaId: null }, { id: 'AZ', areaId: 'AZ' }];
    const areas = [{ areaId: 'AZ', count: 4 }, { areaId: 'AW', count: 1 }, { areaId: 'SH', count: 1 }]; // 3 h for two people
    for (const visits of [areas, [...areas].reverse(), [areas[1], areas[0], areas[2]]]) {
      expect(rank([{ ...row('F', 5.75, 6), visits }], mixed)[0]).toMatchObject({ band: 'open', minutesToFinish: 90, minutesNeeded: 90, waitsForOthers: false });
    }
  });
  it('still at risk when one area alone is too much, and that is not called waiting for other flights', () => {
    const visits = [{ areaId: 'AZ', count: 1 }, { areaId: 'SH', count: 5 }]; // only ALL can go to SH: 2.5 h in 2 h
    expect(rank([{ ...row('F', 6, 6), visits }], [{ id: 'ALL', areaId: null }, { id: 'AZ', areaId: 'AZ' }])[0]).toMatchObject({ band: 'at_risk', minutesToFinish: 150, minutesNeeded: 150, waitsForOthers: false });
  });
  it('an area’s own people go first, so whoever works everywhere stays free for the next flight', () => {
    const team = [{ id: 'ALL', areaId: null }, { id: 'AZ1', areaId: 'AZ' }];
    const first = { ...row('FIRST', 6, 3), visits: [{ areaId: 'AZ', count: 1 }, { areaId: 'SH', count: 2 }] };
    expect(rank([first, row('NEXT', 6, 2, { area: 'SH' })], team).map((r) => [r.flight.code, r.minutesToFinish])).toEqual([['FIRST', 60], ['NEXT', 120]]);
  });
  describe('visits Ops gave to one person', () => {
    const two = [...one, { id: 'C2', areaId: null }];
    const given = (code, cut, ...parts) => ({ ...row(code, cut, 1), visits: parts.map(([staffId, count]) => ({ areaId: 'A', staffId, count })), pending: 1 });
    it('too many for one person is at risk although a colleague is free, and says who', () => {
      expect(rank([given('F', 6, [null, 6])], two)[0]).toMatchObject({ band: 'open', heldBy: null }); // 3 h shared by two in 2 h
      expect(rank([given('F', 6, ['C1', 6])], two)[0]).toMatchObject({ band: 'at_risk', collectors: 1, minutesNeeded: 180, minutesToFinish: 180, heldBy: { id: 'C1', minutes: 180 }, waitsForOthers: false });
      expect(rank([given('F', 6, ['C1', 3], ['C2', 3])], two)[0]).toMatchObject({ band: 'open', minutesToFinish: 90, heldBy: null });
    });
    it('the open visits go to whoever has time left', () => {
      expect(rank([given('F', 6, ['C1', 4], [null, 4])], two)[0]).toMatchObject({ band: 'open', visitsLeft: 8, minutesToFinish: 120 });
      expect(rank([given('F', 6, ['C1', 4], [null, 5])], two)[0]).toMatchObject({ band: 'at_risk', heldBy: null }); // nobody in particular
    });
    it('a person busy on an earlier flight makes the later one wait; a colleague does not', () => {
      const later = (who) => rank([given('FIRST', 6, ['C1', 4]), given('LATER', 6.5, [who, 2])], two).find((r) => r.flight.code === 'LATER');
      expect(later('C1')).toMatchObject({ band: 'at_risk', waitsForOthers: true, minutesNeeded: 60, heldBy: { id: 'C1', minutes: 180 } });
      expect(later('C2')).toMatchObject({ band: 'open', waitsForOthers: false });
    });
    it('the minutes named are that person’s own, also when other work has nobody at all', () => {
      const r = { ...row('F', 6, 1), visits: [{ areaId: 'A', staffId: 'C1', count: 5 }, { areaId: 'B', staffId: null, count: 1 }] };
      expect(rank([r], [{ id: 'C1', areaId: 'A' }])[0]).toMatchObject({ band: 'at_risk', minutesToFinish: Infinity, heldBy: { id: 'C1', minutes: 150 } });
    });
  });
});
