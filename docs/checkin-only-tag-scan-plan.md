# The airline bag tag is scanned in one place only: Check-in Staff

Status: **built** (see §8 for where the build differs from this plan). Request: the airline tag on a bag is scanned **once, by the Check-in Staff at the residence**, and by no other role. It follows `docs/single-scan-plan.md`, which took the bag scan from three to one on the happy path but kept per-bag scans as a fallback in two more roles.

## 1. Analysis: who scans a bag's airline tag today

Read from the code (`recordScan` callers and the scanner mounts), not from the docs.

| # | Role | Screen | What is scanned | Service · scan step | Per-bag tag scan? |
|---|---|---|---|---|---|
| 1 | **Check-in Staff** | Assignment → Attach & scan tags | the airline tag (ITF), once per bag | `checkinService.scanTag` · `RESIDENCE_AIRLINE_TAG` | **Yes — the one we keep** |
| 2 | Transport Manager | Trip → pickup building | optional **truck QR** | `transportService.scanCollectionTruck` · `COLLECTION_TRUCK_QR` | No (truck) |
| 3 | Warehouse Manager | Receiving | **truck QR** | `warehouseService.startReceiving` · `WAREHOUSE_TRUCK_QR` | No (truck) |
| 4a | Warehouse Manager | Loading | **airport-truck QR** | `warehouseService.scanAirportTruck` · `WAREHOUSE_AIRPORT_TRUCK_QR` | No (truck) |
| **4b** | **Warehouse Manager** | Loading, after a wrong count ("Find the difference") | **a bag's airline tag** | `warehouseService.scanBagToAirportTruck` · `WAREHOUSE_LOAD_LABEL` | **Yes — fallback, remove** |
| 5a | Airport Coordinator | Offload | **truck QR** | `airportService.scanTruckAtAirport` · `AIRPORT_TRUCK_QR` | No (truck) |
| **5b** | **Airport Coordinator** | Offload, after a wrong count | **a bag's airline tag** | `airportService.scanBagAtAirport` + `completeOffload` · `AIRPORT_OFFLOAD_LABEL` | **Yes — fallback, remove** |
| **6** | **Airport Coordinator** | SGS handover, a bag the Authority disputes | **a bag's airline tag** | `airportService.scanDisputedTag` · `SGS_AIRLINE_TAG` | **Yes — only disputed bags, remove** |

Roles that never scan a bag tag, confirmed in `shared/rbac.js`: Backend (no `scan:record`, no `tag:attach`), Window Monitor (read-only), Ops, System Admin, Traveler. `tag:attach` is already held by Check-in only. **`scan:record` stays** on Transport, Warehouse and Airport because the truck QR scans still need it.

So after `single-scan-plan.md` a bag is scanned once on the happy path, but **three more places still scan a bag's tag**: 4b, 5b and 6. Those are the whole job.

### Two readings of "only one baggage tag", and which this plan follows
1. **One tag per bag.** Already true: the airline LPN is the only tag, and the old `RBL-D-` label was removed. Nothing to build.
2. **One tag *scan*, in the Check-in role.** This is the plan below. Truck QR scans are not bag-tag scans and stay.

If you meant something else (for example, drop the truck QR scans too), say so before work starts; section 6 lists that as a decision.

## 2. Target rule

> **A bag's airline tag is scanned exactly once, by Check-in Staff, at the residence. Every later hand-off scans the truck and matches the count. A difference is found by ticking bags off a list, never by scanning them.**

**One exception, added later at the owner's request:** before a prohibited item is recorded, the Warehouse Manager scans the tag of the bag it was found in (`WAREHOUSE_SECURITY_TAG`, `docs/prohibited-items-plan.md` §12). It identifies the bag and moves nothing.

Allowed ScanEvent steps after the change: `RESIDENCE_AIRLINE_TAG` (bag) plus the four truck steps `COLLECTION_TRUCK_QR`, `WAREHOUSE_TRUCK_QR`, `WAREHOUSE_AIRPORT_TRUCK_QR`, `AIRPORT_TRUCK_QR`.

## 3. What replaces the three scans

Without a scan there must still be a way to find a missing bag. The pattern is the one the SGS handover already uses for the rest of its manifest: a list the person reconciles.

| Case | Today | New |
|---|---|---|
| **4b Warehouse count wrong** | scan each bag's tag onto the truck | A **checklist** of the picked bags (airline tag number, traveler, flight, weight). The Warehouse Manager taps **On the truck** on each bag actually there. Un-ticked bags are the difference. When every picked bag is ticked, or the person removes the missing ones from the pick with a reason, the load completes. |
| **5b Airport count wrong** | scan each bag's tag off the truck | The same checklist of the trip's loaded bags: tap **Came off** on each. Un-ticked bags are the difference. All ticked → receive. Short and confirmed → **Report missing** (High *Count Mismatch* naming the tags); the bags found are received, the missing ones stay `In Transit to Airport`. |
| **6 SGS disputed bag** | scan the disputed tag to clear the dispute | **Resolve dispute** on the row: a short note is required (what the officer checked), then the dispute clears. |

Policy decisions kept as they are: **a wrong count still blocks** (loads or receives nothing, raises the exception, switches the screen to "Find the difference"). Counts are still **typed, never pre-filled**.

What is lost, and why it is acceptable: an individual bag is no longer machine-proven at stages 4b/5b/6. The stage-6 tag list against the SGS manifest, the typed count and the audit trail of who ticked what still catch a swap, and a swap is rare enough that it is the Warehouse Manager reading a tag number off the list, not a scanner job.

## 4. Work needed

### 4.1 Services (the only place state changes)
| File | Change |
|---|---|
| `shared/services/warehouseService.js` | Remove `scanBagToAirportTruck`. Add `checkBagOnTruck(state, tripId, bagId, ctx)` (tick) and `untickBag`; add an optional `exclude: [{bagId, reason}]` to `loadBagsOntoTruck` or a `dropFromPick` helper so a missing bag can be left behind with a reason. Ticking writes `audit('warehouse.load_tick')` — **no ScanEvent**. |
| `shared/services/airportService.js` | Remove `scanBagAtAirport` and `scanDisputedTag`. Replace `completeOffload` with `checkBagOffTruck(state, tripId, bagId, ctx)` + `completeOffload(state, tripId, { reportMissing }, ctx)`. Add `resolveDispute(state, handoverId, bagId, { note }, ctx)` (note required, `audit('airport.dispute_resolved')`). `offloadProgress` keeps its shape and reads the ticked ids. |
| `shared/services/checkinService.js` | No behaviour change. Keep `scanTag` as the one bag scan. Tidy the doc comment to say it is the only one. |
| `shared/services/tagService.js` | Fix the file header: it says the tag is "scanned at every hand-off", which has been wrong since `single-scan-plan.md`. |
| `shared/rbac.js` | No change. `tag:attach` is already Check-in only; `scan:record` stays for the truck QR. |
| `shared/constants.js` | Remove `WAREHOUSE_LOAD_LABEL`, `AIRPORT_OFFLOAD_LABEL`, `SGS_AIRLINE_TAG` from any live step list. Old ScanEvents carrying them stay readable; `reportService` already groups by whatever string a row holds. |
| Stored fields | **No migration.** `trip.offload.scanned_bag_ids` keeps its name and now holds the ticked ids (rename it in a comment, not in data — trips are `jsonb` in Supabase, so the SQL does not change, and a rename would force an append-only migration for nothing). |

### 4.2 Screens (presentation only)
| File | Change |
|---|---|
| `warehouse-staff/js/views/loading.js` | After the truck QR, the scanner host disappears. In "Find the difference" mode show the checklist, not a scanner. The scanner stays for the truck QR only. |
| `airport-coordinator/js/v7/offload.js` | Same. Drop the `'Scan airline tag'` hint branch; "Find the difference" is the checklist with a **Report missing** action. |
| `airport-coordinator/js/v7/handover.js` | Remove the scan toggle and `createScanner`; each disputed row gets **Resolve dispute** with a required note (an inline field, not `window.prompt`). |
| `checkin-staff/js/views/assignment.js` | No change. The one tag scan lives here. |
| `shared/ui/scanner.js` | No change. It is generic; only the callers' hints change. |

### 4.3 Tests
Rewrite what pins the three removed scans: about **11** assertions in `tests/unit/warehouseService.test.js`, **26** in `tests/unit/airportService.test.js`, **2** in `tests/e2e/departure-line.test.js` (counted by grep, so the true number may be a little different). New checks:
* **Source guard** (`tests/unit/scanScope.test.js`): `recordScan` is called with a bag-tag step only from `checkinService.js`; every other `recordScan` call uses one of the four truck steps. This fails the day someone adds a second tag scan.
* **Line guard** (`tests/e2e/departure-line.test.js`): across the whole 13-status run, ScanEvents with `symbology: 'ITF'` come only from `RESIDENCE_AIRLINE_TAG`, exactly one per bag, and all other scans are truck QR.
* Service tests: count short → blocked + High exception + checklist; ticking all → completes; **Report missing** → received bags move, missing stay put; resolving a dispute without a note is refused; a Backend, Ops or Check-in user cannot tick or resolve (RBAC).
* Browser (`tests/e2e/apps.spec.js`): `npm run test:browser` — Warehouse Loading and Airport Offload show no tag scanner in "Find the difference"; the Handover page has no scanner.

### 4.4 Docs
`CLAUDE.md` ("Scan points" paragraph and the `scanTag` / Phase 5 / Phase 6 lines), `docs/single-scan-plan.md` (mark its fallback superseded), `docs/testing-guide.md`, `docs/testing-guide-by-role.md` and `docs/workflow-guide-by-role.md` (+ the two PDFs, regenerated), `docs/v7-departure-plan.md`.

## 5. Order of work, each step ending with `npm run check` green
1. **Guard tests first** (source guard + line guard), written to fail on the current code, so the removal is provable.
2. **Warehouse loading** (4b): service + screen + tests.
3. **Airport offload** (5b): service + screen + tests.
4. **SGS dispute** (6): service + screen + tests.
5. Delete the dead exports, the three constants, the stale comments; `npm run lint && npm run typecheck`.
6. `npm run test:browser`, then the manual walk-through below.
7. Docs and PDFs, last, so they describe what was built.

Size: roughly 2 days including tests and docs. Risk: **low–medium**. No bag status, RBAC preset, data model or Supabase table changes; the risk is the ~40 assertions that pin the old fallback.

## 6. Decisions needed
1. **Scope of "one".** Bag-tag scans only (recommended, this plan), or also drop the truck QR scans? Dropping them leaves nothing proving which truck took the bags.
2. **Strict mode.** Remove the fallback bag scans outright (recommended), or keep them behind a per-airline switch for an airline that demands per-bag proof? A switch brings back the three code paths this plan deletes.
3. **Dispute clearing.** Required note only (recommended), or also type the last 4 digits of the tag the officer read?
4. **Partial receipt at the airport.** On **Report missing**, receive the bags that did come off and leave the rest `In Transit to Airport` (recommended, nothing waits on one lost bag), or block the whole offload until all are found, as today?
5. **Check-in re-scan.** Check-in's **Re-scan airline tag** lets the same bag be scanned again. Keep it as a correction (recommended; the scan is logged each time), or lock a bag after its first good scan?

## 7. How to check it by hand (empty database)
1. Admin imports the airline policy → Backend imports Nusuk, airline, Hajj Mission files → traveler books → Backend **Match & verify** (bags arrive at Tag Assigned).
2. **Check-in**: scan each bag's tag once (Show codes (demo) gives something to scan). Reports → scans show one `RESIDENCE_AIRLINE_TAG` per bag.
3. Transport loads the stop, Warehouse receives with the truck QR, screens, scans the airport truck QR, ticks bags, **types a wrong count**: the load is blocked, the screen shows a checklist and **no scanner**.
4. Fix the count; Transport drives; Airport scans the truck QR and types a wrong count: checklist, no scanner; **Report missing** raises the High exception and receives the rest.
5. Handover: Authority disputes a bag; **Resolve dispute** needs a note; no scanner on the page.
6. Admin → Audit and Ops → Reports → scans: no `WAREHOUSE_LOAD_LABEL`, `AIRPORT_OFFLOAD_LABEL` or `SGS_AIRLINE_TAG` rows are created after the change.

## 8. As built — where it differs from the plan above
Decisions 1–5 in §6 were taken as recommended. The build differs in four small ways, none of which changes the rule:
* **Ticks are not stored one by one.** There is no `checkBagOnTruck` / `untickBag` pair and no `warehouse.load_tick` audit row. The ticks live in the screen; one service call carries them: `warehouseService.loadCheckedBags(tripId, { bagIds })` and `airportService.receiveCheckedBags(tripId, { bagIds, reportMissing })`. Each writes one audit row (`warehouse.load_checked`, `airport.offload_checked`) naming what was left behind.
* **The ticked number must equal the typed count** at both screens, or the call is refused. Counting more than was picked/loaded cannot be ticked away: the screen says to count again.
* **Warehouse: no reason for a bag left behind.** Un-ticked bags simply stay Screened for another truck and the Count Mismatch stays open for Ops; the audit row names them. (Airport is different: leaving a bag behind there means reporting it missing, which needs `reportMissing: true` and a confirm dialog.)
* **`resolveDispute` needs `voucher:create`** (Coordinator only), because `getHandover`'s `handover:write` is also held by the Warehouse Manager.

Stored data: no migration. `trip.offload.scanned_bag_ids` is no longer written (older trips keep it, unread); the new fields are `trip.loading.mismatch.bag_ids`, `trip.offload.mismatch.bag_ids`, `trip.offload.missing_bag_ids` and, on a dispute, `resolution` / `resolved_by`. Old ScanEvents with the three removed step names stay readable.

Guards: `tests/unit/scanScope.test.js` (source guard, fails on a second bag-tag scan), the one-scan-per-bag test in `tests/e2e/departure-line.test.js`, and `tests/e2e/find-the-difference.spec.js` (the three screens in Chrome).
