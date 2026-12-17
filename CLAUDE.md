# Check In Hajj Baggage — project guide

Static, zero-build, vanilla-JS suite of role apps (one folder per app, hash router, mock `api.js` over `localStorage`).
Needs an HTTP server (ES modules): `npm run dev` → http://localhost:5173. Quality gates: `npm run check`
(= `lint` + `typecheck` + `test` + `build` + `seed:departure`; `build` is `scripts/build-check.mjs`, which verifies every
import/asset resolves; `seed:departure` builds the demo in Node and checks `shared/seed/validate.js`'s invariants).
`npm run test:browser` runs the Playwright checks against the Chrome already installed — kept out of `check` so the gates
still pass where no browser exists.

**Testing the workflow by hand: `docs/testing-guide.md`** (empty database → Loaded on Aircraft, failure cases, two-device database checks). **Each role's part of the workflow, step by step (one tester per role, with hand-offs): `docs/workflow-guide-by-role.md`**. **One role at a time: `docs/testing-guide-by-role.md`** (cases per role, marked run / automated / read-from-code). It replaces `docs/import-workflow-testing.md` and the first half of `docs/demo-testing-guide.md`.

* Departure v7 lives in the **shared layer** `shared/` (pure ES modules, unit-tested in `tests/unit/`).
* Arrival apps (`accommodation-receiving-staff`, `delivery-staff`, `driver`, `/arr/*` and `/arrival/*` routes) are **unchanged** and keep their own `rabel_ui_*` stores. Do not touch them for departure work. (The one exception, made at the owner's request: they lost their sample records and demo sign-in shortcuts — see "No sample data".)
* Old per-app code that v7 replaces is **hidden, not deleted** (menus + routes guarded; data kept read-only, labelled "Legacy").

## Brand
The product is **Check In** (formerly Rabel). Logo and lockup live in `shared/brand/` (`logo.svg` = bag tag folded into a check, also the tab icon; the user chose this exact design; every app shows the same lockup as the landing page, logo + "Check In" + "Hajj Baggage Logistics" in fixed brand colours; `brand.css` loaded after each app's CSS); body font is Plus Jakarta Sans (`--font` in each `tokens.css`), display font Outfit. The `rabel_*` localStorage keys and the `RBL-D-` label prefix keep the old name on purpose: saved data depends on them.

## Supabase (shared tables)
Departure data is shared across devices through Supabase: **one table per collection** (`shared/sync/tables.js` is the list; SQL generated into `docs/supabase-schema.sql`, run by hand in the SQL Editor), plus `app_meta` (id counters, simulator state) and `app_gone` (deletions). Every table is `id`, readable columns generated from `data`, `data jsonb`, `seq`, `version`, `updated_at`. The website's publishable key cannot touch a table; it can only call `app_pull(since)` and `app_push(changes)` (all-or-nothing, refused if based on an old version). `shared/sync/supabaseSync.js` sends only changed records after `store.save()`, polls every 4 s and merges field by field (`merge.js`); `browser.js` redraws when nobody is mid-edit and shows a note only when syncing fails. Views keep reading the local copy, so keep writing state through the store. A new collection needs a line in `tables.js` and the SQL re-run (a unit test checks they agree). Config: `getConfig().supabase` (`shared/config.js`; URL and publishable key are public — never the secret key or database password; `.env` is local, git-ignored, and not read by the website). Automated browsers never sync unless a test sets `window.CHECKIN_CONFIG.supabase` to a fake (`tests/helpers/fakeSupabase.js`). **Demo security only: anyone with the site can read and change everything, staff PINs included.** Arrival apps' own stores are not synced. **Two devices creating records before either has seen the other draw the same counter number** (`RES-`, `BAG-`, `ASG-`, `RBL-D-` labels, airline LPNs…): `shared/sync/clashes.js` `renumberClashes` gives the **second** device's *unsent* record a new number and rewrites the references in its other unsent records, and `recountSlots` recomputes `booked_count` from the assignments, so no booking is lost and slot counts stay true (`mergeSimulated` merges `state.simulated`, tag serials by max). A label printed offline can therefore be renumbered on reconnect. **Tabs of one browser** share one saved copy: `store.follow()` (wired by `followOtherTabs` in `sync/browser.js` on the `storage` event, with or without Supabase) makes each tab take the other's save, or its next save would overwrite it. Two bookings in the same instant can still overfill a slot's last place. Test it all with `docs/testing-guide.md` Part E.

**No sample data in the apps** (`getConfig().demoData` is `false`, checked through `shared/sample.js` `sampleRecordsOn()`): departure apps start with only staff logins, areas, drivers and trucks; the apps with their own stores (the arrival apps, Airport, Check-in handover, Warehouse, Traveler arrival) keep sign-in accounts and reference lists only (`appSeed()` in each `js/store.js`; a new list of pilgrims/bags/trips must be added to that app's `EMPTIED`). No login screen offers demo accounts or travelers — do not add them back. The fake Nusuk / airline / Hajj Mission answers return nothing, so Backend shows **Import Nusuk file / Import airline file / Import Hajj Mission file** (CSV; `importNusukFile`, `importAirlineFile`, `importHajjMissionFile`) instead of the Sync buttons; matching still needs all three. The arrival apps have no way to create data, so their screens are empty. Node (tests, seed script) keeps the sample records; browser tests switch them on with `window.CHECKIN_CONFIG.demoData`. "Reset demo data" / `?seed=departure` **empty** the data for everyone. **Flights are made by the imports** (`flightService.createFlightsNamedByImport`: the Nusuk, airline and airline-policy files): a named flight that does not exist is created — airline from the code's first two characters, which must be in the policy; booking slots with it; a **provisional cut-off 24 h ahead** that Ops corrects — and its pilgrims are linked. Test order from empty: Admin imports the airline policy → Backend imports Nusuk, then airline, then Hajj Mission → the traveler books → Backend verifies. Verifying tags only the bags that exist at that moment, so bags booked **after** it (a late booking, an extra bag at the door) stay `Declared`: the row keeps `canVerify` and shows `bagsToTag`, and Backend's "Tag N bag(s) booked since verifying" clears them **A verified traveler with no bags yet** (not booked) tags nothing and raises nothing — a bag exists only after the booking — so the row shows the amber chip **No bags yet — waiting for booking** (`collectionDataService` row field `awaitingBooking`), Verify shows "Verified — no bags yet…", Verify all reports `withoutBags`, and the Tags empty state says bags appear after booking. (`bagService.bagsAwaitingVerify` is the one definition; `collectionDataService.tagLateBookedBags` is that bulk action and verifies nobody new, `collectionDataService.verifyAllMatched` takes only unverified ones; both bulk actions work under the screen's flight and airline filters).

## Departure v7 rules

**No check-in counter.** Check-in Staff go to the traveler's residence, check in + tag bags there, and hand them to Transport at the residence pickup point. Centres, counters, appointments and carts are Legacy (read-only).

**Roles** (`shared/rbac.js` → `ROLE_PRESETS`): Traveler `/` · Backend Team `/backend` (BE-) · Check-in Staff `/staff` (CHK-) · Transport Manager `/transport` (TM-) · Warehouse Manager `/warehouse` (WM-, was Warehouse Staff WH-) · Airport Coordinator `/airport` (APC-) · Window Monitor `/monitor` (MON-, read-only) · Ops Manager `/ops` (OPS-) · System Admin `/admin` (ADM-). URLs map to folders (`pilgrim/`, `backend-team/`, `checkin-staff/`, `transport/`, `warehouse-staff/`, `airport-coordinator/`, `window-monitor/`, `operations-manager/`, `system-admin/`). **Driver is not a login role** (Driver records; old driver users are Disabled "Moved to Driver records"; the `driver/` app stays for arrival only). **Transport Staff is not a login role either** — the Transport Manager dispatches a trip *and* runs it; `TS-001`/`TS-002` are Disabled "Moved to Transport Manager" (`shared/migrations/004-retire-transport-staff.js`, role `transport_staff_legacy`), kept so old trips and scans keep a named actor. No Group Ameer. Airline/Ground Handler module is kept but outside the departure flow. Demo PIN `1234`, OTP/2FA `123456`.

**One active account per login role** (owner's request, for testing): `CHK-001` · `TM-001` · `WM-001` · `BE-001` · `APC-001` · `MON-001` · `OPS-001` · `ADM-001`, plus the Traveler, who is a booking and not an account. Three things keep it that way:
* **`CHK-001` works every collection area.** It carries `all_areas: true` (and no `area_id`); `rbac.js` `scopePredicate` then lets an `area`-scoped user through for the collections `SCOPE_RULES.area` already lists, nothing more. The area scope itself is unchanged — an account with an `area_id` still sees only its own area, which is how a real deployment would run one Check-in account per area, and the tests build such accounts with `areaStaff()` in `tests/unit/helpers.js`. Booking picks `u.all_areas || u.area_id === area.id`; the check-in route is ordered per area from that area's own centre (`listAssignments`); `staffService.ALL_AREAS` (`'*'`) is the value Ops' area picker and `moveArea`/`createStaff` use for "All areas".
* **Migration `006-single-account-per-role`** Disables `CHK-002`, `CHK-003`, `WM-002`, `APC-002` ("Merged into … for testing") and hands the work still waiting on a retired check-in account to `CHK-001`. Never deleted: bags, scans, trips and the audit trail name them. They are no longer in `BASE_USERS`. Staff accounts are not in the database until someone edits one (every browser builds them from the seed), so this migration is what reaches a browser that already has the old ones.
* **`getConfig().singleAccountPerRole`** (default `true`): `staffService.createStaff` / `enableStaff` refuse a second **active** account in a role (`ONE_PER_ROLE`, naming the one that exists), and `validateState` flags it. Switch it off in `window.CHECKIN_CONFIG` for a real deployment. Ops → Staff and Admin → Accounts hide Disabled rows behind **Show disabled (n)**.

**Bag statuses** (forward only, exactly one step, `shared/constants.js` → `BAG_STATUSES`):
Declared → Data Verified → Tag Assigned → Checked-in → Loaded to Collection Truck → Received at Warehouse → Screened → Loaded to Airport Truck → In Transit to Airport → Received at Airport → Handed to Airport Authority → SGS Voucher Accepted → Loaded on Aircraft.
Side statuses (named helpers only): `Held – Cancelled Flight`, `Rebooked` (re-enters at Tag Assigned with a NEW tag), `Returned to Traveler`. Old → new: Tagged→Checked-in, Tag Pre-printed→Tag Assigned, Stored→Held (cancelled flight) or Screened, Handed to Airline→Handed to Airport Authority (`shared/migrations/statusMap.js`).
Who sets what is derived from the presets (`bag:advance:<status>`): Backend (Data Verified, Tag Assigned, Loaded on Aircraft) · Check-in (Checked-in) · Transport Manager (Loaded to Collection Truck, In Transit to Airport — idempotent) · Warehouse Manager (Received at Warehouse, Screened, Loaded to Airport Truck) · Airport Coordinator (Received at Airport, Handed to Airport Authority, SGS Voucher Accepted).

**Tag rule.** **The airline's tag is the only tag** (the Check In `RBL-D-` label was removed at the owner's request). Check In cannot create IATA tags — the airline supplies them. **Match & verify tags the bags on its own** (`tagService.tagVerifiedTraveler`), so the normal path needs no manual step: the airline's 10-digit LPN requested through `integrations().airlineFeed.issueTags` (simulated now, the airline's API later), imported as a batch, assigned to traveler + flight and released, so the bags arrive at Tag Assigned. `importTagBatch` (CSV or rows, same validation) is still the one writer of airline tags; it has **no screen** (Backend → Tags lists what Match & verify tagged, see Phase 3). LPN is a **string** `^\d{10}$` (leading zero kept), issuer code must be in the airline's `btic_codes`, unique, flight must exist. Every scan point reads that number (`bagService.tagOf` names a bag in messages). **No airline tag, no progress**: when the airline gives none (`airlineFeed.canIssueTags` false — no `btic_codes`), the bags **wait at Data Verified**, the flight is flagged `no_airline_tag`, Ops is told once, and they are listed on Backend → Tags under **Waiting for an airline tag** with **Issue tag(s)** (`tagService.waitingForTag`; issuing clears the flag). Damaged tag → void → replacement from a spare in the same batch, else a fresh tag from the airline feed. Old saved records keep their `tag_no`, unread; `clashes.js` still renumbers it.

**Scan points — one scan per hand-off**, always the airline tag (ITF). Residence: once per bag · Pickup point: no per-bag scan, count match vs check-in log · Warehouse receiving: truck QR once (then every bag on the truck is listed — no per-bag scan) · Warehouse loading: once onto the airport truck · Airport offload: once (count match) · SGS handover: airline tag list reconciled to the manifest (scan only disputed bags).

**Time rules** (`shared/time/window.js`). 12 h window ends at cut-off: 8 h residence collection & check-in, 2 h warehouse, 2 h drive. **Nobody books a collection time** (slot booking was removed at the owner's request: booked times went stale when a cut-off moved). Collection is open until cut-off − 4 h, worked out from the flight's cut-off each time it is asked (`collectionOpen`); after that booking and a second visit are refused. 24 h forecast: cut-off in next 24 h, earliest first, tie → more bags still to move, recomputed every 5 min. Amber = a stage is past its slot; Red = bags not at the airport by cut-off − 30 min. Warehouse timer: amber 90 min, red 120 min. Only bags of cancelled flights are stored (separate holding area).

**Service entry points — never bypass:**
* every bag status change → `shared/services/bagService.js` `advanceBag()` (+ `holdForCancelledFlight`, `markRebooked`, `retagRebooked`, `returnToTraveler`);
* every permission check → `shared/rbac.js` `can()` / `scopeFilter()` / `assertCan()`;
* every scan → shared scanner component + `scanService.recordScan()` (Phase 3);
* staff accounts → `shared/services/staffService.js` (RBAC + audit); audit entries → `shared/services/audit.js`;
* state → `shared/store.js` (one key `rabel_v7`, append-only migrations in `shared/migrations/`; old `rabel_ui_*` keys are only read, never deleted).
* integrations (Nusuk, airline feed, SGS, SMS, maps, GPS) sit behind adapters in `shared/integrations/`; secrets only in `.env.example` keys, never in code.

## Phase 2 additions (Traveler + Backend)
* **LPN rule**: `shared/tags/validateLpn.js` is the only validator (`mode: 'import' | 'scan'`). LPN = `^\d{10}$` **string**; issuer = digits 1–3 (must be in the airline `btic_codes`), serial = digits 4–9, digit 10 not validated. `shared/tags/csv.js` keeps every cell a string. Never coerce a tag to a number.
* **Tag lifecycle** (`tagService`): Imported → Assigned (`assignTags`) → Released (`releaseTags`, advances bags Data Verified → Tag Assigned via `advanceBag`; Match & verify runs these three itself) → Attached → Scanned (Phase 3) → Void (`voidAndReplace` takes a spare from the SAME batch, else asks the airline feed). There are no internal labels: a bag without an airline tag waits at Data Verified (see the Tag rule).
* **Traveler flow** (`travelerService`): login by Nusuk ID *or* booking ref + passport → simulated OTP (`123456`); a Traveler acts as an RBAC pseudo-user (`travelerUser`, scope `own`). Can edit ONLY flat no., landmark, phone (logged). Booking uses the traveler's airline policy and asks only for the number of bags; extra bags are marked `extra_approval: 'Pending'`. `pilgrim/` is dual-mode: v7 travelers (shared store, `session.mode === 'v7'`) get `pilgrim/js/v7/*`; arrival-demo travelers keep the untouched legacy flow. **Track my bags shows 3 stages, not the 13 statuses** (`TRAVELER_STAGES` in `shared/constants.js`: Preparing = Declared→Tag Assigned · On the way = Checked-in→In Transit to Airport · At the airport = Received at Airport→Loaded on Aircraft; `trackingFor().stages`). Display only: bags still move through all 13, and the exact status stays on each bag's chip.
* **Backend** (`backend-team/`, `backendService`): Sync Nusuk, **Sync Hajj Mission**, import airline file, matched / mismatch / missing (`matchStatus`), match & verify (bags → Data Verified), fix (reason + choice per field) / reject (note → Ops), unmapped addresses, boarding-pass verify/fix, manifest vs "SGS Voucher Accepted" (`confirmLoaded`; manual needs a reason; gaps → `notifyOpsManifestGap`). Pre-v7 imported (`legacy: true`) travelers/bags are excluded from Backend queues.
* **Hajj Mission is a required third source.** A traveler is `matched` only when Nusuk, the airline file AND the Hajj Mission roster all hold a record and agree (name + passport across all three; flight between Nusuk and airline — the mission carries none). Off any list = `missing` (`missing_from` names every absent source); `fixMismatch` may pick `nusuk` / `airline` / `mission` (flight: nusuk / airline only). `syncHajjMission` (`hajj_mission:sync`, Backend) attaches mission records by passport (else by unique name); a record naming nobody never creates a traveler. `t.mission = { name, passport, group_no }`. Each Data collection row's ⋯ menu has **Traveler details** (`collectionDataService.travelerDetail`, see "Data collection" below), with all three sources side by side. (`backendService.travelerDetail` and `openDetails()` in `collection.js` are an earlier panel that no screen opens now.) Demo: Mariam Khan (2000000008) is off the list; the mission agrees with Nusuk on Dewi and Hassan. `SEED_VERSION` 6 attaches it on existing browsers.
* **Integrations** are adapters in `shared/integrations/` (`nusuk`, `airlineFeed`, `hajjMission`, `sms`) over `simulatedData.js`; get them with `integrations()`.
* **Seed** `shared/seed/departure.js` (idempotent; `SEED_VERSION` bump re-runs it on existing browsers): 3 airlines, 5 flights, 14 travelers, 4 pre-booked collections, the cancelled flight's 8 bags, sample tag CSVs (`SAMPLE_TAG_FILES`). Browser stores seed **only when `getConfig().demoData` is true** (it is false by default — see "No sample data"); Node tests and `seed:departure` always seed. demo airline policy: SV 2+2/23 kg/065, GA 2+1/20 kg/126, PK 2+0/23 kg/214.

## Phase 3 additions (Check-in at the residence + scanner)
* **Check-in flow** (`shared/services/checkinService.js`, UI `checkin-staff/js/views/{dashboard,assignment}.js`): `listAssignments` (my area, grouped by flight, P1 first, nearest-neighbour stop order). **The Assignments home is flight-first** (the owner asked for this; `tests/e2e/apps.spec.js` pins it): `listFlights` (my area's flights, most urgent first — P1 = earliest cut-off, finished flights sink — with customers / to collect / done / absent / bags) → tap a flight `#/f/:id` → `flightCustomers` (that flight's customers, still-to-collect first in route order, with address, bags, boarding pass, tags ready, Maps + phone) → tap a customer `#/a/:id` (the collection below, whose back link returns to the flight) → `startRoute` (En Route + ETA, traveler notified) → `markArrived` (GPS) → `confirmIdentity` (passport last 4 + photo; not verified by Backend → "call supervisor" and STOP, Ops notified) → `checkBagCount` (fewer → withdrawn + Count Mismatch; extra within `extra_bags_max` → extra bag + tag request to Backend; beyond → stays with traveler + Over Airline Limit) → `recordWeights` (per-row "Meets airline criteria ✓/✗ (max X kg)", repack only on ✗ rows) → `scanTag` (airline tag ITF once once per bag; binds to the bag, swapping with the traveler's other bag if needed) → `countMatch` (declared = weighed = tags scanned, no repack) → `completeCheckin` (bags Tag Assigned → Checked-in via `advanceBag`, receipt + SMS, assignment Collected) → `handToTransport` (area `pending_pickups` +n). `markAbsent` → Traveler Absent exception; while collection is open the traveler (`requestRevisit`, "Visit me again") or staff (`revisitAssignment`, "Visit again") puts it back on the list, else Ops is notified.
* **Demo affordance**: on *Attach & scan tags* each bag row carries **Show codes (demo)**, which reveals that bag's own
  pending airline tag (`.demo-code`) — the code is printed on the physical tag in real use, so a demo with no
  paper has nothing to scan otherwise. Reveal state is per bag, in-memory only, and clears when the screen is re-entered.
* **Scanner**: ONE component `shared/ui/scanner.js` (+ `scanner.css`) — handheld wedge (focus kept/returned — but **never taken from a box someone is typing in**, only back after they leave it; test such screens with real clicks and keys, `fill()` hides it), camera via html5-qrcode (ITF/CODE_128/QR, 300×120 box, BarcodeDetector when available, 2 identical consecutive ITF reads via `shared/scan/readFilter.js`, pause after accept, beep + vibrate), manual entry (exception path, method MANUAL). Output `{value, method, symbology, device_id}`. Mode-aware hint via `setHint`. Every scan is persisted by `scanService.recordScan` (method always set).
* **Scan failures** return `{ ok:false, result, message }` with the exact reason (Invalid format / Duplicate / Not released / Wrong flight …), a ScanEvent, and the matching exception (deduped while open). `validateLpn` scan mode looks the tag up first so another flight's tag reports "wrong flight".
* **Backend side**: **Backend → Tags** is a list of every tagged bag (`tagService.taggedBags`: airline tag, status) with a flight filter; each row and the toolbar have **Print** (a sheet of cut-out labels: the airline tag number + its ITF barcode, traveler · flight · bag — built in `tags.js`, shown only to the printer). Above it, when there are any, **Waiting for an airline tag**. Below it: extra-bag tag requests (`issueExtraBagTags`), "Damaged tag — void & replace" (closes a `requestDamagedTag` request) and a "Problem scans" list (`tagService.problemScans`) shown only when there are any. There is **no tag-list import and no label-sheet generator** on this page (`importTagBatch` / `assignTags` / `releaseTags` stay in the service with no screen), and no separate Tag verification page (`#/verification` redirects to `#/tags`). **The owner asked for this page by name** — a merge once replaced it with an import ladder; do not swap it back. `tests/e2e/apps.spec.js` pins it.
* Check-in login now authenticates against the shared users (`authenticate`); counters, centres, appointments are gone from the UI.

## Phase 4 additions (Transport: dispatch + Collection trips)
* **New app** `transport/` — the Transport Manager's console (home `/`): Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports. Login accepts `TM-xxx` only. Both trip lists open the same detail screen `#/trips/:id` (`views/manager/trip.js`, card markup shared through `views/manager/tripCard.js`); the retired Staff home `#/trips` redirects to `#/collection-trips` and the old `#/staff` screen to `#/`.
* **`shared/services/transportService.js`** — the only place driver/truck/trip state changes:
  * Fleet: `listDrivers`/`createDriver`/`setDriverStatus`, `listTrucks`/`createTruck`/`setTruckStatus` (a `Busy` resource must be rerouted off its trip before it can be set `Off duty`).
  * `windowBoard` — read-only per-area rows (pending pickups, flight priority via `forecast()`, worst `computeAlerts()` level amber/red) for both the Manager's Window board and the Dispatch screen.
  * **A truck is sent to BUILDINGS, not a district** (see "Address stops" below): `pickupStops` / `dispatchableStops` are the read model, `dispatchCollectionTrip(state, {residenceIds, driverId, truckId}, ctx)` creates the `Trip` with a stop per residence, marks the driver/truck `Busy`, notifies the Transport Manager. One active trip per **stop** — two trucks may work one district at once.
  * Collection trip lifecycle (Transport Manager, `scope: 'all'` — every area's trips): `loadStop(tripId, residenceId, {presented})` per building (count match against check-in's `handed_bag_ids` log — **not** just any "Checked-in" bag — a mismatch raises a `Count Mismatch` and blocks **that stop only**; nothing handed over yet returns `NOT_READY` and raises nothing) · `skipStop` (reason required → `Pickup Skipped` to Ops) → `departTrip` (needs one loaded stop; stops still pending become `Skipped` + `Pickup Skipped`; → En Route, notifies the Warehouse Manager) → `arriveAtWarehouse` (→ Arrived, frees the driver/truck back to `Available`).
  * `rerouteTrip` — swaps the driver and/or truck on an active trip (reason required; a replaced **truck** goes `Off duty`, a replaced **driver** goes back to `Available`); logged to `rerouteLogs`.
  * `reportSummary` — trips dispatched/completed, bags moved, average pickup-to-warehouse time, reroutes.
* **Data model**: `Driver` (`DRV-xxx`), `Truck` (`TRK-xxx`), `Trip` (`shared/models.js` `makeDriver`/`makeTruck`/`makeTrip`; `TRIP_STATUSES` in `shared/constants.js`). Demo fleet seeded in `shared/seed/baseAccounts.js` (`BASE_DRIVERS`/`BASE_TRUCKS`), 3 of each, alongside `TM-001` (and the two retired `TS-` rows).
* **Airport trips** (`views/manager/airportTrips.js`, since Phase 6) lists the warehouse → airport runs: the Transport Manager opens one, records the seal ("Seal & depart") and marks it arrived. It was a placeholder in Phase 4.

## Phase 5 additions (Warehouse Manager)
* **App rebuilt** `warehouse-staff/` on the shared store (slim v7 shell like `transport/`/`backend-team/`: `js/session.js` + `js/data.js` bridge, login via `authenticate`, notifications read from `state.notifications`). Menu: **Monitor** `/` · Upcoming · Receiving · Screening · **Loading** · Holding · Exceptions. Pre-v7 screens (`/incoming /gate /unloading /outbound /storage /inventory /reports /handover`) are guarded to `#/` and their views kept on disk as `legacy-*.js`, unimported. Demo account `WM-001` (Faisal) at `WH-MAKKAH`.
* **`shared/services/warehouseService.js`** — the only place warehouse state changes:
  * `upcomingTrucks` / `receivingQueue` — collection trips inbound to my warehouse, most urgent flight first.
  * Receiving (**one scan per hand-off**): `startReceiving` (truck QR once — the truck id *or* its plate, anything else refused) → `truckLoad` (after the truck scan **every bag on the truck is listed**: airline tag, traveler, flight, weight — there is **no per-bag scan** at the warehouse gate; the load was already count-matched when Transport loaded it; before the truck scan it throws) → `completeReceiving` (receives the whole load: every bag `Loaded to Collection Truck → Received at Warehouse`, stamping `received_at_warehouse_at`; a bag that is no longer on the truck — held, moved on — or an empty truck raises a High `Count Mismatch` naming it and **blocks** the receipt).
  * `monitorRows` / `warehouseSummary` — per-flight stage counts, the 2 h warehouse timer (amber 90 min, red 120 min; falls back to the bag's status history when `received_at_warehouse_at` is missing, as on seeded rows) and `computeAlerts()`.
  * `screeningQueue` / `screenBags` — screening is **not** a scan point (bags are scanned in and scanned out again), so it is a bulk selection; cancelled-flight bags are excluded and skipped with a reason.
  * Loading: **there is no truck request** (removed at the owner's request). `completeReceiving` tells the Transport Manager a load is in; the Manager may send the airport truck to the screening area **before screening**. `loadingQueue` → `scanBagToAirportTruck` (airline tag once, `Screened → Loaded to Airport Truck`) → `closeAirportLoad` (trip `Loaded`, tells Transport **and** the Airport Coordinator what is coming).
  * Holding (**cancelled flights only**): `holdingQueue` (`toHold` / `held` / `awaitingRetag` / `readyToRelease`), `holdBags` (rack required), `returnBag` (ID check + signature), `releaseRebooked`.
  * `warehouseExceptions` — read-only; the Warehouse Manager raises exceptions by working, only Ops resolves them.
* **`bagService.releaseRebookedToLoading`** (the helper Phase 1 deferred): a re-tagged rebooked bag re-enters the line at **the stage it was held from** — `Received at Warehouse` → screen it again, `Screened` or beyond → straight back to loading (capped at `Screened`; it must go on a truck again). A bag held before it reached the warehouse must take the normal steps. `advanceBag` stays strictly one step.
* **`transportService.dispatchAirportTrip`** — the Transport Manager assigns a driver + truck for the warehouse → airport run as soon as bags are `Received at Warehouse` or `Screened` (screening is not gated on the truck; only screened bags can be scanned onto it, and closing the load with bags left behind asks first) (one open airport truck per warehouse); it appears under "Airport runs" on the Dispatch screen. Driving it (`In Transit to Airport`) and the Airport Coordinator's screens are Phase 6.
* **Scan steps** recorded: `WAREHOUSE_TRUCK_QR`, `WAREHOUSE_LOAD_LABEL`.

## Phase 6 additions (Airport run + Airport Coordinator)
* **`shared/services/airportService.js`** — the only place airport state changes: `incomingTrips` / `sealQueue` → `checkSeal` (a broken or wrong seal raises a High `Seal Broken` exception, flags the trip and tells Ops; the offload is **not** blocked, and the flight cannot close while that exception is open) → `scanBagAtAirport` (internal label once) / `completeOffload` (count match → `Received at Airport`) → `startHandover` / `disputeBag` / `scanDisputedTag` / `completeHandover` (→ `Handed to Airport Authority`, SGS issues a voucher) → `acceptVoucher` (→ `SGS Voucher Accepted`; a short count is `Mismatch`, raises a High `SGS Voucher Mismatch` and moves **no** bag — all stay `Handed to Airport Authority` until every tag is on the voucher). `holdCancelledBags` racks a cancelled flight's bags at the airport.
* **The SGS manifest is the airline-tag list**, reconciled as a list; only disputed bags are scanned again. `shared/integrations/sgs.js` is the adapter (`state.simulated.voucherDrops[flightId]` demos a mismatch).
* **`transportService.departForAirport` / `arriveAtAirport`** — the airport run is driven by the Transport Manager from the Airport trips screen; `In Transit to Airport` is idempotent. The seal belongs to this trip (`seal_no`).
* `airport-coordinator/` runs on the shared store (`js/v7/*`); pre-v7 departure views are kept as `legacy-dep-*.js`, unimported. `/arr/*` is untouched.

## Phase 7 additions (Ops · Window Monitor · System Admin · seed · e2e)
* **`shared/services/flightService.js`** — the only place a Flight row changes: `listFlights` / `flightDetail` / `forecastBoard` (24 h, 5-min refresh), `createFlight` / `updateFlight` (moving a cut-off re-derives the window; if it has already closed on collections still to do, Check-in and Ops are told), `cancelFlight`, `rebookBags`, `closureChecklist` / `closeFlight` / `closedFlights`.
  * **Cancelling moves no bag.** It sets the status + reason, cancels every collection that has not happened yet (assignment status `Cancelled`) and notifies all seven operational roles plus every affected traveler (in-app + SMS). Bags already in the line appear in the Warehouse Manager's (or Coordinator's) holding queue to be racked — the rack is recorded there, not here.
  * **Rebooking** takes held bags to a new flight via `bagService.markRebooked` (each needs a NEW tag from Backend); a traveler follows when every bag of theirs moved, and `flight.rebooked_to_flight_id` is recorded once no held bag is left.
  * **Closure** needs every bag accounted for (`ACCOUNTED_STATUSES`) and no **High/Critical** exception open; lower severities are warnings.
  * **Pre-v7 (`legacy: true`) bags are excluded from every count** — they cannot move through the v7 line, so they would inflate each flight and block closure forever.
* **`shared/services/areaService.js`** — collection areas (`createArea` keeps the id on a rename: bags, users and scans point at it). The old slot functions are gone; the `collectionSlots` collection and its Supabase table stay (nothing writes to it, old rows are ignored).
* **`shared/services/exceptionService.js`** — `raiseException` plus the Ops lifecycle: `exceptionQueue` / `exceptionSummary`, `assignException`, `addExceptionNote`, `escalateException` (severity +1, ceiling Critical), `resolveException`, `closeException`, `reopenException`. Statuses in `EXCEPTION_STATUSES`; `OPEN_EXCEPTION_STATUSES` is what dedupe and the queue use. **Only Ops may work an exception off** — every other role can read and raise.
* **`shared/services/reportService.js`** — `opsReport` (flights and window compliance, check-in, transport, warehouse, airport, exceptions, scans, over a time range), `bagLedger` / `exceptionLedger` / `scanLedger` and `toCsv` (the one CSV writer).
* **`shared/services/monitorService.js`** — `wallBoard` composes `forecastBoard` + `listAreas` + `exceptionSummary` so the wall can never disagree with a console; `alertOps` is the only write the read-only role may make.
* **`shared/services/adminService.js`** — `integrationStatus` / `testIntegration` (asks the adapter for something real and records the answer), `listAirlines` / `createAirline` / `updateAirlinePolicy` (a BTIC code added here is what `validateLpn` accepts from then on), `importAirlinePolicyFile` (Admin → Airline policy → **Import policy file**: CSV `code,name,btic_codes` plus optional policy columns; updates listed codes, all-or-nothing), `auditTrail` / `auditFacets`, `setIntegrationOutage` (the demo switch that takes Nusuk down) and `resetDemoData(store, ctx)`.
* **Apps:** `operations-manager/` rebuilt (Flights `/` · Forecast · Exceptions · Areas · Staff · Reports · Closure); new `window-monitor/` (one read-only board, full-screen button, 30 s refresh); `system-admin/` rebuilt (Accounts · Roles · Integrations · Airline policy · Audit; sign-in keeps the 2FA step). Pre-v7 screens in both are guarded to `#/` and kept as `legacy-*.js`, unimported. The **Roles** screen is generated from `ROLE_PRESETS`, so it cannot drift.
* **Demo data:** "Reset demo data" on Admin → Integrations and Ops → Reports (both hold `demo:reset`), or `?seed=departure` on any departure app (applied as `shared/store.js` loads, then stripped from the URL). With sample data off (the default) both **empty** the data, for every device when sync is on. `npm run seed:departure` builds and validates the seed in Node; there is deliberately no `departure.seed.json` (cut-offs are relative to "now", so a frozen snapshot would ship stale ones).
* **Tests:** `tests/e2e/departure-line.test.js` drives one bag through all 13 statuses across every role and asserts the status order, that each step was set by a role `rbac.js` allows, and that every scan carries its method. `tests/e2e/apps.spec.js` (Playwright, `npm run test:browser`) boots all 13 apps with zero console errors, checks the route guards, `?seed=departure`, the cross-app cancel fan-out and that pre-v7 routes still redirect.

## Data collection: flight-wise / airline-wise / Nusuk-wise / area-wise (`shared/services/collectionDataService.js`)
See `docs/data-collection-workflow.md`.
* **One read model** behind Backend → Data collection, Ops → Areas and Admin → Airline policy, so no two
  screens can disagree: `collectionRows` (one row per traveler: source · match · **stage** · flight · **airline** ·
  collection area) → `byFlight` (earliest cut-off first) · `byAirline` (by code, "No airline" last, each carrying
  its policy + flight-wise breakdown) · `byNusuk` (flight-data-only first) · `byArea` (unmapped last, each area
  carrying its own flight-wise breakdown) · `collectionSummary`. Filters are `{ flightId, areaId, airlineCode }`;
  everything is scoped through `scopeFilter(user, 'travelers', …)`, and `legacy: true` travelers never appear.
* **The airline company** is the flight's `airline_code`, falling back to the traveler's own — an airline-only
  traveler whose flight Check In lacks still belongs to one. A code with **no policy row** gets its own group
  (`XX — no airline policy`): `validateLpn` refuses every tag of that airline's until Admin adds it, so the gap is
  the point of the group, not a reason to hide the travelers.
* **`airlineBreakdown(state)`** is `byAirline` with **no traveler identity in it** (groups minus their rows),
  unscoped and gated by nothing — `adminService.listAirlines` calls it under its own `airline_policy:manage` check
  so the Admin table shares the classifier **without a System Admin gaining `traveler:read`**. Never "fix" that by
  widening the preset. `adminService.unknownAirlines` is the same thing filtered to the codes with no policy row.
* **`travelerDetail(state, user, travelerId)`** — one traveler, all three sides: `fields` (name · passport · flight,
  each carrying `nusuk` · `airline` · `mission` and an `agree`/`disputed`/`resolved` verdict, then `booking_ref` +
  `boarding_pass_no` as `airlineOnly`). A source that does not hold a field is `null` and never counts as
  disagreeing — the Hajj Mission roster carries no flight, so `agree` compares only the sources that hold one. Plus the airline's
  `policy` + `allowance` (`overLimit` = bags beyond allowed + extra), `bags` (airline tag, weight,
  status) and `boarding`. It decides nothing — `disputed` is whatever `matchStatus` still counts as unresolved.
  Scoped like `collectionRows`; out of scope is `NOT_FOUND`, not a leak. Backend row ⋯ → "Traveler details".
* **`STAGES`** is the one state a traveler's data is in and the action it asks for: `to_verify` · `mismatch` ·
  `awaiting_airline` · `awaiting_nusuk` · `flight_data_only` · `recheck` · `verified` · `rejected` · `no_data`.
  Matching itself stays in `backendService.matchStatus` — this service only classifies and groups.
* **Nusuk down → collect from the airline's flight data alone.** `nusukStatus(state)` asks the adapter's
  `probe()` (never throws). `verifyFromFlightData(state, travelerId, reason, ctx)` is the guarded fallback: only
  while Nusuk is **not** answering, only for a traveler Nusuk has never returned (`t.nusuk` empty), reason
  mandatory, flight must exist. It stamps `verified_source: 'airline_only'` + `verified_from_flight_data`,
  advances the bags `Declared → Data Verified` through `advanceBag` (they then wait on Backend → Tags for an airline tag), audits
  `traveler.verify_flight_data_only` and notifies Ops. `verifyAllFromFlightData` does a whole flight on one
  reason. When Nusuk returns and disagrees the traveler comes back as stage `recheck`, not quietly verified.
* **The outage is a demo switch**, `state.simulated.outages.nusuk` (same shape as the SGS `voucherDrops`):
  `adminService.setIntegrationOutage` writes it from Admin → Integrations ("Simulate outage", only for adapters
  with a `probe()`), `shared/integrations/nusuk.js` honours it — `probe` reports it and `fetchAll`/`fetchTraveler`
  throw `NUSUK_UNAVAILABLE`, which is what `backendService.syncNusuk` surfaces. "Reset demo data" clears it.

## Address stops: a truck is sent to a building (`docs/truck-workflow-plan.md` Phase A)

**Backend verifying a traveler is what makes their BUILDING dispatchable.** `matchAndVerify` already
takes bags `Declared → Data Verified → Tag Assigned` (it auto-tags); it now also notifies the
Transport Manager, so the truck can be on its way before the Check-in Staff have finished at the
door. The truck and check-in meet at the address.

* **A stop is one `Residence`**, and it is a **read model, not an entity** — `transportService.pickupStops`
  groups `collectionAssignments` by `residence_id` (the shape `collectionDataService.collectionRows`
  uses), so the Dispatch screen and the trip screen can never disagree. `dispatchableStops` is the
  same list minus the ones already on a truck, collected, or blocked.
* **`readiness`** (`STOP_READINESS`) is the one new word, derived, never stored:
  `Verified` (dispatchable, check-in has not arrived) · `Checking in` (assignment `En Route`/`Arrived`/`Collected`)
  · `Ready` (`Handed to Transport` — load it) · `Collected` (on a truck) · `Blocked`
  (`Traveler Absent`/`Rescheduled`/`Cancelled` — **never** dispatch).
* **`Trip.residence_ids` + `Trip.stops`** carry the run; `area_from` stays, because it routes the trip
  to a warehouse and `rbac`'s `area` scope matches on it. **Every stop on one truck must be in the
  same collection area** — that one constraint is why nothing else had to change.
* **`area.pending_pickups` is gone.** It was a stored counter mutated in three places; the number is
  derived now from the `handed_bag_ids` log (`windowBoard`, `areaService.listAreas`). Migration
  `005-address-stops` rebuilds `residence_ids`/`stops` on existing trips and deletes the field.
* **New exception type `Pickup Skipped`** (a truck leaving a building behind). A new status word owes
  a stage and a tone — `tests/unit/status.test.js` counts the vocabulary so it cannot ship unnoticed.
* Phase B (warehouse zones, the second truck assigned before screening) is **not built yet**.

## Shell chrome: theme + account menu (`shared/ui/`)
* **One top bar across all 10 departure roles.** `shared/ui/appbar.js` owns the identity cluster: `themeToggleHtml()` (quick light⇄dark button) · `userChipHtml({name, roleLabel})` (initials avatar + name + role) · `mountAppbar({name, roleLabel, employeeId, meta, onLogout, extraItemsHtml, onItem})`, which builds the menu (who you are, the three-way theme control, Sign out in danger red). Bare screens (login) use `bareThemeToggleHtml()` + `mountThemeToggle()`. Shells that keep their own dropdown (demo-mode tooling: `checkin-staff`, `airport-coordinator`, `pilgrim`) drop `themeRowHtml()` + `wireThemeRow(dd)` into it instead.
* **Sign out lives in the account menu**, not as a top-bar button. Markup contract: `.topbar` holds exactly `.topbar-identity` (context — DEMO badge, warehouse/area/airport, shift timer) and `.topbar-actions` (bell, theme, chip). `appbar.css` pins the bar `flex-wrap:nowrap`, gives the identity `flex:1 1 auto;min-width:0` so it wraps inside its own box, and holds the action cluster to the inline end with `margin-inline-start:auto` — the right edge stays fixed at every width (the chip collapses to the avatar below 1100px). Don't put a control directly under `.topbar`.
* **Theme** (`shared/ui/theme.js`): `light` | `dark` | `system` (default), stamped on `<html data-theme>`, stored in its own `rabel_theme` localStorage key — a per-device display preference, deliberately **not** in `rabel_v7`, so "Reset demo data" can't change it and the login screen has a theme before there is a session. Each `index.html` applies it in an inline pre-paint script; `theme.js` owns every change after that and keeps following the OS while the mode is `system`.
* **Dark palette** (`shared/ui/theme.css`, linked last): redefines the neutrals and the semantic hues, derives `--accent-soft`/`--on-accent` from whatever accent the app set, and corrects the component library's hard-coded light-mode colours. Only the accent is per-role — each app's `tokens.css` carries a one-line `:root[data-theme="dark"]{--accent;--accent-hover}` at the 400 level. Two rules when touching colour: semantic hues are **bright because their dominant use is text on a dark tint**, so any new `background:var(--danger|--success)` *under white text* must be pinned back to a 600-level hue in `theme.css` (see the five existing pins); and the paper surfaces (`.tag-preview`, `.receipt-preview`, `.manifest-preview`, `.label`, `.qr-box`) stay white in dark mode with their ink pinned dark, because they stand for printed artefacts.

## Status of the v7 rollout
See `docs/v7-departure-plan.md`. **All seven phases are done**: 1 foundation · 2 Traveler + Backend · 3 Check-in + scanner · 4 Transport · 5 Warehouse Manager · 6 Airport run + Coordinator · 7 Ops, Window Monitor, System Admin, seed tooling and e2e.
Since then: **data collection is flight-wise / Nusuk-wise / area-wise with a flight-data-only fallback**
(see the section above and `docs/data-collection-workflow.md`), and **Transport Staff was retired** — the Transport
Manager dispatches a trip and runs it (plan §18). 433 unit/e2e tests (+11 `todo`) and 84 browser checks.
Known gaps, all recorded in the plan's §17: no pull-for-inspection exception type for screening, no airline approval workflow behind an extra bag, and the airline/ground-handler module stays outside the departure flow.

**Four behaviours fixed after the role-guide pass (see `docs/testing-guide-by-role.md` §11).**
* **A refusal that recorded something is saved.** `ServiceError(code, message, { persist: true })` marks a refusal that changed state on purpose — the identity step's "Supervisor needed" alert to Ops and its attempt counter / High Data Mismatch, and `voidAndReplace`'s `NO_SPARE`. Every app's `run()` calls `save()` in its `catch` when `err.persist` is set; without it the alert sat in memory until the tab's next successful action. Use the flag for any new "record it, then refuse" path.
* **A rebooked bag is re-tagged from Backend → Tags.** `tagService.rebookedAwaitingTag` is the queue (grouped by traveler, "Rebooked bags — new tag needed"); `issueRebookTags` gives each bag a NEW airline tag for the flight it now belongs to (airline feed; none → it stays Rebooked and the flight is flagged), voids the old tags, calls `bagService.retagRebooked` and tells the Warehouse Manager, who then releases it.
* **Nusuk later naming an airline-only traveler attaches to that record by passport** (`upsertFromNusuk`), sets `nusuk_id`, and the traveler shows as stage `recheck`; it no longer creates a second traveler.
* **Ops → Rebook lists same-airline flights first**; other airlines sit in a separate group and show a warning that the bags are re-tagged with that airline's tags and policy.

## UI simplification (`docs/ui-simplification-plan.md`)
A 7-phase plan to make the suite beginner-friendly: **13 bag statuses → 6 places**, ~68 status words → **5 named
tones**, and every role's home becomes one "Do this next" card instead of a row of KPI tiles. **Presentation layer
only** — no service, RBAC rule or bag status changes, and `npm run check` must stay green at every phase.

**Phases 0–1 are done** (plan §10, §11), and the **action ladder** slice of Phases 4–5 shipped across all
nine departure apps (plan §12). **Phase 2 (one status language) is next and is unblocked.**

* **`shared/ui/actions.css` + `shared/ui/overflow.js`** — THE action ladder, linked by all nine departure
  apps after their own stylesheet and before `theme.css`. Three rules it exists to make cheap:
  **one `btn-primary` per screen** (`.action-bar` holds it; alternates go quiet in `.action-alt`),
  **rare and destructive actions live behind a ⋯** (`overflowHtml()` / `mountOverflows()`), and
  **a bulk state change is not a filter** (`.bulk-bar`, count in the label, confirm step).
  An overflow item **keeps whatever `data-*` attribute the view already wires**, so moving a button into a
  menu is a markup move, not a rewiring job. The menu is `position: fixed` and placed by JS — an absolutely
  positioned one is clipped by `.table-wrap`'s `overflow`, and it **repositions** on scroll rather than
  closing, because clicking an item can itself scroll the page. Call `mountOverflows(el)` after every render.
* **`shared/ui/router.js`** — THE hash router for all 13 apps. **`shared/ui/format.js`** — THE 30 UI
  helpers for all 9 departure apps. Each app keeps a one-line `js/router.js` / `js/ui.js` that
  re-exports them, so the ~350 view files importing `./router.js` and `../ui.js` are unchanged.
  **Never add behaviour to a shim** — change the shared module, or the apps diverge again.
  Where apps genuinely disagreed the difference is a parameter, not a fork: countdown wording is
  `fmtDuration` ("1 h 20 min") vs `fmtClock` ("04:31" / "Passed"), each shim aliasing one to
  `fmtCountdown`; countdown urgency is `makeCountdownClass({criticalMin})` — Warehouse 30 min,
  Airport Coordinator 45.
  **Every time this suite shows is Riyadh time** (`RIYADH_TZ`), so the two `datetime-local` fields that
  let someone *edit* one — the flight cut-off, an exception's due time — go through
  `toDateTimeInput` / `fromDateTimeInput`, never `toISOString().slice(0,16)`: that filled the box with
  UTC and the browser read it back in the device's own zone, moving the value twice (a cut-off saved
  untouched came back 3 h early at UTC+3). A minute-precision field still drops the seconds — that is
  the field, not the zone.
* **`shared/ui/base.css` + `components.css`** — shared by `backend-team`, `checkin-staff`,
  `transport` and `window-monitor` only, whose copies were byte-identical. The other five apps keep
  their own: 39 selectors genuinely differ and merging means reordering rules, which CSS resolves by
  source order (142 + 934 equal-specificity collisions found). **Do not merge them without
  component-level visual coverage** — plan §11.3.
* **There is no `shared/ui/shell.js`, deliberately.** All nine `mountShell` functions differ (9 apps,
  9 versions; `navHtml` 7 apps, 6 versions). The shells are not copies of one thing. Building a
  shared one is a design job and is resequenced to after Phase 3 — plan §11.4.
* **`<app>/js/_legacy/`** — the 35 unimported pre-v7 views live here, out of `js/views/` so that
  folder lists only live screens. Still hidden-not-deleted; each folder has a README.

* **`shared/vendor/`** — third-party bundles vendored verbatim so the static demo runs with no network:
  `lucide.min.js` 0.344.0 · `html5-qrcode.min.js` 2.3.8 · `qrcode.min.js` 1.0.0 · `JsBarcode.all.min.js` 3.11.6 ·
  `leaflet.min.js`/`.css` 1.9.4. **Never load these from a CDN again**; the folder is excluded from `eslint.config.js`
  and `tsconfig.json`. The Inter webfont is still a Google Fonts link (it degrades to the `--font` fallback stack).
  Lucide is pinned at **0.344.0**: check a new icon name exists in `shared/vendor/lucide.min.js` before using it —
  `id-card`, `clock-alert` and `triangle-alert` do not (the last two still appear 10× in `driver/`, left alone).
* **`shared/ui/shift.js`** — the only place the top-bar shift clock is computed. A shift is a working day, not a
  session: anything older than `MAX_SHIFT_MS` (12 h) is over and restarts on boot, so a restored localStorage
  session can never render `336h 4m` again. Used by `checkin-staff` and `warehouse-staff`.
* **`npm run shots`** → `docs/baseline/` — every departure role's home, light + dark (20 PNGs).
  `npm run shots -- phase3` writes `docs/baseline-phase3/`. It is a **before/after record, not a regression gate**.
* **`tests/unit/{stages,status}.test.js`** hold the Phase 2 mapping tables as the spec, with live guards plus
  `it.todo` contract markers. The exhaustiveness rule they encode: **a new status cannot ship without a stage and
  a tone.**
* Watch the cascade when editing table CSS: `.table-wrap > table thead th` (0,1,3) outranks `th.num` (0,1,1), so
  numeric headings must restate `text-align:end` — see the three stylesheets that got this wrong.
