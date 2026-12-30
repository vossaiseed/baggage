/**
 * Phase 2 scaffolding — the spec for `shared/ui/status.js`, written before the module exists.
 *
 * Today ~68 status words reach the user across 11 vocabularies, and every one is rendered with a
 * chip colour chosen ad hoc at the call site. The module gives each word exactly one of five
 * named TONES, so colour stops being decoration and starts being information.
 *
 * The exhaustiveness test below is the point: a new status cannot ship without a tone.
 */
import { describe, it, expect } from 'vitest';
import {
  BAG_STATUSES, SIDE_STATUS_LIST, ASSIGNMENT_STATUSES, BAG_TAG_STATUSES,
  TRIP_STATUSES, FLIGHT_STATUSES, EXCEPTION_STATUSES, EXCEPTION_SEVERITIES,
  EXCEPTION_TYPES_V7, ITEM_STATUSES, DRIVER_STATUSES, TRUCK_STATUSES,
} from '../../shared/constants.js';

/** The five tones. Nothing else may be returned. */
export const TONES = Object.freeze(['neutral', 'working', 'done', 'warn', 'stop']);

/**
 * Every vocabulary the user can meet, keyed by the `kind` argument `statusChip(kind, value)`
 * takes. Phase 2 must give each member of each list exactly one tone and one plain label.
 */
export const VOCABULARIES = Object.freeze({
  bag: BAG_STATUSES,
  bagSide: SIDE_STATUS_LIST,
  assignment: ASSIGNMENT_STATUSES,
  tag: BAG_TAG_STATUSES,
  trip: TRIP_STATUSES,
  flight: FLIGHT_STATUSES,
  exception: EXCEPTION_STATUSES,
  severity: EXCEPTION_SEVERITIES,
  exceptionType: EXCEPTION_TYPES_V7,
  prohibitedItem: ITEM_STATUSES,
  driver: DRIVER_STATUSES,
  truck: TRUCK_STATUSES,
});

/** Anchor cases — the ones most likely to be got wrong, fixed here so they can't drift. */
export const ANCHOR_TONES = Object.freeze([
  ['bag', 'Declared', 'neutral'],
  ['bag', 'Screened', 'working'],
  ['bag', 'Loaded on Aircraft', 'done'],
  ['bagSide', 'Held – Cancelled Flight', 'warn'],
  ['bagSide', 'Refused at Screening', 'stop'],
  ['flight', 'Scheduled', 'neutral'],
  ['flight', 'Cancelled', 'stop'],
  ['assignment', 'En Route', 'working'],
  ['assignment', 'Collected', 'done'],
  ['assignment', 'Traveler Absent', 'warn'],
  ['tag', 'Imported', 'neutral'],
  ['tag', 'Unused', 'neutral'],
  ['tag', 'Void', 'stop'],
  ['trip', 'Dispatched', 'working'],
  ['severity', 'Low', 'neutral'],
  ['severity', 'Critical', 'stop'],
  ['exception', 'Resolved', 'done'],
  ['exceptionType', 'Seal Broken', 'stop'],
  ['exceptionType', 'Pickup Skipped', 'warn'],
  ['exceptionType', 'Prohibited Item', 'stop'],
  ['prohibitedItem', 'Found', 'warn'],
  ['prohibitedItem', 'Removed', 'done'],
  ['prohibitedItem', 'Recorded by mistake', 'neutral'],
  ['driver', 'Available', 'neutral'],
  ['truck', 'Rerouting', 'warn'],
]);

/* ── guards that hold today ─────────────────────────────────────────────────── */

describe('the vocabulary fixture matches the real constants', () => {
  it('names twelve vocabularies and every one is non-empty', () => {
    expect(Object.keys(VOCABULARIES)).toHaveLength(12);
    for (const [kind, list] of Object.entries(VOCABULARIES)) {
      expect(Array.isArray(list), kind).toBe(true);
      expect(list.length, kind).toBeGreaterThan(0);
    }
  });

  it('is the ~68 words the plan counted, plus the ones added since', () => {
    const total = Object.values(VOCABULARIES).reduce((n, l) => n + l.length, 0);
    // 68 at the time of the plan; +1 for 'Pickup Skipped' (a truck leaving a building behind,
    // added with address stops); +4 for prohibited items at screening (the exception type and the three states of
    // a record); +1 for 'Refused at Screening'; +1 for the tag state 'Unused'. Bumping this number is the point of the guard — a new word has
    // to be noticed, and it still owes a stage and a tone when Phase 2 lands.
    expect(total).toBe(74);
  });

  it('only anchors values that really exist in their vocabulary', () => {
    for (const [kind, value, tone] of ANCHOR_TONES) {
      expect(VOCABULARIES[kind], kind).toContain(value);
      expect(TONES, `${kind}/${value}`).toContain(tone);
    }
  });
});

/* ── the contract Phase 2 must satisfy ──────────────────────────────────────── */

describe('shared/ui/status.js (Phase 2)', () => {
  it.todo('toneOf(kind, value) returns one of the five TONES for EVERY member of EVERY vocabulary');
  it.todo('toneOf() matches ANCHOR_TONES exactly');
  it.todo('labelOf(kind, value) returns a plain-English label for every member');
  it.todo('toneOf() throws on an unmapped value, so a new status cannot ship without a tone');
  it.todo('statusChip(kind, value) emits one chip element carrying the tone class and the label');
  it.todo('no view imports chip() with a hard-coded colour any more');
});
