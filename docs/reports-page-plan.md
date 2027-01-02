# Operations Manager: a Reports page that is easy to understand

> **Status: all three phases are built** (the correct numbers; the new page; Download menu, print and guides).
> The owner accepted the recommended answers in §8. Sections 1 and 2 describe the page before this work.
> Built with it: a rebooked bag no longer counts as finished, so its new flight cannot close without it.

**In one line:** the page shows 52 numbers and a table with equal weight, mixes "now" with "in the last 24 hours", and some
of the numbers are wrong. Fix the numbers first, then show about 20, in the order Ops asks about them.

Checked by opening the page with sample data, switching the period, and reading how each number is counted.

## 1 · Why it is confusing

**A. The period buttons change only some of the numbers.** This is the biggest cause. The page says "1 Jan → 2 Jan", but:

| Follows the period | Does not follow it, and does not say so |
| --- | --- |
| Transport, most of Warehouse, Airport, Scans | The four big tiles, the whole flight table, all of Residence check-in, *Average dwell*, exceptions by type, Bags by status |

Press *6 h* or *Season*: the four biggest numbers on the page do not move.

**B. Everything looks equally important.** Ten cards in the same style. Most lines read 0 or "—", so the one
number that matters is hard to find. On a phone the page is 5 screens long.

**C. The same word means different things, or the same thing has different words.**

| On the page | Problem |
| --- | --- |
| *Collected 2* and, three lines lower, *Collected 1* | The first includes visits already handed to Transport; the second does not |
| *Received* | At the warehouse, at the airport, and "received in full" on a voucher |
| *Accounted*, *dwell*, *window compliance*, *WH*, *in range* | Office or system words |
| *HANDHELD*, *CAMERA*, *MANUAL* | Codes from the system |
| Numbers without a unit | Some count travelers, some bags, some trips, some vouchers |

**D. Things that do not belong in a report.** *Scans* is for technical checks. **Reset demo data**, a red button that
empties the data, stands at the end of a page people open every day.

## 2 · Numbers that are wrong

A better layout would only make these easier to believe, so they come first.

| Number | What it does today | Correct |
| --- | --- | --- |
| **Bags moved** | Adds both truck journeys. In the test, 3 bags read as **6** | Count each bag once per journey, and show the two journeys apart |
| **Average pickup → warehouse** | Starts when the truck is *sent*, not when it leaves with the bags. In the test it read **90 min** for a 30-minute drive | From leaving the building to arriving |
| **Reroutes** | Ignores airport trucks. In the test, one changed airport truck read **0** | Both kinds of truck |
| **Transport** against **Warehouse** | Trips count by when the truck was **sent**, bags by when they **arrived**. At *6 h* the page said "0 trips arrived" and, beside it, bags received from that trip | One rule: an event counts when it happened |
| **Still to move** and **Accounted** | A cancelled flight's bag counts as *still to move* until it is put on a rack, then as *accounted*, like a bag on the aircraft. A rebooked bag also counts as *accounted*, though it still has to fly | *Still to deliver* = bags of live flights, rebooked ones included. *On the aircraft* = only those. Held bags are shown apart. Closing a flight now uses the same rule |
| **Season** | The last 30 days | Call it that, or really cover everything |
| **Export bags CSV** | Also holds bags left with the traveler and old records from before v7, so its total differs from the page | The same bags as the page |
| The exports | Only *scans* follows the period | All say which period they hold |
| **Reset demo data** text | Says the data is rebuilt. With sample data off, which is the normal setting, it is **emptied, on every device** | Say what it does |

The Transport Manager's own Reports page takes *average pickup* and *reroutes* from the same place, so it is corrected too.

## 3 · The new page

Three questions, in this order. Each part says what time it covers.

```
Reports                                                            [Download ▾]  [Print]

1  RIGHT NOW                                                         at 10:13
   2 flights need attention    21 bags still to deliver    1 bag missing    3 open problems
   Where the bags are   ▇▇▇▇▇ 8 with travelers  ▇▇▇▇▇ 8 warehouse  ▇▇▇ 5 airport

2  WHAT WAS DONE                            [Today]  [Yesterday]  [Last 7 days]  [All]
   Bags   Collected 120 → Warehouse 110 → Screened 95 → Airport 80 → Aircraft 60
   Time   Drive to the warehouse  30 min  ·  In the warehouse  72 min  ·  Drive to the airport  36 min
          Trucks on time  7 of 9 (78%)
   Problems   2 travelers absent · 1 bag refused · 1 truck changed          (only what happened)

3  FLIGHTS of this period                                        [Open flight summary]
   Flight        Cut-off   Bags   On the aircraft   Still to deliver   State
   SV 1821       16:13     11     0                 11                 At risk
```

* **Part 1 never changes with the period**, and the buttons stand on part 2, where they work.
* **The five bag numbers are one line**, in the order a bag travels, all counted in bags: each number is the bags that
  reached that step in the period.
* **Every number opens the page behind it:** flights → Flights, problems → Exceptions, trucks → vouchers, bags → Flight summary.
* **Nothing happened = one sentence** ("No problems in this period"), not a card of zeros.
* A small **?** beside a time says how it is measured, for example "from leaving the last building to arriving at the warehouse".

## 4 · What happens to each card of today

| Today | New place |
| --- | --- |
| Four tiles | Part 1, corrected. *Bags in the system* goes: it asks nothing of Ops |
| Flights and window compliance | Part 3, **6 columns instead of 9**. The three times move to part 2 |
| Residence check-in | *Collected* → bag line; *absent* and *called off* → problems |
| Transport | *On time*, *bags waited for trucks* and drive time → times; changed trucks → problems. Trip counts stay on Transport's Reports |
| Transport vouchers | Only *bags missing* and *waiting for SGS* stay, in part 1. The rest is on **All transport vouchers** |
| Warehouse, Airport | Bag line and times. *In holding* → part 1 when above 0 |
| Prohibited items | *Bags set aside* and *refused* → problems. The rest is on the Prohibited items page |
| Exceptions | Open → part 1; raised and resolved in the period → problems |
| Scans | Leaves the page; its CSV stays |
| Bags by status | Becomes the bar in part 1, with the lines of the Flight summary |
| Five export buttons | One **Download** menu |
| Reset demo data | Leaves the page (question 4) |

## 5 · Words

| Today | New |
| --- | --- |
| Accounted | Done |
| To move | Still to deliver |
| WH dwell | Time in the warehouse |
| Residence → WH | Drive to the warehouse |
| Reroutes | Trucks or drivers changed |
| Exceptions | Open problems (the menu keeps *Exceptions*) |
| In range | The name of the period |

*Residence → WH* is measured today from check-in at the door, which includes waiting for the truck. The new time is the drive only.

## 6 · Building it

**Phase 1 · Correct the numbers** (the page looks the same)
* `reportService.js`: each row of §2; one helper decides what is inside a period. `transportService.reportSummary`: average and changed trucks.
* `bagLedger` uses `countedBags`. Tests: one per row of §2, each written first so that it fails on today's code.

**Phase 2 · The new page**
* `reportService.opsOverview(state, user, { period, now })` returns the three parts, so the page does no counting itself. Periods are
  Riyadh days. It reuses `listFlights`, `MOVEMENT_LINES`, `truckReport` and `exceptionSummary`, so the numbers equal the other pages.
* `operations-manager/js/views/reports.js` is written again. Same address, same permission.

**Phase 3 · Download, print and guides**
* The Download menu, one A4 page to print, then `CLAUDE.md` and the testing guides.

**Existing browser tests to change**, because they read today's page: `truck-report`, `forecast`, `prohibited-items`, `transport-voucher`,
`flight-summary`. No new table and no SQL.

## 7 · Done when

* Changing the period changes everything in parts 2 and 3, and nothing in part 1.
* No bag is counted twice, and each total equals the Flights page, the Flight summary and the CSV.
* At most 20 numbers outside the table. On a phone, parts 1 and 2 fit in two screens.
* Someone who has never seen the page can say, in ten seconds, which flight needs help and how many bags are missing.

## 8 · Questions for the owner (recommended answers accepted)

| # | Question | Recommended |
| --- | --- | --- |
| 1 | Who reads this page most? | **Ops, at the end of a shift or day.** If it is for management, print matters more |
| 2 | Which periods? | **Today, Yesterday, Last 7 days, All.** They match how people speak. *6 h* and *3 days* go |
| 3 | May *Scans* leave the page? | **Yes.** The CSV stays for technical checks |
| 4 | Where should **Reset demo data** go? | **Only in System Admin**, where it already exists |
| 5 | Is any number missing that you ask for every day? | Tell me now, so it gets a place instead of being added later |
