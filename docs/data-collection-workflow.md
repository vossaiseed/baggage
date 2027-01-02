# Data collection — flight-wise, source-wise, area-wise

How traveler data is collected before a bag can move, and which sources must agree.

Everything below is one shared read model, `shared/services/collectionDataService.js`, so the
Backend desk (**Backend Team → Data collection**) and Operations (**Ops → Areas**) can
never disagree about a traveler.

## The workflow

**Rule:** the **airline file** and the **Hajj Mission list** are required and must agree. **Nusuk is optional.**

```
  Import airline file ──► Import Hajj Mission file ──► match ──► matched ──► Match & verify ──► visit + bags
  (required)              (required)                     │
                                                         ├─► mismatch: Fix (choose the right source, reason)
  Import Nusuk file ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ►┤
  (optional, at any time)                                └─► missing: waits for the airline or the Hajj Mission
```

* Import the airline file before the Hajj Mission file: a mission row never creates a traveler.
* Nobody waits for Nusuk, and a Nusuk outage stops nothing. A traveler Nusuk does hold must agree with it too.
* Nusuk arriving after a traveler was verified: nothing happens if it agrees; **Re-check against Nusuk** if not.
* **The address** comes from the Nusuk file or from the optional address columns of the Hajj Mission file. Without one
  the traveler is verified but the row says **No bags yet — No address yet**, and nobody can be sent. Nusuk's address
  wins over the mission's, unless a visit is already open on it.
* The check-in at the door did not change: Nusuk ID card scan, or the last 4 passport characters for a traveler with
  no Nusuk ID.

## The stages a traveler can be in

`collectionDataService.STAGES` — exactly one per traveler, and the action it asks for:

| Stage | Means | Next action |
|---|---|---|
| `to_verify` | the airline and the Hajj Mission agree (and Nusuk, if it holds them) | Match & verify |
| `mismatch` | the sources disagree on a field | Fix (choose the right source, reason required) |
| `awaiting_airline` | the airline file does not have them | Import airline file |
| `awaiting_mission` | the airline has them, the Hajj Mission list does not | Import Hajj Mission file |
| `no_flight` | their flight is not in Ops' schedule | — (Ops uploads it) |
| `recheck` | verified without Nusuk, which has since named them and disagrees | Fix |
| `verified` | done — (`verified_source: 'airline_only'` marks records from the old flight-data-only fallback) | — (unless bags are waiting, below) |
| `rejected` | sent back to Ops with a note | Fix |

**Verified is a verdict on the data, not on the bags.** `matchAndVerify` opens the residence
collection, creates the bags the airline allows, and tags them (travelers do not book). When the collection cannot
open, the traveler stays verified and the row gives the reason (`noCollectionReason`); once it can,
`canOpenCollection` offers it. Bags that arrive *after* it — an extra bag presented at the residence — stay at `Declared`, and nothing can check
them in until Backend takes that step. The row carries `bagsToTag` (`bagService.bagsAwaitingVerify`, the
one definition of "waiting": not withdrawn, still `Declared`) and keeps `canVerify` true while there are
any, as long as the sources still agree — a data question outranks a bag. `collectionSummary` adds
them up as `bagsToTag` / `travelersToTag`, which is what the desk's "Tag N bag(s) added since verifying"
bulk action counts; both it and the row's own button call the same `matchAndVerify`. The bulk action
(`tagLateBookedBags`) takes only those travelers, and "Verify all N matched" (`verifyAllMatched`) takes only unverified ones whose
sources agree. Both stay inside the flight and airline filters, so each does exactly what its number says.
| `no_data` | no source holds them | — |

## The four groupings

| Grouping | Call | Order |
|---|---|---|
| Flight-wise | `byFlight(state, user, filters)` | earliest baggage cut-off first |
| Airline-wise | `byAirline(state, user, filters)` | by airline code, "No airline" last; each airline carries its policy and its own flight-wise breakdown |
| Source-wise | `bySource(state, user, filters)` | no Hajj Mission record, no airline record, airline + mission, all three |
| Area-wise | `byArea(state, user, filters)` | by area name, unmapped last; each area carries its own flight-wise breakdown |

`filters` is `{ flightId, areaId, airlineCode }`. Every grouping is scoped through
`rbac.scopeFilter` on `travelers`, so an area-scoped role only ever sees its own area.

### The airline company

"The airline" is the flight's `airline_code`, falling back to the code the traveler record
carries — an airline-only traveler whose flight Check In does not have still belongs to one. Each
group carries that airline's **policy** (`bags_allowed`, `extra_bags_max`, `max_bag_weight_kg`,
`btic_codes`, `data_feed_status`), because those are the numbers its travelers' bags are actually
held to. A code with no policy row still gets its own group, labelled `XX — no airline policy`:
until it is added under System Admin → Airlines, `validateLpn` refuses every tag of that
airline's, so the gap is the point of the group, not a reason to hide the travelers.

`airlineBreakdown(state)` is the same grouping **with no traveler identity in it** — the groups
minus their rows, unscoped and gated by nothing. `adminService.listAirlines` calls it under its
own `airline_policy:manage` check, so the Admin airline-policy table and the Backend desk read
one classifier without a System Admin gaining `traveler:read`.

## One traveler, both sides

`travelerDetail(state, user, travelerId)` is a `collectionRows` row plus:

* **`fields`** — `name`, `passport` and `flight` (what `matchStatus` compares) with each side's
  value and a verdict (`agree` / `disputed` / `resolved`), then `booking_ref` and
  `boarding_pass_no`, which only the airline record carries (`airlineOnly: true`).
* **`policy`** and **`allowance`** — the airline's limits, and this traveler's declared bags
  against them (`overLimit` is bags beyond `bags_allowed + extra_bags_max`).
* **`bags`** — each bag's airline tag, weight, airline verdict and status.
* **`boarding`** — the boarding-pass number, whether it is verified, and any flag.

It decides nothing: `disputed` is whatever `matchStatus` still counts as unresolved, `resolved`
is what a Backend fix already settled. Scoped exactly like `collectionRows` — an area-scoped
role can only open a traveler in its own area; anyone else gets `NOT_FOUND`.

## Where it shows

* **Backend Team → Data collection** — the Nusuk banner, six tiles, an **airline** filter beside
  the flight filter, the grouping switch (By flight · **By airline** · By data source ·
  By collection area · All travelers) and the row actions. The columns the grouping *or* a filter
  already answers are dropped from the rows. Every row's ⋯ menu opens **Traveler details**:
  `travelerDetail` rendered as the airline's record beside the Hajj Mission's and Nusuk's, that airline's policy,
  the residence, and the traveler's bags and tags.
* **Ops → Areas** — each area carries its data-collection standing and its flight-wise
  breakdown; "Data collection" opens the flight-wise, **airline-wise** and source-wise tables for
  that area. A Nusuk outage and the travelers with no collection area are called out above the
  list.
* **System Admin → Airlines** — each airline row carries its travelers, how many are
  verified and their declared bags, from
  `airlineBreakdown`. Travelers under a code the table does not hold are called out above it
  (`adminService.unknownAirlines`). Pre-v7 (`legacy`) flights and travelers are excluded from
  every count on the row.
* **System Admin → Integrations** — "Simulate outage" on Nusuk is what takes it down for the
  demo (`state.simulated.outages.nusuk`, cleared by "Reset demo data").

## Demoing it

1. Backend (`BE-001`) → Data collection → **Import airline file** with a traveler Nusuk does not have, e.g.

   ```csv
   booking_ref,passport,name,flight,boarding_pass_no
   GAN6V9,ZZ9999999,Bilal Haq,GA 7005,BP-GA7005-009
   ```

2. The row reads **Awaiting Hajj Mission**. **Import Hajj Mission file**:

   ```csv
   passport,name,group_no,building,flat_no,street,district,phone,landmark
   ZZ9999999,Bilal Haq,G-12,Mission House,12,,Aziziyah,+966500000099,
   ```

3. **Match & verify**: the visit opens at Mission House with the bags the airline allows. Nusuk was never needed.
