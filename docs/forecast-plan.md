# The 24-hour forecast and the 12-hour window: why they look broken, and the fix

> **Status: all four phases are built**, with the recommended answers in §8. What was built differently is in §9.

**In one line:** the Forecast and the Window Monitor are often **empty**, they **drop a late flight at the very moment
it matters**, and they only turn amber or red **after** a deadline is missed. The fix keeps every flight that still
needs watching on the board, warns **before** a flight is late, and uses the same words as the Ops Flights page.

---

## 1 · What the two screens are for

| Screen | Who | Shows |
| --- | --- | --- |
| **Ops → Forecast** | Ops Manager | Flights whose cut-off is in the next 24 h, most urgent first (P1, P2…), each with its 12-hour window: 8 h collection · 2 h warehouse · 2 h drive |
| **Window Monitor** (`/monitor`) | the wall screen | The same flights, plus areas, trucks on the road and open problems. Read only |
| The **P numbers** on Warehouse, Airport and Transport screens | those roles | come from the same forecast list |

All of it comes from one function, `forecast()` in `shared/time/window.js`, and the alerts from `computeAlerts()`.

---

## 2 · Why it does not work: what I found (each one checked by running the code)

| # | Problem | Proof | Effect |
| --- | --- | --- | --- |
| **1** | **Imported flights are invisible for a whole day.** An import gives a new flight a *provisional* cut-off **48 h ahead**. The forecast only takes cut-offs **inside 24 h** | All 5 demo flights given the import's cut-off → Forecast: *empty*; Window Monitor: *0 flights* | Testing from an empty database, the Forecast and the wall board stay empty until Ops types the real cut-off. P numbers are missing on Warehouse, Airport and Transport screens too |
| **2** | **A late flight vanishes at its cut-off.** The forecast only takes cut-offs **in the future** | SV 1821, cut-off 10 min ago, bags still on the road: the Flights page says *Will miss cut-off* (red), the Forecast **does not list it** | The wall board loses the one red flight exactly when everyone should see it |
| **3** | **It does not forecast.** It turns amber only **after** a slot has ended | SV 1821, cut-off in 4.5 h, 6 bags still with travelers: Forecast says *On schedule*; Backend → Check-in already says **at risk** for the same flight. 36 minutes later: Forecast *Amber*, Check-in *overdue* | Ops is warned too late to act, and two screens disagree |
| **4** | **Every normal airport run shows amber.** The airport-run warning fires as soon as the 2 h drive *starts* if the bags are not yet at the airport, which is always true while the truck is driving | Unit test in `flightGroups.test.js` (the Flights page already ignores it) | A false alarm on the Forecast and the wall board for every flight, every day |
| **5** | **The P numbers can differ between screens.** The Ops screens rank with the bags that count (`liveBags`: no pre-v7 or withdrawn bags); Warehouse, Airport, Transport and Areas rank with **all** bags | `areaService`, `warehouseService`, `airportService`, `transportService` call `forecast(state.flights, state.bags, …)` | Two flights with the same cut-off can be P2/P3 on one screen and P3/P2 on another |
| **6** | **Words and labels.** "Red", "Amber", "On schedule" are colours, not meanings. "Recomputed every 5 min" is not true: the page also redraws whenever data syncs | `forecast.js`, `board.js` | Hard for a beginner, and the label misleads |
| **7** | **A provisional cut-off is not marked** on the Forecast or the wall board | the Flights card has the chip, the Forecast does not | Nobody can tell that the timings are only a guess |

What already works and stays: the 12-hour window maths (`windowFor`, `stageAt`), the order rule (earliest cut-off,
then most bags still to move), the 5-minute timer, and the Check-in priority (`collectionPriority`), which is the
model for the new *At risk* warning.

---

## 3 · The fix: which flights are on the board

One rule, in `flightService` (built on `forecast()`), used by the Forecast **and** the Window Monitor:

| Section (top to bottom) | Which flights | Ranked |
| --- | --- | --- |
| **Past cut-off, not finished** | cut-off has passed, not closed, and bags still not accounted for (not on the aircraft, held, rebooked, returned or refused) | **Yes, first** (P1…). They are the most urgent |
| **Next 24 hours** | cut-off in the next 24 h, as today | Yes, after the ones above |
| **Cut-off to confirm** | the cut-off is **provisional** (from an import) and more than 24 h away | **No.** Each has **Edit cut-off**, and says "the times below are a guess" |
| *(one quiet line)* | everything later: "3 more flights after the next 24 hours" | No |

A flight leaves the board when it is closed, cancelled, or every bag is accounted for. It moves to **Ops → Flights →
Completed** ("Ready to close"), where it already is.

All the other screens' P numbers come from the same ranked list, with **the same bags** (`liveBags`), so a flight
has one P number everywhere (problem 5).

---

## 4 · The fix: warn before a flight is late (*At risk*)

Each flight on the board gets one of four words, the same ones as the Ops Flights page:

| Word | Tone | When |
| --- | --- | --- |
| **On time** | green | nothing below |
| **At risk** *(new)* | amber, lighter | **Nothing is late yet, but at today's pace it will be**: see the stage rules below |
| **Behind** | amber | a stage is past its slot (today's amber) |
| **Will miss cut-off** | red | bags not at the airport by cut-off − 30 min (today's red) |

*At risk*, stage by stage. Every number is one the app already has:

| Stage | At risk when | Where the minutes come from |
| --- | --- | --- |
| Residence collection | the visits left × minutes per visit, shared out over the area's collectors, need more time than is left until collection closes | `collectionPriority` → band `at_risk`: **the very rule Backend → Check-in and the Check-in home use**, so the screens cannot disagree |
| Warehouse | the bags still to receive and screen need more time than is left until the warehouse slot ends | `truckTimes().receive()` and `screen(bags)` (measured times, else the settings) |
| Airport run | the bags are not on a truck when there is less than the drive time left until cut-off − 30 min | `truckTimes().airport()` |

The card says **why**: "At risk · 6 visits left need about 3 h, collection closes in 30 min".

Problem 4: the airport-run warning that fires as soon as the drive starts is **removed from `computeAlerts`**.
A truck really late for the airport is still caught: by the warehouse warning (bags not on the road when the drive
should start), by *At risk* (not enough drive time left) and by red. The Flights page's special case is then removed.

---

## 5 · The screens

**Ops → Forecast**

1. **Tiles**: Will miss cut-off · Behind · At risk · On time, with counts (tap = only those), like the Flights page.
2. **The sections of §3**, in order. *Past cut-off* has a red heading. *Cut-off to confirm* has **Edit cut-off** on each card.
3. **Each card**: P number, the word and why, a **12-hour window bar** with a "now" marker (collection · warehouse · drive,
   the part in progress highlighted), bags still to move, *Provisional cut-off* chip when it applies, **Bags & details**.
4. Header: "Updated live" (and the time), instead of "Recomputed every 5 min".

**Window Monitor**: the same sections, words and window bar, large for a wall. Empty board: "No flight needs watching
in the next 24 hours", plus "2 flights waiting for a real cut-off" when there are any.

**Other screens** (Warehouse, Airport, Transport, Areas): only the P numbers change, so that they agree. Nothing else.

---

## 6 · Where the code goes

| Piece | File | What |
| --- | --- | --- |
| Board rule | `shared/time/window.js` | `forecast(flights, bags, now, { pastDue: true })`: also takes flights past cut-off with bags still to move, ranked first. Same order rule after that |
| Bags | every caller | pass the counted bags (`liveBags`: no pre-v7, no withdrawn bags). One helper, exported from `flightService` |
| *At risk* | `shared/services/forecastService.js` (new, read only) | `outlook(state, flight, now)` → `{ word, tone, reason, stage }`. Uses `collectionPriority` and `truckTimes` |
| Board | `flightService.forecastBoard` | sections `pastDue` · `next24` · `toConfirm` + `laterCount`; each row carries its `outlook` |
| Alerts | `computeAlerts` | the airport-run amber removed; `flightGroup`'s special case removed |
| Words | `flightGroup` | Delayed now has three words (*At risk* stays in **On time** on the Flights page, as a chip, so a flight is not "delayed" before it is late) |
| Screens | `operations-manager/js/views/forecast.js`, `window-monitor/js/views/board.js` | §5 |

Nothing is saved: everything is worked out on every call, as today. No RBAC change, no migration, no SQL.

---

## 7 · Phases

| Phase | What | Done when |
| --- | --- | --- |
| **1 · The right flights** | §3: past-cut-off flights stay (ranked first), provisional ones listed apart, same bags everywhere; the airport-run false alarm removed. Unit tests: the three cases of §2 (problems 1, 2, 4) now pass; one P number per flight across Ops, Warehouse, Airport, Transport | `npm run check` green |
| **2 · At risk** | `forecastService.outlook` + tests: a flight is *At risk* exactly when Check-in says `at_risk`; warehouse and drive rules at their edges; nothing is stored | `npm run check` green |
| **3 · The screens** | Ops Forecast and Window Monitor as in §5. Browser tests: an imported flight shows under *Cut-off to confirm*, a flight past its cut-off stays on top in red, an at-risk flight says why, tiles filter, phone and dark mode, no sideways scroll | browser checks green |
| **4 · Docs** | CLAUDE.md, the role guides (Ops forecast, Window Monitor), the PDFs | guides match the screens |

---

## 8 · Questions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | Should flights with a provisional cut-off more than 24 h away be shown? | **Yes, apart, under "Cut-off to confirm"**, unranked, with **Edit cut-off**. Then an empty database is never an empty board after the imports |
| 2 | Keep a flight on the board after its cut-off while bags are still not accounted for? | **Yes, at the top, ranked first**, until it is closed or every bag is accounted for |
| 3 | This changes some P numbers on Warehouse, Airport and Transport screens (they will match Ops). OK? | **Yes.** One flight, one number |
| 4 | Add the *At risk* warning? | **Yes**, using the Check-in pace, so it agrees with Backend → Check-in |
| 5 | Remove the airport-run amber that fires when the drive starts? | **Yes.** It is a false alarm every day; the real cases are still caught |
| 6 | Show flights later than 24 h? | **Only as one quiet line** with the count ("3 more flights later"). Ops → Flights lists them all |

---

## 9 · What was built differently

* **At risk on the Ops Flights page** is a chip on an *On time* card (with the reason), not a fifth group: a flight is
  not *Delayed* before it is late.
* **The board is split, not re-ranked**: `forecastSections` returns `pastDue`, `next24`, `toConfirm`, `laterCount` and
  `summary`; `forecastBoard` stays the one ranked list (past-due first) that the wall board and the P numbers use.
* **`forecast()` counts the bags itself** (`countedBags`), so the Warehouse, Airport, Transport and Areas callers did not
  have to change to agree with Ops.
* **A flight with no bags yet** says "No bags yet" instead of a green "0 still to move".
* The window bar is one shared drawing, `shared/ui/windowBar.js`, sized by hours so the *now* marker sits where the time is.
* Code: `shared/time/window.js` (`forecast`, `countedBags`, `computeAlerts`), `shared/services/forecastService.js`,
  `flightService.forecastBoard` / `forecastSections`, `monitorService.wallBoard`; tests `tests/unit/forecastBoard.test.js`,
  `tests/e2e/forecast.spec.js`.
