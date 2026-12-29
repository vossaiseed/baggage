import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import * as be from '../../shared/services/backendService.js';
import * as fl from '../../shared/services/flightService.js';
import { findFlight, importTagBatch } from '../../shared/services/tagService.js';
import { collectionRows, travelerDetail } from '../../shared/services/collectionDataService.js';
import { flightLabel, parseFlightDate, riyadhDate } from '../../shared/flight.js';
import { validateState } from '../../shared/seed/validate.js';
import { runMigrations } from '../../shared/migrations/index.js';

const NOW = new Date('2026-12-20T06:00:00Z').getTime();
const DAY = 24 * 3600e3;
let s; let BE; let OPS;
const ctx = (user, now = NOW) => ({ user, now });
const nusuk = (rows, now) => be.importNusukFile(s, `nusuk_id,name,passport,flight,flight_date,building,district\n${rows.join('\n')}`, ctx(BE, now));
const airline = (rows, now) => be.importAirlineFile(s, `booking_ref,passport,name,flight,flight_date\n${rows.join('\n')}`, ctx(BE, now));
const mission = (rows) => be.importHajjMissionFile(s, `passport,name\n${rows.join('\n')}`, ctx(BE));
const who = (name) => s.travelers.find((t) => t.name === name);
const on = (name) => flightLabel(s.flights.find((f) => f.id === who(name).flight_id));
const labels = () => s.flights.map(flightLabel).sort();
const snapshot = () => JSON.stringify([s.flights, s.travelers, s.residences]);

/** This file is about flights an import makes, which happens only with the schedule switched off (`flightsFromSchedule`). */
const SCHEDULE_OFF = { flightsFromSchedule: false, demoData: true };
beforeEach(() => { globalThis.window = /** @type {any} */ ({ CHECKIN_CONFIG: SCHEDULE_OFF }); });
afterEach(() => { delete globalThis.window; });
beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  BE = s.users.find((u) => u.id === 'BE-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes\nSV,Saudia,065', ctx(s.users.find((u) => u.id === 'ADM-001')));
});

describe('reading a flight date', () => {
  it('takes ISO and named months, and refuses what could be two dates', () => {
    expect(['2026-12-26', '26-Dec-26', '26 December 2026'].map(parseFlightDate)).toEqual(['2026-12-26', '2026-12-26', '2026-12-26']);
    expect(['01/02/2027', '2026-02-30', 'soon', ''].map(parseFlightDate)).toEqual(['', '', '', '']);
  });
  it('counts days in Riyadh', () => {
    expect(riyadhDate('2026-12-25T21:30:00Z')).toBe('2026-12-26');
  });
});

describe('the same flight number on two dates', () => {
  const two = () => {
    nusuk(['3000000001,One,PA1,SV 1821,2026-12-26,Noor,Aziziyah', '3000000002,Two,PA2,sv1821,2027-01-02,Noor,Aziziyah']);
    airline(['REF1,PA1,One,SV 1821,2026-12-26', 'REF2,PA2,Two,SV 1821,2027-01-02']);
    mission(['PA1,One', 'PA2,Two']);
  };

  it('is two flights, each with its own pilgrims, bags, tags and cut-off', () => {
    two();
    expect(labels()).toEqual(['SV 1821 · 2 Jan', 'SV 1821 · 26 Dec']);
    expect(s.flights.map((f) => riyadhDate(f.cut_off_at)).sort()).toEqual(['2026-12-26', '2027-01-02']);
    expect([on('One'), on('Two')]).toEqual(['SV 1821 · 26 Dec', 'SV 1821 · 2 Jan']);
    for (const n of ['One', 'Two']) expect(be.matchAndVerify(s, who(n).id, ctx(BE)).tagged).toBeGreaterThan(0);
    for (const n of ['One', 'Two']) {
      const bags = s.bags.filter((b) => b.traveler_id === who(n).id);
      expect(bags.every((b) => b.flight_id === who(n).flight_id && b.airline_tag_no)).toBe(true);
      expect(s.bagTags.filter((t) => t.traveler_id === who(n).id).every((t) => t.flight_id === who(n).flight_id)).toBe(true);
    }
    expect(fl.listFlights(s, OPS, { now: NOW }).map((r) => r.travelers)).toEqual([1, 1]);
    expect(validateState(s)).toEqual([]);
  });

  it('cancelling one date leaves the other alone', () => {
    two();
    for (const n of ['One', 'Two']) be.matchAndVerify(s, who(n).id, ctx(BE));
    fl.cancelFlight(s, who('One').flight_id, { reason: 'Airline cancelled it' }, ctx(OPS));
    expect(s.flights.find((f) => f.id === who('Two').flight_id).status).toBe('New');
    expect(s.collectionAssignments.map((a) => a.status).sort()).toEqual(['Assigned', 'Cancelled']);
  });

  it('uploading the same files again changes nothing', () => {
    two();
    const before = JSON.stringify([s.flights, s.travelers.map((t) => t.flight_id)]);
    two();
    expect(JSON.stringify([s.flights, s.travelers.map((t) => t.flight_id)])).toBe(before);
  });

  it('a code alone never picks one of them', () => {
    two();
    expect(findFlight(s, 'SV 1821')).toBe(null);
    expect(flightLabel(findFlight(s, 'SV 1821', '2027-01-02'))).toBe('SV 1821 · 2 Jan');
    const csv = (head, row) => importTagBatch(s, { csv: `${head}\n${row}` }, ctx(BE));
    expect(csv('booking_ref,flight,lpn', 'REF1,SV 1821,0650000011').rejected_rows).toHaveLength(1);
    expect(csv('booking_ref,flight,flight_date,lpn', 'REF1,SV 1821,2026-12-26,0650000011').rejected_rows).toHaveLength(0);
  });

  it('a file without the date is refused, naming the line, and saves nothing', () => {
    two();
    const before = snapshot();
    expect(() => nusuk(['3000000009,Nine,PA9,SV 1821,,Noor,Aziziyah'])).toThrow('Nusuk file, line 2: SV 1821 flies on 26 Dec, 2 Jan. Add a flight_date column');
    expect(() => nusuk(['3000000009,Nine,PA9,SV 1821,26/12/2026,Noor,Aziziyah'])).toThrow(/is not a flight date/);
    expect(() => nusuk(['3000000009,Nine,PA9,SV 1821,2026-12-01,Noor,Aziziyah'])).toThrow(/is in the past/);
    expect(snapshot()).toBe(before);
    // a pilgrim already on one of them needs no date
    expect(nusuk(['3000000001,One,PA1,SV 1821,,Noor,Aziziyah']).rows).toBe(1);
    expect(on('One')).toBe('SV 1821 · 26 Dec');
  });

  it('two dates and a missing one inside one file are refused too', () => {
    expect(() => nusuk(['3000000001,One,PA1,SV 1821,2026-12-26,,', '3000000002,Two,PA2,SV 1821,2027-01-02,,', '3000000003,Three,PA3,SV 1821,,,'])).toThrow(/line 4: SV 1821 flies on 26 Dec, 2 Jan/);
    expect(s.travelers).toHaveLength(0);
  });
});

describe('files without dates (as before)', () => {
  it('make one flight with a guessed date, which the first dated file corrects', () => {
    nusuk(['3000000001,One,PA1,SV 1821,,Noor,Aziziyah']);
    expect(s.flights).toHaveLength(1);
    expect(s.flights[0]).toMatchObject({ flight_date: '2026-12-22', flight_date_provisional: true });
    airline(['REF1,PA1,One,SV 1821,2026-12-26']);
    expect(s.flights).toHaveLength(1);
    expect(s.flights[0]).toMatchObject({ flight_date: '2026-12-26', flight_date_provisional: false });
    expect(be.matchStatus(who('One')).fields).toEqual([]); // a date only one side gives is no mismatch
  });

  it('next week\'s undated file does not land on last week\'s flight', () => {
    nusuk(['3000000001,One,PA1,SV 1821,2026-12-21,Noor,Aziziyah']);
    nusuk(['3000000002,Two,PA2,SV 1821,,Noor,Aziziyah'], NOW + 7 * DAY);
    expect(s.flights).toHaveLength(2);
    expect(who('Two').flight_id).not.toBe(who('One').flight_id);
  });
});

describe('Nusuk and the airline name different dates', () => {
  beforeEach(() => {
    nusuk(['3000000001,One,PA1,SV 1821,2026-12-26,Noor,Aziziyah']);
    airline(['REF1,PA1,One,SV 1821,2027-01-02']);
    mission(['PA1,One']);
  });
  it('is a flight mismatch, and the date chosen is the flight the pilgrim is put on', () => {
    expect(be.matchStatus(who('One'))).toMatchObject({ status: 'mismatch', fields: ['flight'] });
    expect(travelerDetail(s, BE, who('One').id).fields.find((f) => f.field === 'flight'))
      .toMatchObject({ nusuk: 'SV 1821 · 26 Dec', airline: 'SV 1821 · 2 Jan', agree: false, disputed: true });
    be.fixMismatch(s, who('One').id, { flight: 'airline' }, 'Airline confirmed', ctx(BE));
    expect(on('One')).toBe('SV 1821 · 2 Jan');
  });
  it('once both agree on the new date the pilgrim moves, and is verified again', () => {
    expect(nusuk(['3000000001,One,PA1,SV 1821,2027-01-02,Noor,Aziziyah']).moved).toEqual(['One']);
    expect([on('One'), who('One').data_verified]).toEqual(['SV 1821 · 2 Jan', false]);
  });
});

it('a pilgrim whose collection has started is never moved; Ops is told', () => {
  nusuk(['3000000001,One,PA1,SV 1821,2026-12-26,Noor,Aziziyah']);
  airline(['REF1,PA1,One,SV 1821,']);
  mission(['PA1,One']);
  be.matchAndVerify(s, who('One').id, ctx(BE));
  const r = nusuk(['3000000001,One,PA1,SV 1821,2027-01-02,Noor,Aziziyah']);
  expect(r).toMatchObject({ moved: [], stuck: ['One'] });
  expect(on('One')).toBe('SV 1821 · 26 Dec');
  expect(s.notifications.some((n) => /another flight date/.test(n.title) && n.roles.includes('ops_manager'))).toBe(true);
});

describe('Ops adds and corrects dates', () => {
  const add = (date, cut) => fl.createFlight(s, { code: 'SV 1821', airline_code: 'SV', flight_date: date, cut_off_at: cut }, ctx(OPS)).flight;
  it('the same number on another date is allowed, twice on one date is not', () => {
    add('2026-12-26', '2026-12-26T12:00:00Z');
    add('2027-01-02', '2027-01-02T12:00:00Z');
    expect(() => add('2026-12-26', '2026-12-26T15:00:00Z')).toThrow('Flight SV 1821 · 26 Dec already exists.');
    expect(() => add('2027-01-09', '2027-01-05T12:00:00Z')).toThrow(/day of the baggage cut-off or the day after/);
  });
  it('a flight after midnight keeps its own date, though its cut-off is the evening before', () => {
    expect(add('2026-12-27', '2026-12-26T19:00:00Z')).toMatchObject({ id: 'FLT-SV-1821-20261227', flight_date: '2026-12-27' });
  });
  it('a delay moves the cut-off, not the date', () => {
    const f = add('2026-12-26', '2026-12-26T19:00:00Z');
    fl.updateFlight(s, f.id, { cut_off_at: '2026-12-27T05:00:00Z' }, ctx(OPS));
    expect(f.flight_date).toBe('2026-12-26');
  });
  it('a file still naming the date Ops moved away from finds the same flight', () => {
    const f = add('2026-12-26', '2026-12-26T12:00:00Z');
    fl.updateFlight(s, f.id, { flight_date: '2026-12-27', cut_off_at: '2026-12-27T12:00:00Z' }, ctx(OPS));
    nusuk(['3000000001,One,PA1,SV 1821,2026-12-26,Noor,Aziziyah']);
    expect([s.flights.length, who('One').flight_id]).toEqual([1, f.id]);
  });
  it('a refused edit changes nothing', () => {
    const a = add('2026-12-26', '2026-12-26T12:00:00Z');
    add('2027-01-02', '2027-01-02T12:00:00Z');
    const before = JSON.stringify(a);
    expect(() => fl.updateFlight(s, a.id, { route: 'X', flight_date: '2027-01-02', cut_off_at: '2027-01-02T10:00:00Z' }, ctx(OPS))).toThrow(/already exists/);
    expect(JSON.stringify(a)).toBe(before);
  });
});

it('lists sort by date, not by the words "2 Jan" and "26 Dec"', () => {
  nusuk(['3000000002,Two,PA2,SV 1821,2027-01-02,,', '3000000001,One,PA1,SV 1821,2026-12-26,,']);
  expect(collectionRows(s, BE).map((r) => r.traveler.name)).toEqual(['One', 'Two']);
});

it('migration 008 gives saved flights a date and keeps their ids', () => {
  const old = { ...createStore({ storage: null, baseAccounts: true, demoData: false }).get(), __v: 7, flights: [
    { id: 'FLT-SV-1821', code: 'SV 1821', cut_off_at: '2026-12-25T22:00:00Z', cut_off_provisional: true },
    { id: 'FLT-OLD', code: 'SV 1', cut_off_at: null, legacy: true }] };
  runMigrations(old);
  expect(old.flights[0]).toMatchObject({ id: 'FLT-SV-1821', flight_date: '2026-12-26', flight_date_provisional: true });
  expect(old.flights[1].flight_date).toBeUndefined();
});
