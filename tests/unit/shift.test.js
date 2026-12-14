/**
 * shared/ui/shift.js — the top-bar shift clock.
 *
 * The bug this guards: both field consoles restore their session from localStorage, so without a
 * staleness rule a session opened days ago keeps counting and the timer reads `336h 4m`.
 */
import { describe, it, expect } from 'vitest';
import { MAX_SHIFT_MS, isStaleShift, shiftMinutes, fmtShift, currentShiftStart } from '../../shared/ui/shift.js';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60e3;
const H = 3600e3;

describe('isStaleShift', () => {
  it('accepts a shift that started during this working day', () => {
    expect(isStaleShift(ago(0), NOW)).toBe(false);
    expect(isStaleShift(ago(7 * H), NOW)).toBe(false);
    expect(isStaleShift(ago(MAX_SHIFT_MS - MIN), NOW)).toBe(false);
  });

  it('rejects a shift at or past the maximum length', () => {
    expect(isStaleShift(ago(MAX_SHIFT_MS), NOW)).toBe(true);
    expect(isStaleShift(ago(14 * 24 * H), NOW)).toBe(true);
  });

  it('rejects absent, unparseable and future starts — none of them can time a shift', () => {
    expect(isStaleShift(null, NOW)).toBe(true);
    expect(isStaleShift(undefined, NOW)).toBe(true);
    expect(isStaleShift('', NOW)).toBe(true);
    expect(isStaleShift('not a date', NOW)).toBe(true);
    expect(isStaleShift(new Date(NOW + MIN).toISOString(), NOW)).toBe(true);
  });
});

describe('shiftMinutes', () => {
  it('counts whole minutes since the start', () => {
    expect(shiftMinutes(ago(0), NOW)).toBe(0);
    expect(shiftMinutes(ago(90 * MIN), NOW)).toBe(90);
  });

  it('is null once the shift is stale, so nothing downstream renders a number', () => {
    expect(shiftMinutes(ago(MAX_SHIFT_MS), NOW)).toBe(null);
    expect(shiftMinutes(null, NOW)).toBe(null);
  });
});

describe('fmtShift', () => {
  it('reads minutes under an hour and h+m above it', () => {
    expect(fmtShift(ago(7 * MIN), NOW)).toBe('7m');
    expect(fmtShift(ago(0), NOW)).toBe('0m');
    expect(fmtShift(ago(2 * H + 14 * MIN), NOW)).toBe('2h 14m');
    expect(fmtShift(ago(60 * MIN), NOW)).toBe('1h 0m');
  });

  it('never renders the multi-day count that the bug produced', () => {
    expect(fmtShift(ago(336 * H), NOW)).toBe('—');
    expect(fmtShift(ago(70 * H), NOW)).toBe('—');
    expect(fmtShift(null, NOW)).toBe('—');
  });
});

describe('currentShiftStart', () => {
  it('keeps a live shift exactly as stored', () => {
    const start = ago(3 * H);
    expect(currentShiftStart(start, NOW)).toBe(start);
  });

  it('restarts a stale shift at now, so the next boot counts from zero', () => {
    expect(currentShiftStart(ago(50 * H), NOW)).toBe(new Date(NOW).toISOString());
    expect(currentShiftStart(null, NOW)).toBe(new Date(NOW).toISOString());
    expect(fmtShift(currentShiftStart(ago(50 * H), NOW), NOW)).toBe('0m');
  });
});
