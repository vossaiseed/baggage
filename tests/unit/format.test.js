import { describe, it, expect } from 'vitest';
import { toDateTimeInput, fromDateTimeInput, fmtDateTime } from '../../shared/ui/format.js';

/**
 * Every time this suite shows a time it shows it in Riyadh (`fmtDateTime` and friends), so the two
 * `datetime-local` fields that let someone *edit* a time — the flight cut-off, an exception's due
 * time — have to read and write that same zone. Filling such a field from `toISOString()` put UTC in
 * a box the browser then read back as the device's own zone, which moved the value twice: at UTC+3,
 * a cut-off saved exactly as it was displayed came back 3 h earlier.
 */
describe('datetime-local fields speak the same zone the screens display', () => {
  const INSTANT = '2026-12-15T11:33:00.000Z'; // 14:33 in Riyadh

  it('fills the field with the Riyadh wall clock, not UTC', () => {
    expect(toDateTimeInput(INSTANT)).toBe('2026-12-15T14:33');
    expect(fmtDateTime(INSTANT)).toContain('14:33');
  });

  it('reads what was typed as Riyadh time', () => {
    expect(fromDateTimeInput('2026-12-15T08:00')).toBe('2026-12-15T05:00:00.000Z');
  });

  it('round-trips, so saving an unedited field cannot move the value', () => {
    for (const iso of [INSTANT, '2026-01-01T00:00:00.000Z', '2026-06-30T21:30:00.000Z']) {
      expect(fromDateTimeInput(toDateTimeInput(iso))).toBe(iso);
    }
  });

  it('has nothing to say about nothing', () => {
    for (const empty of [null, undefined, '', 'not a date']) expect(toDateTimeInput(empty)).toBe('');
    for (const empty of [null, undefined, '', '2026-13', 'tomorrow']) expect(fromDateTimeInput(empty)).toBe('');
  });

  it('keeps the seconds a field cannot show out of the saved value', () => {
    expect(fromDateTimeInput('2026-12-15T14:33')).toBe(INSTANT);
  });
});
