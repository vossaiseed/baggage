# Flight summary report (Operations Manager)

> **Status: all three phases are built.** The owner accepted the recommended answers of §9.

**In one line:** one page that shows, for every flight, its bags, the trucks and drivers that carry them, and where the
bags are now; to read on screen, print, or download.

## 1 · What Ops can see today

Check In already records everything this report needs. It is only spread over several screens.

| You asked for | Recorded today | Where Ops sees it now |
| --- | --- | --- |
| Driver name | On every truck trip | Only on transport vouchers (airport trucks). **Collection truck drivers: nowhere** |
| Trucks | On every truck trip | The same |
| Bags | On every bag | Flights → Bags & details |
| Status of baggage movement | On every bag, with times | Flights card (short), Bags & details (bag by bag) |

What is missing is the link **flight → truck → driver → bags**. That link is this report.

**No new data entry, no new table, no SQL to run.** The report is worked out each time it is opened and never saved, so
it cannot disagree with the other screens.

## 2 · Where it goes

* **Reports → Flight summary** (`#/reports/flights`): all flights, one row each.
* Click a flight, or use **Flight summary** in the ⋯ menu of its card on the Flights page (`#/reports/flights/:id`): one flight in full.

No new item in the side menu: it already has eight.

## 3 · Page 1: all flights

```
Flight summary                                   [Download CSV]  [Print]
Day: [All live flights ▾]     Search: [flight, driver, truck or plate]

Flight            Bags   Where the bags are              Trucks and drivers                          State
SV 1821 · 20 May  90     10 with travelers               TRK-001 Ahmed   40 bags  Received 40 of 40  Behind
Cut-off 18:00            40 at the warehouse             TRK-002 Salem   40 bags  Received 40 of 40
                         40 on the way to the airport    TRK-003 Khalid  40 bags  On the road
GA 981 · 21 May   24     24 with travelers               No truck yet                                On time
```

* **Day** opens on *All live flights*. Any day with flights can be chosen, including closed and cancelled flights.
* Order: most urgent first, the same order as the Flights page.
* **State** uses the words Ops already knows: On time · At risk · Behind · Will miss cut-off · Completed · Cancelled.

## 4 · Page 2: one flight

**Top:** flight, airline, destination, departure, cut-off, state, and the number of open exceptions (a link).

**Baggage movement:** every bag is in exactly one line, so the lines always add up to the total.

| Line | Bag statuses in it |
| --- | --- |
| 1 · With the traveler | Declared, Data Verified, Tag Assigned |
| 2 · Checked in, waiting for the truck | Checked-in |
| 3 · On the collection truck | Loaded to Collection Truck |
| 4 · At the warehouse | Received at Warehouse, Screened, Loaded to Airport Truck |
| 5 · On the way to the airport | In Transit to Airport |
| 6 · At the airport | Received at Airport, Handed to Airport Authority |
| 7 · On the aircraft | Loaded on Aircraft |
| Not travelling on this flight | Held, Rebooked (waiting for a new tag), Refused, Returned |

Each line shows the number, the percentage and the time of the last movement. A line with several statuses opens to show
the number in each. Bags reported missing and bags set aside at screening are marked in red on their line.

**Trucks and drivers:** one row per truck trip, in two groups.

| Column | Example |
| --- | --- |
| Truck | TRK-001 · plate 1234 ABC |
| Driver | Ahmed · phone |
| From → to | Aziziyah (2 buildings) → Makkah warehouse |
| Bags of this flight | **40** (50 on the truck) |
| Status | Received 50 of 50 |
| Sent · left · arrived | 10:05 · 11:20 · 11:50 |
| Voucher (airport trucks) | TRV-000012 |

Under the table, when true: **"10 bags have no collection truck yet"**, **"40 bags at the warehouse are not on an
airport truck yet"**.

**Bags:** the list by airline tag: traveler, weight, status, collection truck and driver, airport truck and driver. It is
folded at first and has a search box. This answers "who carried this bag?".

## 5 · Status of a truck

| Words on the report | When |
| --- | --- |
| Sent | Dispatched, nothing loaded |
| Arrived at building | Check-in scanned the truck |
| Loading | At least one bag is on it, it has not left |
| Ready to leave | Airport truck with its voucher issued |
| On the road | It left |
| At the warehouse gate / At the airport | It arrived and is not emptied yet |
| Received 40 of 40 | Emptied; red when some are missing |

The saved status `Arrived` covers three situations (at the warehouse gate, at the airport, already emptied), so it is never
shown as it is.

## 6 · Cases that would give a wrong number

| Case | Rule |
| --- | --- |
| A truck carries several flights | Show this flight's bags first, then the truck's total |
| One bag travels on two trucks (collection, then airport) | Truck rows are never added up to a bag total. The total comes from the bags only |
| A bag was taken off an airport truck | Read the **truck's** bag list. The trip number saved on the bag is not cleared when it is taken off |
| The truck or driver was changed | Show the present one, and a note: "TRK-002 replaced TRK-001 at 14:10: breakdown". The note also covers changes before departure |
| A truck is sent but empty | Show it with "0 loaded, about 12 expected", from the plan Dispatch already uses |
| An airport truck is sent, with nothing loaded | It belongs to no flight yet, so it is not on a flight. It appears with the first bag |
| A held bag is rebooked | It counts on its **new** flight. The cancelled flight says "8 bags rebooked to SV 1835". Earlier trips are marked "before rebooking" |
| A rebooked bag has its new tag but is still in the holding area | Its status reads Tag Assigned, which would put it "with the traveler". Show it as **waiting in holding** |
| A bag stayed with the traveler at the door (withdrawn), or is from before v7 | Not counted, as everywhere else |
| The same flight number on two dates | Two rows; the date is always shown |

## 7 · Print and CSV

* **Print:** A4 landscape with the company logo, like the other papers. Page 1 prints the flights shown. Page 2 prints one
  flight: movement, then trucks and drivers. The bag list is printed only if "Include the bag list" is ticked.
* **CSV, all flights:** one line per flight: bags, the number on each movement line, trucks, drivers, state.
* **CSV, one flight:** one line per bag, with both trucks and both drivers.

One line per flight or per bag means that adding up a column in Excel gives the right total.

## 8 · Building it

**Phase 1 · The numbers** (no screen)
* New `shared/services/flightSummaryService.js`, read only: `flightSummaries` (page 1), `flightSummary` (page 2), and the CSV rows.
  * Flight rows and state come from `flightService.listFlights`, bags from `countedBags`, expected bags from `truckShares`,
    bags that are not travelling from the flight manifest's rule (`leftBehind`, to be exported), voucher numbers from `voucherNo`.
  * `MOVEMENT_LINES` is the table in §4. It is the planned "six places" with one change: *Checked-in* has its own line,
    because Ops must see bags that wait for a truck.
  * Trips are matched to flights once per call, not once per flight, so a full season stays fast.
* `shared/tripStatus.js`: `tripProgress(trip)`, the words in §5.
* `shared/rbac.js`: new permission `flight_summary:read`, Ops only. `report:read` is not enough: Transport and System
  Admin hold it too, and this report has traveler names.

**Phase 2 · The screens**
* New `operations-manager/js/views/flightSummary.js` (both pages) and two routes in `app.js`.
* A **Flight summary** button on Reports, and the ⋯ item in `flights.js`.
* It refreshes by itself every 15 seconds, and only redraws when something changed, so an open list does not close. On a phone, the trucks
  become cards.

**Phase 3 · Print and CSV**
* New `shared/ui/flightSummaryPrint.js` on the existing `printPaper`, and `toCsv`.

**Tests**
* `tests/unit/flightSummary.test.js`: every bag status is on exactly one line; the lines add up to the total; **each row of §6**; each
  status of §5; every other role is refused.
* `tests/e2e/flight-summary.spec.js`: open from Reports and from a flight card, search by driver, print, CSV, phone width, dark mode.
* `npm run check` and `npm run test:browser` stay green. Then `CLAUDE.md`, the testing guide and the role guide.

**Done when** Ops can choose a flight and read its drivers, trucks, bags and baggage status on one page, and the same
numbers appear on the Flights page, the voucher and the manifest.

**Before starting:** the 50-bag truck limit is not committed yet, and this report reads the same truck plan. Commit it first.

**Also found:** the present **Export bags CSV** has a `tag_no` column that is always empty, and it leaves out the flight date.
Both are small fixes in `reports.js`, to do in Phase 3.

## 9 · Questions for the owner (answered: all as recommended)

| # | Question | Recommended |
| --- | --- | --- |
| 1 | Who may open it? | **Ops only.** The Transport Manager can be added later |
| 2 | Show the driver's phone number? | **Yes on screen, no on paper**: Ops can call, and printed copies are passed around |
| 3 | Trucks for both parts of the journey, or only to the airport? | **Both**: building → warehouse, and warehouse → airport |
| 4 | Keep a fixed copy when a flight is closed? | **No.** Bags on the aircraft no longer move, so the report hardly changes. Print it if a copy is needed |
