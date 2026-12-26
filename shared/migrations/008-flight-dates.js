/**
 * A flight is now one departure: code + `flight_date` (docs/repeat-flights-plan.md). Flights saved before that get the
 * Riyadh day of their cut-off. Where the cut-off itself was an import's guess the date is one too, and the first file
 * that carries a date may correct it. Ids stay as they are: bags, visits and trips point at them.
 *
 * Self-contained on purpose: a shipped migration must keep meaning the same thing forever. Idempotent.
 */
const riyadhDay = (at) => new Date(new Date(at).getTime() + 3 * 3600e3).toISOString().slice(0, 10);

export default {
  v: 8,
  name: 'flight-dates',
  up(state) {
    for (const f of state.flights || []) {
      if (f.flight_date || !f.cut_off_at) continue;
      f.flight_date = riyadhDay(f.cut_off_at);
      f.flight_date_provisional = !!f.cut_off_provisional;
    }
  },
};
