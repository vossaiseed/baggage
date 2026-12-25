# Ops Flights page: Delayed · On time · Completed

> **Status: Phases 1 and 2 are built** with the recommended answers, plus one change from the owner: **Cancelled is a fourth tile**, next to the
> other three (not a small link). Phase 3 (the same words on Forecast, Window Monitor, Areas and Reports) is built too, and Transport's Window board and Dispatch use them as well. What was built differently is in §8.

**In one line:** the Ops home page sorts every flight into **Delayed**, **On time** or **Completed**, with a count for each
at the top. Ops sees at a glance which flights are late, which are fine and which are done.

```
┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│ Delayed    2 │ │ On time    3 │ │ Completed  1 │      Cancelled (1) ▸
└──────────────┘ └──────────────┘ └──────────────┘

Delayed (2)
  SV 1821  Will miss cut-off · 4 bags not at the airport, 25 min left      [Bags & details]
  GA 981   Behind · residence collection is past its 8 h slot, 3 bags     [Bags & details]
On time (3)
  PK 760   Warehouse stage · cut-off in 5 h                                [Bags & details]
  …
Completed (1)
  SV 1817  Ready to close · every bag is on the aircraft                   [Closure]
```

---

## 1 · What happens today

| Today | Problem |
| --- | --- |
| Tabs **Live · Cancelled · Closed · All**. *Live* is the default | A late flight and a fine flight sit in the same list. Only the card's colour says which |
| Live flights are sorted by cut-off only | A late flight with a later cut-off sits below fine ones |
| The card chip says **Red**, **Amber** or **On schedule** | "Red" and "Amber" are colours, not words. A beginner has to learn what they mean |
| A flight whose bags are all on the aircraft stays in *Live* until Ops closes it | It looks like work, but it is finished |
| *Do this next* counts only **red** flights as "behind schedule" | An amber flight is late as well, and is not counted |

What the app already knows (nothing new has to be saved):

* `computeAlerts()` (`shared/time/window.js`): **amber** = a stage is past its slot (collection 8 h, warehouse 2 h,
  airport run 2 h), **red** = bags will not be at the airport by cut-off − 30 min.
* `listFlights()` gives each flight its bag counts, stage and alerts. `counts.toMove` = bags not yet accounted for.
* `flight.status`: `Completed` (closed by Ops), `Cancelled`, or live (`Scheduled` / `New` / `Rebooked`).

---

## 2 · The rule: one group per flight

Worked out from top to bottom. The first rule that fits wins. **Derived on every call, never saved**, like the alerts.

| # | Group | When | Words on the card |
| --- | --- | --- | --- |
| 1 | **Cancelled** | `status` is Cancelled | "Cancelled" + reason. "N held bags to rebook" if any |
| 2 | **Completed** | `status` is Completed | "Closed" + when |
| 3 | **Completed** | It has bags and every one is accounted for (on the aircraft, held, rebooked, returned or refused) | "Ready to close". The card's button is **Closure** |
| 4 | **Delayed** | A **red** alert | "Will miss cut-off" + the alert ("4 bags not at the airport by cut-off − 30 min") |
| 5 | **Delayed** | An **amber** alert | "Behind" + the alert ("Warehouse stage is past its 2 h slot, 3 bags behind") |
| 6 | **On time** | Anything else | The stage: "Not started · opens in 3 h", "Residence collection", "Warehouse", "Airport run", "At the airport" |

Notes:

* A flight with **no bags yet** is *On time* before its cut-off. After its cut-off it is *Completed* ("No bags").
* A **provisional cut-off** does not change the group. The card keeps its "Provisional cut-off" chip, because the
  group is only as right as the time.
* A flight that was late and catches up moves back to *On time* by itself. Nothing is stored, so nothing has to be undone.
* Old (`legacy: true`) bags are already left out of every count. They stay left out here.

---

## 3 · The page

1. **Three tiles at the top**: Delayed · On time · Completed, each with its count. Delayed is red when above 0;
   the others stay calm. Tapping a tile shows only that group. Tapping it again shows all.
   **Cancelled (n)** is a small link beside them, not a tile.
2. **Under the tiles, the groups in this order:** Delayed → On time → Completed → Cancelled. Each group has a heading
   with its count and folds like the Backend lists (tap the heading). **Completed and Cancelled start folded.**
3. **Order inside a group:**
   * Delayed: *Will miss cut-off* first, then *Behind*; then the earliest cut-off.
   * On time: earliest cut-off first (the P1, P2… chip stays).
   * Completed: *Ready to close* first (Ops still has to act), then *Closed*, newest first.
   * Cancelled: held bags still to rebook first.
4. **The card's chip** becomes the group's word: *Will miss cut-off* (red), *Behind* (amber), *On time* (green),
   *Ready to close* / *Closed* (grey), *Cancelled* (red). The words "Red" and "Amber" go.
5. **The tabs Live · Cancelled · Closed · All are removed.** The tiles do their job.
6. **Do this next** counts **all** delayed flights, red first: "2 flights are delayed: SV 1821 will miss its cut-off".
   A flight that is *Ready to close* gets its own line: "SV 1817 is ready to close".
7. **Phone:** the three tiles sit in one row (numbers only, word under it). Groups and cards as today.
8. The page still redraws every minute, so a flight changes group on its own as time passes.

Nothing else on the page changes: **New flight**, **Bags & details**, **Rebook**, **Edit cut-off**, **Cancel flight**.

---

## 4 · Where the code goes

| Piece | File | What |
| --- | --- | --- |
| The rule | `shared/services/flightService.js` | `flightGroup(row, now)` → `{ group, label, tone, reason }`, pure. `listFlights` adds it to each row. `FLIGHT_GROUPS` (order) in `shared/constants.js` |
| A summary | same | `flightGroupSummary(rows)` → `{ delayed, on_time, completed, cancelled }` |
| The page | `operations-manager/js/views/flights.js` | tiles, grouped sections, fold, order inside groups, new chip, Do this next |
| Folding | reuse the pattern of `backend-team/js/flightGroups.js` (`foldTitle`, `wireFolds`) | the folded set lives in the view module, like Backend |
| Styles | `operations-manager/css/operations-manager.css` | tiles, group heading. Dark mode through the existing tokens |

No RBAC change, no new data, no migration, no SQL, no new bag status. **The rule decides nothing**: closing a flight
still goes through `closureChecklist`.

---

## 5 · Phases

| Phase | What | Done when |
| --- | --- | --- |
| **1 · The rule** | `flightGroup` + `flightGroupSummary` + unit tests for every row of §2 and its edges (cut-off just passed, 0 bags, all bags held, amber and red together, a flight that catches up) | `npm run check` green |
| **2 · The page** | §3 on the Ops Flights page. Browser test: a delayed, an on-time and a completed flight land in the right group, tile counts match, a tile filters, Completed starts folded, phone width has no sideways scroll, light and dark screenshots | `npm run check` + browser checks green |
| **3 · Same words elsewhere** *(optional)* | Ops → Forecast, Ops → Areas, Ops → Reports and the Window Monitor say *On time / Behind / Will miss cut-off* instead of *On schedule / Amber / Red* | Every screen uses `flightGroup`'s words; a test fails if one says "Amber" |
| **4 · Docs** | CLAUDE.md, the two role guides (Ops section: O-cases and OP-steps), the PDFs | guides match the screen |

Phase 2 also updates the tests that use the old tabs: the Cancelled filter (role guide O15) becomes the **Cancelled**
link, and the "Window Monitor shows the same flights as Ops" test reads the cards of every group.

`tests/unit/status.test.js` counts the status words. The new words (*Behind*, *Will miss cut-off*, *Ready to close*)
each need a tone there, or the test fails. That is on purpose.

---

## 6 · Risks

| Risk | Answer |
| --- | --- |
| A flight jumps between groups every minute near a boundary | Alerts only switch at fixed times (end of a slot, cut-off − 30 min) or when a bag moves. It cannot flicker |
| *Completed* hides a flight that still needs Ops | *Ready to close* is listed first, has the **Closure** button and is in *Do this next* |
| A delayed flight hides in a folded group | Delayed is never folded and is always first |
| The Window Monitor and Ops disagree | Both read `flightGroup` (Phase 3). Until then the Monitor keeps its own colours, which come from the same alerts |

---

## 7 · Questions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | Is *amber* (a stage past its slot) **Delayed**, or only *red*? | **Both are Delayed.** The card says which: *Behind* (amber) or *Will miss cut-off* (red) |
| 2 | Is a flight whose bags are all on the aircraft, but not closed yet, **Completed**? | **Yes, as *Ready to close***, listed first in Completed, with the Closure button |
| 3 | Where do **cancelled** flights go? | **A fourth, small group, folded**, reached by the *Cancelled (n)* link. They are neither late nor done |
| 4 | Does a flight that has not started yet (window opens later) count as **On time**? | **Yes**, with "Not started · opens in 3 h" |
| 5 | Does an open High problem (broken seal, missing bags) make a flight **Delayed** by itself? | **No.** Missing bags already make it late through the time rule. The card still shows the problem as a chip |
| 6 | Use the same words on Forecast, Areas, Reports and the Window Monitor (Phase 3)? | **Yes**, after Phase 2 is checked on screen |

---

## 8 · What was built differently

* **Cancelled is a fourth tile** (owner's request), so the page shows four tiles: Delayed · On time · Completed · Cancelled.
* **The airport-run amber does not make a flight Delayed** (since removed from `computeAlerts` itself, `docs/forecast-plan.md`). `computeAlerts` raises it as soon as the drive slot *starts*
  with bags still on the road, which is the normal case. A flight really late for the drive is still caught: its bags are
  not on the road when the slot starts (warehouse amber), or not at the airport by cut-off − 30 min (red). `computeAlerts`
  itself is unchanged, so the other screens still show that amber.
* **Completed and Cancelled start folded only when nothing is left to do**: a *Ready to close* flight or held bags to
  rebook keep the group open. A group folded or opened by hand stays that way until the page is reloaded.
* **On phones the tiles are 2 × 2**, because "Completed" and "Cancelled" did not fit four in a row.
* On time cards do not repeat the stage under the counts (the counts line already names it); a flight not started yet says
  "Not started · opens in …".
* Code: `flightGroup`, `groupFlights`, `flightGroupSummary` in `shared/services/flightService.js`; `FLIGHT_GROUPS` +
  `FLIGHT_GROUP_LABELS` in `shared/constants.js`; tests `tests/unit/flightGroups.test.js`, `tests/e2e/ops-flight-groups.spec.js`.
