# Truck workflow — address stops and warehouse zones

A two-phase change to how trucks are dispatched and how bags move through the warehouse.
Each phase ships on its own with `npm run check` green.

> **Status: Phase A is built** (§2) — see `CLAUDE.md` → "Address stops". **Phase B (§3) is not.**
> What shipped differs from this plan in three places, each marked **⌁ as built** below.

**The one-line summary.** Today a truck is sent to a *district* after check-in is finished, and the
airport truck is assigned *after* screening. After this change a truck is sent to a *building* as
soon as Backend verifies it, and the airport truck is assigned to a *warehouse zone* before
screening starts.

**No new bag status.** The 13 statuses in `shared/constants.js` are untouched. Both changes are
routing information — *where* a bag is and *which truck it is for* — not new states it can be in.
That is the whole reason this stays small.

---

## 1 · Where the workflow is today

```
Backend verifies          Check-in at the residence        Transport                Warehouse
─────────────────         ─────────────────────────        ─────────                ─────────
Declared                  Tag Assigned                     Checked-in               Received at Warehouse
  → Data Verified   ───▶    → Checked-in            ───▶     → Loaded to      ───▶    → Screened
  (internal label)          handToTransport()                 Collection Truck        → Loaded to Airport Truck
                            area.pending_pickups += n
                                   │                            │                        │
                                   └── the Manager's Dispatch ──┘                        └── airport truck
                                       screen shows one row                                  requested only
                                       per collection AREA                                   once bags are Screened
```

Four facts that shape the change:

| Fact | Where | Why it matters |
| --- | --- | --- |
| A trip is tied to **one collection area** | `Trip.area_from`, `dispatchCollectionTrip(state, areaId, …)` | Dispatch granularity is a district, not an address. |
| A bag is only collectable once **check-in handed it over** | `eligibleBags()` reads `assignment.handed_bag_ids` | The truck can never arrive before check-in is done. |
| Verifying a traveler **also tags their bags** | `matchAndVerify` → `tagVerifiedTraveler` | One Backend action reaches `Tag Assigned`, so a verified stop is ready to visit. |
| A warehouse is **one undivided space** | `warehouses` rows are `{ id, name }` | There is nowhere to say "zone A"; one airport truck serves the whole site. |

And one fact that makes the change cheap:

> **`collectionAssignments` already carry `residence_id`.** Grouping pickups by building needs no
> new field and no address parsing — `Residence` already holds `building`, `flat_no`, `street`,
> `district`, `lat`, `lng`, and already allows several travelers per record (`traveler_ids`).

---

## 2 · Phase A — the truck goes to a building, not a district

### 2.1 What a "stop" is

A **stop** is one `Residence`. It is a **read model, not a new entity** — derived the same way
`collectionDataService.collectionRows` is, so no two screens can disagree:

```js
// shared/services/transportService.js
pickupStops(state, user, { now }) -> [{
  residence,            // the building
  area,                 // the CollectionArea it sits in
  flight,               // earliest cut-off among its travelers
  travelers: [...],     // who lives there, flat no. each
  bags: { verified, tagged, checkedIn, loaded },
  readiness: 'Verified' | 'Checking in' | 'Ready' | 'Collected' | 'Blocked',
  priorityRank, alertLevel,
  openTrip,             // the trip that already covers this stop, if any
}]
```

`readiness` is the only new vocabulary, and it is four words derived from bag statuses already in
the store:

| readiness | Means | Derived from | Dispatch? |
| --- | --- | --- | --- |
| **Verified** | Backend verified *and tagged*; check-in has not arrived | bags `Tag Assigned`, assignment `Assigned` | yes — early |
| **Checking in** | Check-in Staff are on site | assignment `En Route`, `Arrived` or `Collected` | yes |
| **Ready** | handed over — load it | assignment `Handed to Transport` | yes |
| **Collected** | already on a truck | bags `Loaded to Collection Truck` or later | no |
| **Blocked** | nobody to collect from | assignment `Traveler Absent`, `Rescheduled` or `Cancelled` | **never** |

> **Corrected after merging `main`.** `main`'s auto-tagging (PR #7) means one Backend action now
> takes bags `Declared → Data Verified → Tag Assigned`, so a stop is never found sitting at
> `Data Verified` and tagging no longer happens at the door. The first state is therefore keyed on
> `Tag Assigned`, and the at-the-door state is check-in, not tagging. `Blocked` is the fifth state
> the first draft missed: sending a truck to an absent traveler is a real bug, and it is one
> `filter` to prevent.

### 2.2 The dispatch trigger moves to verification

`matchAndVerify` already takes bags `Declared → Data Verified → Tag Assigned` (it auto-tags from
the airline feed). That is now also what puts the building on the Transport Manager's Dispatch
screen — **one added `notify`, no new logic**:

```js
// shared/services/backendService.js, inside matchAndVerify, after the bags advance
notify(state, { role: 'transport_manager',
  title: `Pickup verified — ${res.building}`,
  body: `${n} bag(s) at ${res.building}, ${res.district}. Cut-off ${fmt(flight.cut_off_at)}.`,
  link: '#/' }, ctx);
```

The Manager may dispatch a stop at **Verified**, not only at **Ready**. The truck and the Check-in
Staff meet at the address; the truck loads what check-in has tagged.

### 2.3 One trip, several buildings, one area

```
Trip (type: 'Collection')
  area_from:     'AREA-AZIZIYAH'     ← kept: routes the trip to a warehouse, and rbac scopes on it
  residence_ids: ['RES-00001', 'RES-00007']   ← NEW: the stops, in visiting order
  stops: [{ residence_id, status, arrived_at, loaded_count, presented }]   ← NEW: per-stop log
```

**Every stop on a trip must sit in the same collection area.** That single constraint is what keeps
the change small: `area_from` still decides the warehouse, `rbac`'s `area` scope rules still work
unchanged, and the window/forecast maths is untouched.

New signature:

```js
dispatchCollectionTrip(state, { residenceIds, driverId, truckId }, ctx)
// was: dispatchCollectionTrip(state, areaId, { driverId, truckId }, ctx)
```

Replaces *"one active trip per area"* with *"one active trip per stop"* — a second truck can work
the same district at the same time, which is the point of addressing the stop.

### 2.4 Loading, per stop

`loadCollectionTrip(state, tripId, { presented }, ctx)` becomes
`loadStop(state, tripId, residenceId, { presented }, ctx)`:

* expected = bags at **that residence** that are `Checked-in` and unclaimed (the existing
  `handed_bag_ids` log stays the source of truth — the driver loads what check-in logged);
* a mismatch raises the existing `Count Mismatch` exception and blocks **that stop only**, not the
  whole run;
* a match advances those bags `Checked-in → Loaded to Collection Truck` (unchanged `advanceBag`);
* `departTrip` is allowed once **at least one** stop is loaded; stops still `Pending` are recorded
  on the trip and a `Pickup Skipped` note goes to Ops.

**New failure mode, stated plainly:** the truck can now arrive before check-in has tagged anything.
`loadStop` returns `NOT_READY` with the stop's readiness instead of raising a count exception —
arriving early is a scheduling miss, not a missing bag.

> **⌁ as built.** Two additions the plan did not have. `skipStop(tripId, residenceId, reason)` lets
> a driver deliberately leave a building behind (reason required → `Pickup Skipped` to Ops) rather
> than only having it happen implicitly at departure. And `Pickup Skipped` had to be registered in
> `EXCEPTION_TYPES_V7`, which made `tests/unit/status.test.js`'s vocabulary count fail at 68 → 69 —
> exactly the guard doing its job, since a new status word owes a stage and a tone.

### 2.5 `area.pending_pickups` becomes derived

It is a stored counter mutated in three places (`checkinService.handToTransport` +1,
`transportService` −1, seed/migration init) and read by four screens. With stops it has to be
per-residence, and a per-residence stored counter is worse. **Derive it** from the assignments
instead — `pickupStops` already computes exactly this number:

```js
// shared/services/areaService.js
pendingPickups: pickupStops(state, user, { now })
  .filter((s) => s.area.id === area.id && s.readiness === 'Ready')
  .reduce((n, s) => n + s.bags.checkedIn, 0),
```

One mutable field deleted, one source of truth. `migrations/005` drops the stale field.

---

> **⌁ as built.** The Dispatch board also had to be re-ordered. It ranked areas with
> `windowBoard`'s `priorityRank`, which counts only bags already *handed over* — so before check-in
> starts every area ranks 99 and the board came out in an arbitrary order, exactly when the Manager
> needs the earliest cut-off first. Each area row now takes the rank of its most urgent building.

## 3 · Phase B — warehouse zones and the second truck

> **⌁ Partly built (16 Dec 2026):** the airport truck is now sent **before screening**, and `requestAirportTruck`
> is **gone** — receiving a load tells Transport. **Not built:** zones, and rule 3's gate (screening is *not*
> blocked while there is no truck). The rest of this section is the original plan.

### 3.1 A zone is a string, not a collection

```js
// shared/seed/baseAccounts.js
{ id: 'WH-MAKKAH', name: 'Check In Central Warehouse — Makkah',
  zones: ['A', 'B', 'C'] }     // NEW — a plain array of names
```

No `warehouseZones` collection, no ids, no CRUD screen. Admin edits the list on the warehouse row
if it ever needs to change. A zone is a label on a dock, and the model should say exactly that.

Two new fields carry it:

| Field | On | Set by |
| --- | --- | --- |
| `warehouse_zone` | `Bag` | `completeReceiving` — the transfer off truck 1 |
| `zone` | `Trip` (type `Airport`) | `dispatchAirportTrip` — truck 2's dock |

### 3.2 The flow

```
TRK-001 (collection) arrives
   │  startReceiving      scan truck QR            ← unchanged
   │  scanBagAtWarehouse  scan each label          ← unchanged
   ▼
completeReceiving(tripId, { zone: 'A' })           ← NEW argument
   bags → Received at Warehouse,  warehouse_zone = 'A'
   │
   │   ◀── this is the "truck to another truck" transfer point
   ▼
requestAirportTruck({ zone: 'A' })  ──▶  Transport Manager
                                          dispatchAirportTrip({ warehouseId, zone: 'A', driver, truck })
                                          TRK-002 backs onto dock A
   ▼
screenBags(ids)   ← GATED: every bag's zone must already have an open airport truck
   bags → Screened
   ▼
scanBagToAirportTruck  ← refuses a bag whose warehouse_zone ≠ trip.zone
   bags → Loaded to Airport Truck
```

### 3.3 The three rules this adds

1. **`completeReceiving` needs a zone.** The Receiving screen gains one `<select>` of the
   warehouse's zones. Short-count behaviour, the truck-QR scan and the per-label scans are all
   unchanged.
2. **One open airport truck per zone**, not per warehouse — `dispatchAirportTrip`'s existing
   `ALREADY_DISPATCHED` check keys on `(warehouse_id, zone)` instead of `warehouse_id`.
3. **Screening is gated on the onward truck.** `screenBags` throws `NO_ONWARD_TRUCK` naming the
   zone if that zone has no Airport trip in `Dispatched` or `Loaded`. The Screening screen shows
   *"Zone A has no onward truck yet"* with the **Request an airport truck** button beside it.

> **The cost of rule 3, so it is a decision and not a surprise.** It couples screening to truck
> availability: if no truck is free, screened-ready bags wait in the zone and the 2 h warehouse
> timer keeps running toward amber (90 min) and red (120 min). That is the behaviour you asked
> for — bags are not screened until their onward truck is on the dock — and it does make a
> fleet shortage visible early instead of at loading time. If it proves too strict in the demo,
> relaxing it is deleting one `throw`.

`scanBagToAirportTruck` gaining the zone check (rule 3's enforcement at load time) is the only
other line of new logic; everything else is a field flowing through.

---

## 4 · What is NOT changing

Worth listing, because it is most of the system:

* **The 13 bag statuses** and their one-step-forward rule. No additions, no reordering.
* **`shared/rbac.js`** — no new permission, no preset change. The Transport Manager already holds
  `trip:*` and `dispatch:assign`; the Warehouse Manager already holds `truck:request` and
  `bag:advance:Screened`.
* **Scan points.** Still one scan per hand-off: residence airline tag + internal label, warehouse
  truck QR + each label, loading label, airport offload label, SGS list. A zone is written at
  receiving, not scanned.
* **The time window** (`shared/time/window.js`): 8 h collection, 2 h warehouse, 2 h drive, the 24 h
  forecast, the amber/red thresholds.
* **Check-in**, **Airport Coordinator**, **SGS handover**, **holding/rebooking**, and every arrival
  app.
* **Service entry points.** Every status change still goes through `bagService.advanceBag`; every
  trip change through `transportService`; every warehouse change through `warehouseService`.

---

## 5 · Files, phase by phase

### Phase A — address stops

| File | Change |
| --- | --- |
| `shared/models.js` | `makeTrip`: add `residence_ids`, `stops`. Refresh the stale "Transport Staff" docstring. |
| `shared/services/transportService.js` | `pickupStops()` (new read model); `dispatchCollectionTrip` new signature; `loadStop` replaces `loadCollectionTrip`; `departTrip` allows partial runs; `windowBoard` rows become stop-aware. |
| `shared/services/backendService.js` | `matchAndVerify`: one `notify` to the Transport Manager. |
| `shared/services/areaService.js` | `pendingPickups` derived from `pickupStops`. |
| `shared/services/checkinService.js` | `handToTransport`: drop the `pending_pickups` mutation; keep `handed_bag_ids` (still the hand-off log). |
| `shared/migrations/005-address-stops.js` | Backfill `residence_ids`/`stops` on existing trips from `area_from`; delete `area.pending_pickups`. |
| `transport/js/views/manager/dispatch.js` | Rows become stops grouped under their area; readiness chip; multi-select stops for one truck. |
| `transport/js/views/manager/trip.js` | Per-stop count-and-load instead of one count for the run. |
| `warehouse-staff/js/views/receiving.js` | Show the buildings a truck collected from, not just the area. |

### Phase B — warehouse zones

| File | Change |
| --- | --- |
| `shared/seed/baseAccounts.js` | `zones: ['A','B','C']` on `WH-MAKKAH`. |
| `shared/models.js` | `makeBag`: `warehouse_zone`. `makeTrip`: `zone`. |
| `shared/services/warehouseService.js` | `completeReceiving(…, { zone })`; `screeningQueue` groups by zone; `screenBags` gate; `requestAirportTruck({ zone })`; `loadingQueue` per zone; `scanBagToAirportTruck` zone check; `monitorRows`/`warehouseSummary` per zone. |
| `shared/services/transportService.js` | `dispatchAirportTrip({ …, zone })`; one open truck per `(warehouse, zone)`. |
| `shared/seed/validate.js` | A bag at a warehouse has a zone the warehouse declares. |
| `warehouse-staff/js/views/{receiving,screening,loading,monitor}.js` | Zone select on receiving; zone column + the "no onward truck" state elsewhere. |
| `transport/js/views/manager/dispatch.js` | Airport runs row shows the zone. |
| `system-admin/js/views/*` | Zone list on the warehouse row (read-only is fine for the demo). |

---

## 6 · Tests

| Phase | Added to | Asserts |
| --- | --- | --- |
| A | `tests/unit/transportService.test.js` | `pickupStops` groups two travelers in one building into one stop; readiness walks Verified → Tagging → Ready → Collected; two trucks may work two buildings in one area at once; `loadStop` loads one stop and leaves the other Pending; an early arrival is `NOT_READY`, not a count mismatch. |
| A | `tests/unit/checkin.test.js` | `handToTransport` no longer writes `pending_pickups`; the derived number still matches. |
| A | `tests/unit/statusMigration.test.js` | `005` backfills `residence_ids` on an existing trip and drops the stale counter, idempotently. |
| B | `tests/unit/warehouseService.test.js` | `completeReceiving` stamps the zone; `screenBags` throws `NO_ONWARD_TRUCK` before truck 2 is dispatched and succeeds after; a zone-B bag is refused on the zone-A truck; two zones run independently. |
| Both | `tests/e2e/departure-line.test.js` | One bag still walks all 13 statuses, now via one building stop and one zone. |
| Both | `tests/e2e/apps.spec.js` | Browser: TM sends a truck to a building straight off a Backend verification; WM receives into zone A, is blocked from screening, requests a truck, TM dispatches it to zone A, screening then succeeds. |

---

## 7 · Sequencing

**Phase A first, and alone.** It touches dispatch, check-in hand-off and one migration; nothing in
Phase A depends on zones. Ship it, run the demo guide's stops 5–8, then start Phase B.

Phase B's only dependency on Phase A is cosmetic (the receiving screen naming buildings), so if
Phase A stalls, B can go first.

**Estimate, in the units this repo uses:** Phase A ≈ 2 days (the read model plus the Dispatch and
trip screens are most of it), Phase B ≈ 1.5 days. Docs and `CLAUDE.md` half a day on top.

## 8 · The two judgement calls, stated

1. **Stops on one trip must share a collection area.** Lifting that would let one truck cross
   districts, but `area_from` is what routes a trip to its warehouse and what `rbac` scopes on —
   lifting it means touching the scope rules, the warehouse queues and the forecast. Not worth it
   until a demo actually needs a cross-district run.
2. **Screening waits for the onward truck** (§3.3, rule 3). Asked for, implemented as asked, and
   the trade-off is written down above so it can be reversed with one deletion.
