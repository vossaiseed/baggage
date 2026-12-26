# The same flight on several dates

**Built.** SV 1821 flies again and again. Each date must keep its own pilgrims, bags, tags, trucks and cut-off.

## The rule
One Flight row is **one departure: code + `flight_date`**. Everything else already points at the flight's id, so once each
date has its own row, nothing can mix. Before this the id came from the code alone (`FLT-SV-1821`): a second date was
refused in Ops, and an import put its pilgrims on the first one.

* `flight_date` = the airline's departure date in Riyadh, `YYYY-MM-DD`. It is **not** the day of the cut-off: a 02:00 flight
  has its cut-off the evening before. A delay moves the cut-off, not the date.
* One code leaves **once a day**. A second row for the same code and date is refused.
* New ids carry the date (`FLT-SV-1821-20270520`; `-TBC` when it was a guess), so two devices adding the same flight write one row. Ids
  are only names: old ones stay, and an id does not change when the date does. Never read a date or a code out of an id.
* Every screen, message and printout names a flight `SV 1821 · 20 May` (`flightLabel`). CSV exports have a `flight_date` column.

## Workflow
1. **Backend** imports the Nusuk and airline files with a `flight_date` column. Each date gets its flight, with a provisional
   cut-off (noon that day; the last minute of the day if it is today).
2. **Ops** sets each date's real cut-off, or adds dates by hand: a flight's ⋯ → **Add another date** (one week later, times filled in).
3. Everyone else works as before. Cancelling, closing or rebooking touches one date only.

## What an import does

| The file says | Result |
|---|---|
| a date Check In has | that flight |
| a new date | a new flight |
| no date, one departure ahead | that flight (files without the column still work) |
| no date, none ahead | a new flight with a guessed date (*Date to confirm*); the first file with a date corrects it |
| no date, two or more ahead | **refused**, naming the line; nothing is saved |
| no date, but the pilgrim is already on that number | stays where they are |
| a past date Check In does not have | refused |
| `01/02/2027` | refused: it could be two dates |

"Ahead" = its day or its cut-off is not over, and it is not closed.

* Nusuk and the airline give **different dates** → a flight mismatch. The date chosen in *Fix mismatch* is the flight the pilgrim is put on.
* Both agree on a **new date** → the pilgrim moves and must be verified again, but only while they have no bags or visit. After
  that they stay, the import names them and Ops is told.
* Ops changed a flight's date → files still naming the old one find the same flight (`former_dates`).

## Existing data
Migration `008-flight-dates` gives each saved flight the day of its cut-off. No SQL is needed.

## Not covered
* Moving a pilgrim whose collection has started to another date, unless the flight is cancelled (then: hold and rebook).
* The same pilgrim on two flights at once: a pilgrim has one record and one current flight.
* A repeating schedule ("every Monday until June"). Each date is added once, by a file or by hand.

Test files: `docs/test-data/repeat-flight/` (05 must be refused after 02). Tests: `tests/unit/repeatFlights.test.js`, `tests/e2e/repeat-flights.spec.js`.
