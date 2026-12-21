/**
 * Phase 2 scaffolding — the spec for `shared/ui/stages.js`, written before the module exists.
 *
 * The module collapses the 13 forward bag statuses into the SIX PLACES a bag can physically be,
 * because nobody holds 13 ordered strings in their head and everybody holds six places. It is
 * pure presentation: `BAG_STATUSES` and the service layer are untouched, and the exact status
 * stays on the bag's own timeline where precision is wanted.
 *
 * `STAGE_OF` below is the source of truth Phase 2 implements against. The `it.todo` entries are
 * the contract; turn each into a real `it` as the module lands.
 */
import { describe, it, expect } from 'vitest';
import { BAG_STATUSES, SIDE_STATUSES, SIDE_STATUS_LIST } from '../../shared/constants.js';

/** The six stages, in order. */
export const STAGES = Object.freeze([
  'With the traveller',
  'Heading to the warehouse',
  'At the warehouse',
  'Heading to the airport',
  'At the airport',
  'On the aircraft',
]);

/** Every forward status → exactly one stage. */
export const STAGE_OF = Object.freeze({
  'Declared': 'With the traveller',
  'Data Verified': 'With the traveller',
  'Tag Assigned': 'With the traveller',
  'Checked-in': 'With the traveller',
  'Loaded to Collection Truck': 'Heading to the warehouse',
  'Received at Warehouse': 'At the warehouse',
  'Screened': 'At the warehouse',
  'Loaded to Airport Truck': 'At the warehouse',
  'In Transit to Airport': 'Heading to the airport',
  'Received at Airport': 'At the airport',
  'Handed to Airport Authority': 'At the airport',
  'SGS Voucher Accepted': 'At the airport',
  'Loaded on Aircraft': 'On the aircraft',
});

/** The three side statuses are a BADGE, not a stage — a held bag is still wherever it is. */
export const SIDE_BADGE = Object.freeze({
  [SIDE_STATUSES.HELD]: 'On hold',
  [SIDE_STATUSES.REBOOKED]: 'Rebooked',
  [SIDE_STATUSES.RETURNED]: 'Returned',
  [SIDE_STATUSES.REFUSED]: 'Refused',
});

/* ── guards that hold today, against the constants as they actually are ──────── */

describe('the stage fixture matches the real status constants', () => {
  it('covers every forward bag status, and invents none', () => {
    expect(Object.keys(STAGE_OF).sort()).toEqual([...BAG_STATUSES].sort());
  });

  it('maps every status onto one of the six named stages', () => {
    for (const [status, stage] of Object.entries(STAGE_OF)) {
      expect(STAGES, `${status} → ${stage}`).toContain(stage);
    }
  });

  it('uses all six stages — none is dead weight', () => {
    expect(new Set(Object.values(STAGE_OF)).size).toBe(STAGES.length);
  });

  it('never moves a bag backwards: stage order follows status order', () => {
    const idx = BAG_STATUSES.map((s) => STAGES.indexOf(STAGE_OF[s]));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });

  it('badges every side status, and treats none of them as a stage', () => {
    expect(Object.keys(SIDE_BADGE).sort()).toEqual([...SIDE_STATUS_LIST].sort());
    for (const badge of Object.values(SIDE_BADGE)) expect(STAGES).not.toContain(badge);
  });
});

/* ── the contract Phase 2 must satisfy ──────────────────────────────────────── */

describe('shared/ui/stages.js (Phase 2)', () => {
  it.todo('stageOf(status) returns the stage for every member of BAG_STATUSES');
  it.todo('stageOf(status) returns null for a side status, and badgeOf() names it instead');
  it.todo('stageOf() throws on an unknown status, so a new status cannot ship unmapped');
  it.todo('stageIndex(status) is monotonic across BAG_STATUSES');
  it.todo('stageBar(bags) renders six segments with the reached ones filled');
});
