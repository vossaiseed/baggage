# Testing guide — by role

For testers who are each given **one role** (or one console) to sign off. The flow guide
[`testing-guide.md`](testing-guide.md) walks one bag through every role in order; this guide goes the other
way: **one role at a time** — what it may do, what it must be refused, what it should be told, and what it must
not see.

**How each case is marked**

| Mark | Meaning |
| --- | --- |
| ✅ run | Run in a real browser against this code; the message quoted is what appeared. |
| 🤖 auto | Pinned by an automated test (`npm run check` / `npm run test:browser`) — named in the row. |
| 📖 code | Read from the code, **not** run end to end. If it behaves differently, that is a finding. |

If you see something else, stop and write down the role, the case number and the exact message.

---

## 0 · Before you start

* Serve and reset exactly as in `testing-guide.md` Part A (private profile is the safest way to test one role).
  Staff PIN is **1234**; Admin's second step and the traveler OTP are **123456**.
* Most role cases need a little data. Fastest way: do **Part B steps 1–9 of the flow guide** (airline policy,
  three imports, cut-offs, two bookings, verify, tag, truck dispatched) and then test any role from there.
  The "Needs" column says how far along the flow a case has to be.
* A role's console only works with its own ID prefix. The sign-in boundary check below is the same for every
  console.

### 0.1 · Accounts

| Role | Console | IDs | Scope (what it can see) |
| --- | --- | --- | --- |
| Traveler | `/pilgrim/` | Nusuk ID + passport → OTP | its own booking and bags only |
| Backend Team | `/backend-team/` | `BE-001` | everything |
| Check-in Staff | `/checkin-staff/` | `CHK-001` Aziziyah · `CHK-002` Al-Awali · `CHK-003` Shisha | **its own collection area** |
| Transport Manager | `/transport/` | `TM-001` | everything (every area's trips) |
| Warehouse Manager | `/warehouse-staff/` | `WM-001`, `WM-002` (both Makkah warehouse) | **its own warehouse** |
| Airport Coordinator | `/airport-coordinator/` | `APC-001` JED · `APC-002` MED | **its own airport** |
| Window Monitor | `/window-monitor/` | `MON-001` | everything, **read-only** |
| Ops Manager | `/operations-manager/` | `OPS-001` | everything |
| System Admin | `/system-admin/` | `ADM-001` (+ 2FA) | accounts, airline policy, integrations, audit — **no traveler data** |

`TS-001`/`TS-002` (old Transport Staff) are Disabled: **"Moved to Transport Manager."** There is no Driver login.

### 0.2 · Sign-in boundary — run once per console  ✅ run

| # | Do | You should see |
| --- | --- | --- |
| S1 | On `/backend-team/` type `TM-001` + `1234` | "This console is for Backend Team accounts (BE-xxx)." |
| S2 | On `/transport/` type `BE-001` | "…Transport Manager accounts (TM-xxx)." |
| S3 | On `/warehouse-staff/` type `BE-001` | "…Warehouse Manager accounts (WM-xxx)." |
| S4 | On `/window-monitor/` type `BE-001` | "This board is for Window Monitor accounts (MON-xxx)." |
| S5 | On `/operations-manager/` type `BE-001` | "…Operations Manager accounts (OPS-xxx)." |
| S6 | On `/system-admin/` type `BE-001` | "…System Admin accounts (ADM-xxx)." |
| S7 | On `/checkin-staff/` or `/airport-coordinator/` type another role's ID | "Invalid employee ID or PIN." (these two do not name the role) |
| S8 | Anywhere: `TS-001` + `1234` | "Account disabled: Moved to Transport Manager." |

A wrong PIN on any console is refused the same way as an unknown ID — it must never say which was wrong.

---

## 1 · Traveler (`/pilgrim/`)

**Owns:** its own contact details (flat no., landmark, phone — nothing else), booking one collection slot,
watching its bags, messaging support. **Needs:** step 2 of the flow guide (Nusuk file imported).

| # | Do | You should see | |
| --- | --- | --- | --- |
| T1 | Nusuk ID `2000000001` + a **wrong** passport | "Booking not found in Nusuk or airline data" | ✅ run |
| T2 | An ID that does not exist (`2000000999`) | the same message (it does not say which half was wrong) | ✅ run |
| T3 | Booking ref `SV7K2M` + wrong passport | the same message | ✅ run |
| T4 | Leave both boxes empty → Continue | "Enter your Nusuk ID or booking reference and your passport number." | ✅ run |
| T5 | Right ID + passport → OTP `000000` | "That code is not correct. Please try again." (stay on the code screen) | ✅ run |
| T6 | OTP `123456` | signed in; Home shows Book bag collection / Track my bags / Booking details | ✅ run |
| T7 | Home → edit contact | Only **three** fields are editable: Flat no., Landmark, Contact phone. Name, passport and flight are not editable | ✅ run |
| T8 | Change all three → **Save changes** | "3 changes saved." Reload: the new values are still there | ✅ run |
| T9 | **Save changes** again without editing | "Nothing changed." | ✅ run |
| T10 | Book bag collection (after Backend has set the cut-off) | Only 2-hour slots inside the 8-hour window, future only, each "N left" → "Booking confirmed" | ✅ run (flow step 4) |
| T11 | Track my bags | **Three stages only** — Preparing · On the way · At the airport — and each bag with its Check In label and current status chip (`Tag Assigned`…). Never 13 steps | ✅ run |
| T12 | Track my bags → **Contact support** → type a message → send | "Message sent to support." | ✅ run |
| T13 | After Check-in marks you absent: Track my bags | "Choose a new slot" with the free slots inside your window; pick one → **Confirm new slot** | ✅ run for the screen; pick-and-confirm toast **"New slot booked."** 📖 code |
| T14 | After Check-in: **View digital receipt** | receipt `RCPT-ASG-…` | 📖 code (flow step 12 creates it) |
| T15 | Try to open another traveler's data (edit the URL / `#/track` of a different login) | impossible: a traveler is scoped `own` | 🤖 auto (`rbac` unit tests) |

**Notified:** "Your collector is on the way", "Bags checked in — digital receipt" (+ a simulated SMS each), flight
cancelled / rebooked messages.

---

## 2 · Backend Team (`/backend-team/`, `BE-001`)

**Owns:** the three imports, matching, **verify** (which also tags), fixes/rejects, tags list + print,
boarding-pass check, manifest → **Loaded on Aircraft**. **May set bag status:** Data Verified · Tag Assigned ·
Loaded on Aircraft. **Menu:** Dashboard · Data collection · Tags · Boarding pass · Manifest.

| # | Do | You should see | |
| --- | --- | --- | --- |
| B1 | Data collection → import **Nusuk**, **airline**, **Hajj Mission** (flow step 2) | the three upload messages; flights SV 1821 / GA 981 created with a **provisional 24 h** cut-off | ✅ run |
| B2 | Order matters: matching needs all three. After only Nusuk | rows are not yet matched (a source is missing); after all three, **matched · To verify** | ✅ run for the end state; the in-between wording 📖 code |
| B3 | **Verify all 2 matched** (flow step 5) | rows **Verified**; bags Declared → Data Verified → Tag Assigned **by themselves** | ✅ run |
| B4 | Verify all **with a flight or airline filter on** | verifies only that filter's rows | 🤖 auto (`apps.spec.js`) |
| B5 | A traveler books **after** verifying → row chip "2 bag(s) to tag" → bulk **Tag N bag(s) booked since verifying** | "N bag(s) tagged across 1 traveler(s)." — only the late bags, nobody newly verified | ✅ run (flow steps 6–7) |
| B6 | Tags | every tagged bag: Check In label `RBL-D-…`, airline tag (10 digits, issuer in the airline's codes), status; flight filter; **Print** | ✅ run |
| B7 | Tags page has **no** import box or label generator | correct — do not report as missing | 🤖 auto (`apps.spec.js` pins it) |
| B8 | A traveler whose name differs between files | **mismatch**; ⋯ → **Traveler details** shows all three sources side by side | ✅ run (guide C3) |
| B9 | **Apply fix** needs a reason and one choice per field | refused until both are given | ✅ run (guide C3) |
| B10 | A traveler on only two of the three lists | **missing**, naming the absent source | ✅ run (guide C3) |
| B11 | Manifest → **Confirm loaded** per flight after the voucher is accepted (flow step 26) | "2 bag(s) → Loaded on Aircraft." | ✅ run |
| B12 | Manifest → manual confirm | needs a **reason** | 📖 code |
| B13 | Nusuk down → **Verify from flight data** | only while Nusuk is not answering, reason mandatory; traveler returns later as `recheck` if Nusuk disagrees | 🤖 auto (`collectionDataService` tests) |
| B14 | Unmapped address → **Link area** | row leaves the "unmapped" group | 📖 code |
| B15 | Boarding pass → verify / fix | per-traveler boarding-pass number checked against the airline file | 📖 code |
| B16 | Try to open **Dispatch** or any Transport/Warehouse screen | not possible: those are other consoles; Backend cannot advance bags to Checked-in, Screened, Received at Airport… | 🤖 auto (`rbac`, `departure-line.test.js`) |

**Notified:** new flight (SV/GA) · "Voucher SGS-… accepted" · "<flight> handed to the Authority" · flight closed.
**Backend verifying also tells the Transport Manager** ("Pickup verified — <building>") so a truck can be sent early.

---

## 3 · Check-in Staff (`/checkin-staff/`)

**Owns:** going to the traveler's residence, identity, count, weights, scanning each bag once (airline tag +
Check In label), receipt, hand-over to Transport. **May set bag status:** Checked-in only.
**Menu:** Assignments · Exceptions · Handover. **Needs:** flow step 9 (a bag is booked and verified).

| # | Do | You should see | |
| --- | --- | --- | --- |
| C1 | Home | **Flight-first**: flight cards, most urgent first (P1 = earliest cut-off) with customers / to collect / done / absent / bags | ✅ run |
| C2 | Open a flight → customer | that flight's customers by slot, still-to-collect first, with address, bags, tags ready, Maps + phone | ✅ run |
| C3 | **Start route** | "On the way — the traveler has your ETA." | ✅ run |
| C4 | **Arrived — capture location** | "Arrived — location captured." | ✅ run |
| C5 | Identity: passport last 4 + tick photo match → **Confirm identity** | "Identity confirmed." | ✅ run (flow step 11) |
| C6 | Identity for a traveler Backend has **not verified** | "call supervisor" and **stop**; Ops is told | 📖 code (`checkinService.confirmIdentity`) |
| C7 | Count: fewer bags than booked | the missing bag is withdrawn; **Count Mismatch** raised | 🤖 auto (`checkinService` tests) |
| C8 | Count: extra bag within the airline's extra limit | extra bag + tag request to Backend; beyond the limit → stays with the traveler, **Over Airline Limit** | 🤖 auto |
| C9 | Weights: a bag over the airline's kg | row shows "Meets airline criteria ✗ (max X kg)"; repack only on ✗ rows | ✅ run (guide C4) |
| C10 | Scan: a wrong or duplicate tag | the exact reason (Invalid format / Duplicate / Wrong flight …) and a Problem scan on Backend → Tags | ✅ run (guide C4) |
| C11 | **Complete check-in** → **Hand bags to Transport** | receipt `RCPT-ASG-…` → "2 bag(s) handed to Transport." | ✅ run |
| C12 | **Traveler not at residence** (after **Arrived**) | Screen shows **"Traveler absent — The traveler was told to choose a new slot. Or book one now:"** with the free slots; exception **Traveler Absent · Medium** is raised ("<name> was not at the residence.") | ✅ run |
| C13 | Exceptions tab | lists the Traveler Absent exception for your area, with raised-by and time | ✅ run |
| C14 | Handover tab | shift summary (pilgrims checked in, bags, kg, overweight events, open exceptions, trucks loaded, bags awaiting truck) + notes + next-shift person | ✅ run (opens; counts 0 on an unused shift) |
| C15 | **Area isolation.** With open collections in Aziziyah: `CHK-001` sees "Aziziyah · 2 flights · 2 to collect". `CHK-002` (Al-Awali) and `CHK-003` (Shisha) see "0 flights … No open collections in your area." | | ✅ run |

---

## 4 · Transport Manager (`/transport/`, `TM-001`)

**Owns:** dispatching trucks to **buildings**, loading them, driving the collection trip, the warehouse →
airport run (seal), the drivers and trucks. **May set bag status:** Loaded to Collection Truck · In Transit to
Airport. **Menu:** Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports.

| # | Do | You should see | |
| --- | --- | --- | --- |
| X1 | Dispatch → tick both buildings → **Send truck to selected** | stops read **Verified** → "Truck on its way to 2 building(s)." | ✅ run (flow step 9) |
| X2 | A building that Check-in has marked **absent/rescheduled** | cannot be ticked (Blocked) | 🤖 auto (`transportService` tests) |
| X3 | Collection trip → per building **Confirm count & load** | "2 bag(s) loaded." Mismatch with Check-in's hand-over log → **Count Mismatch**, blocks that stop only | ✅ run (flow step 14, guide C5) |
| X4 | **Skip** a stop | reason required → **Pickup Skipped** to Ops | 🤖 auto |
| X5 | **Depart for warehouse** → **Arrived at warehouse** | "Trip complete — 4 bag(s) from 2 building(s)"; driver and truck back to Available | ✅ run |
| X6 | Drivers → **New driver** (name, phone, licence) | "Test Driver added as DRV-004." | ✅ run |
| X7 | Driver row → **Set off duty** / **Set available** | "Test Driver is now Off duty." / "…is now Available." | ✅ run |
| X8 | Trucks → **New truck** (plate, capacity) | "TRK-004 added." | ✅ run |
| X9 | A driver or truck that is **Busy on a trip** cannot be set Off duty — reroute first | refused | 🤖 auto |
| X10 | Active trip → **Reroute**: leave the reason empty → Reroute | "A reason is required." | ✅ run |
| X11 | Reroute with a reason | "Trip rerouted." The driver/truck you replaced goes **Off duty** | ✅ run (message); Off-duty side effect 📖 code |
| X12 | Window board | one row per area: pending pickups, flight priority, worst amber/red | ✅ run |
| X13 | Reports | trips dispatched / completed, bags moved, avg pickup-to-warehouse (min), reroutes, airport runs | ✅ run |
| X14 | Dispatch → Airport runs → **Dispatch airport truck** (flow step 19) | "Airport truck dispatched to the warehouse." | ✅ run |
| X15 | Airport trips → seal `SEAL-4471` → **Seal & depart** → **Arrived at the airport** | "Sealed SEAL-4471 — 4 bag(s) in transit." → "Arrived — the Coordinator has been told." | ✅ run |
| X16 | One truck, buildings in two different areas | not allowed — every stop on one truck is in the same area | 🤖 auto |

**Notified:** "Pickup verified — <building>" · "N bag(s) ready at <building>" · "Airport truck needed at …" ·
"TRK-001 loaded for the airport" · "TRK-001 emptied at JED".

---

## 5 · Warehouse Manager (`/warehouse-staff/`)

**Owns:** receiving a truck (**one truck scan, no per-bag scan**), screening, loading the airport truck (one
label scan per bag), the holding rack for cancelled flights. **May set bag status:** Received at Warehouse ·
Screened · Loaded to Airport Truck. **Menu:** Monitor · Upcoming · Receiving · Screening · Loading · Holding ·
Exceptions. **Needs:** flow step 15.

| # | Do | You should see | |
| --- | --- | --- | --- |
| W1 | Upcoming | the inbound collection trip, most urgent flight first | ✅ run |
| W2 | Receiving → **Start receiving** → Manual entry `TRK-001` (the id or the plate) | after the scan **every bag on the truck is listed** (label, airline tag, traveler, flight, weight) | ✅ run |
| W3 | Scan something that is not the truck | refused | 🤖 auto (`warehouseService` tests) |
| W4 | **Receive the bags** | "4 bag(s) received." and the 2-hour clock starts (amber 90 min, red 120 min) | ✅ run |
| W5 | A bag that is no longer on the truck / an empty truck | High **Count Mismatch** naming it; receipt **blocked** | 🤖 auto |
| W6 | Screening → **Select all** per flight → **Mark screened** | 4 bags Screened; cancelled-flight bags are excluded | ✅ run |
| W7 | Loading → **Request an airport truck** → **Send the request** | "Transport notified — 4 bag(s) ready." | ✅ run |
| W8 | Scan each label onto the airport truck | accepted once each; a second scan of the same label is refused as Duplicate | ✅ run (flow step 20); duplicate 🤖 auto |
| W9 | **Close the load (4)** | "4 bag(s) on their way to the airport." Transport **and** the Airport Coordinator are told | ✅ run |
| W10 | Holding — only for a **cancelled** flight | rack required to hold; return needs ID check + signature | 🤖 auto + `apps.spec.js` cancel fan-out |
| W11 | **Warehouse isolation.** `WM-001` and `WM-002` share a warehouse: both see TRK-001 "At the gate" | | ✅ run |
| W12 | Exceptions | read-only list — the Warehouse Manager raises by working, **only Ops resolves** | 📖 code |

---

## 6 · Airport Coordinator (`/airport-coordinator/`)

**Owns:** seal check, offload count, SGS handover, voucher. **May set bag status:** Received at Airport · Handed to
Airport Authority · SGS Voucher Accepted. **Menu:** Dashboard · Incoming trucks · Seal check · Offload · SGS
handover · Voucher · Exceptions · Handover. **Needs:** flow step 21.

| # | Do | You should see | |
| --- | --- | --- | --- |
| A1 | **Airport isolation.** Truck at the **JED** gate: `APC-001` Seal check shows "1 truck(s) waiting to be opened"; `APC-002` (MED) shows "0 truck(s) waiting … No sealed truck is waiting" and Incoming "Nothing inbound … for MED" | | ✅ run |
| A2 | Seal check → type `SEAL-4471` → **Record the seal check** | "Seal SEAL-4471 matches — start the offload." | ✅ run |
| A3 | Seal check → a **different** seal | High **Seal Broken** exception, trip flagged, Ops told. The offload is **not** blocked, but the flight cannot close while it is open | ✅ run (guide C6) |
| A4 | Offload → **Offload this truck** → scan the labels → **Receive the bags at the airport** | 4 bags Received at Airport; fewer scanned than expected → count mismatch | ✅ run |
| A5 | SGS handover → **Start the handover** per flight → officer name + signature/reference → **Hand over and request the voucher** | vouchers `SGS-000001`, `SGS-000002` | ✅ run |
| A6 | Handover → **Dispute** a bag → scan its airline tag | only disputed bags are scanned again; the manifest is the airline-tag **list** | 🤖 auto (`airportService` tests) |
| A7 | Voucher → **Accept the voucher** | "Voucher SGS-000001 accepted — 2 bag(s) cleared." | ✅ run |
| A8 | Voucher with a **short count** | `Mismatch`, **SGS Voucher Mismatch** raised, only the matching bags advance | 🤖 auto |
| A9 | Cancelled flight's bags already at the airport → **Hold the selected bags** | racked at the airport | 🤖 auto |
| A10 | **Send the empty truck back** | trip closes, "TRK-001 emptied at JED" to Transport | 📖 code |

---

## 7 · Window Monitor (`/window-monitor/`, `MON-001`) — read-only

**Owns:** nothing but looking, and one write: **Raise to Ops**. **Menu:** none — one board.

| # | Do | You should see | |
| --- | --- | --- | --- |
| M1 | Sign in | "Board open." — **12-hour window** board: flights in the next 24 h, bags still to move, "recomputed every 5 min", **COLLECTION AREAS**, **RIGHT NOW** | ✅ run |
| M2 | Buttons | only **Full screen** and **Raise to Ops** | ✅ run |
| M3 | **Raise to Ops** → write a message → **Send to Ops** | "Ops has been notified." Ops sees it in Notifications | ✅ run |
| M4 | Look for anything that changes data (a bag, a flight, a trip) | none exists; the preset holds only `ops:notify` | 🤖 auto (`rbac` / `monitorService` tests) |
| M5 | Board numbers match the Ops consoles (same flights, same counts) | the wall composes the same read models as the consoles | 🤖 auto |

---

## 8 · Ops Manager (`/operations-manager/`, `OPS-001`)

**Owns:** flights (cut-offs, cancel, rebook, close), areas and slot capacity, staff accounts, **working every
exception**, reports, closure. **Menu:** Flights · Forecast · Exceptions · Areas & slots · Staff · Reports · Closure.

| # | Do | You should see | |
| --- | --- | --- | --- |
| O1 | Flights → ⋯ → **Edit** → set the cut-off (Riyadh time) | "Saved."; the flight's priority re-ranks; collections left outside the new window are reported | ✅ run (flow step 3) |
| O2 | Exceptions | everything raised by every role. After a Check-in absence: **Traveler Absent · EXC-000001 · Medium · Open · "Dewi Lestari was not at the residence."**, raised by the Check-in user | ✅ run |
| O3 | Exception → **Assign** | "Assigned." | ✅ run |
| O4 | **Resolve** with an empty text | "Record how this was resolved." | ✅ run |
| O5 | **Resolve** with text → (Show resolved & closed) **Close** → **Reopen** (needs a reason) | "Resolved." → "Closed." → "Reopened." | ✅ run |
| O6 | Other roles try to resolve | they cannot — they can read and raise only | 🤖 auto (`exceptionService` tests) |
| O7 | Closure: a flight with an open High/Critical exception | **Close flight** is disabled; the checklist reads "1 High/Critical exception(s) are still open." | ✅ run (guide C6) |
| O8 | Areas & slots → **Slots** → set a slot's capacity **below what is booked** | "1 traveler(s) are already booked into this slot." (the field's own minimum is the booked number; the service refuses it even if bypassed) | ✅ run |
| O9 | Areas → **Generate slots** | slots appear only inside each flight's 8-hour window | 🤖 auto |
| O10 | Staff → **New account** — role list | **Backend Team (BE-), Check-in Staff (CHK-), Warehouse Manager (WM-), Window Monitor (MON-)** only. Not Transport, Ops or Admin | ✅ run |
| O11 | Create a Check-in account | "Test Collector created as CHK-004 (PIN 1234)." Needs an area | ✅ run |
| O12 | Row ⋯ → **Disable account**; empty reason | "A reason is required to disable an account." | ✅ run |
| O13 | Disable with a reason | "Account disabled." Signing in as it: **"Account disabled: End of test."** | ✅ run |
| O14 | Row ⋯ → **Reset PIN** | "PIN reset to 1234." | 📖 code |
| O15 | **Cancel a flight** → reason → confirm | no bag moves; future collections cancelled and slots freed; all seven operational roles + every affected traveler notified | 🤖 auto (`apps.spec.js` fan-out) |
| O16 | **Rebook** held bags to another flight | each bag needs a **new** tag from Backend; traveler follows when all their bags moved | 🤖 auto (`flightService` tests) |
| O17 | Reports → export bags / exceptions / scans CSV | a CSV download | 📖 code |
| O18 | Reports → **Reset demo data** | empties the data for **everyone** on a shared database — tell the other testers first | ✅ run (live reset done) |

---

## 9 · System Admin (`/system-admin/`, `ADM-001`)

**Owns:** Transport / Ops / Admin accounts, roles table, integrations, **airline policy**, audit. It has **no**
traveler or bag permission by design. **Menu:** Accounts · Roles · Integrations · Airline policy · Audit.

| # | Do | You should see | |
| --- | --- | --- | --- |
| D1 | `ADM-001` + `1234` → 2FA `000000` | "That verification code is not right." | ✅ run |
| D2 | 2FA `123456` | signed in | ✅ run |
| D3 | Accounts → **New account** — role list | **Transport Manager (TM-), Operations Manager (OPS-), System Admin (ADM-)** only — the mirror of Ops's list | ✅ run |
| D4 | Roles | generated from the role presets, so it cannot drift from what the apps enforce | 🤖 auto |
| D5 | Airline policy → **Import policy file** (flow step 1; failure cases in guide C1) | "Airline policy: 2 added, 0 updated." Bad file → nothing imported (all-or-nothing) | ✅ run |
| D6 | A BTIC code added here | accepted by tag validation from then on | 🤖 auto |
| D7 | Airline policy: an airline code that travelers carry but has **no policy row** | listed as `XX — no airline policy` so the gap is visible | ✅ run (guide C2) |
| D8 | Integrations → **Test connection** on each adapter | each adapter answers; the result is recorded | ✅ run (each button works; wording not captured) |
| D9 | Integrations → **Simulate outage** (Nusuk) → Backend: Sync/import and **Verify from flight data** | Nusuk calls fail with `NUSUK_UNAVAILABLE`; flight-data-only verification is offered; **End simulated outage** restores | 🤖 auto |
| D10 | Audit | "49 entries · every service writes here · PINs are never recorded"; filter facets (action…); **Export CSV** | ✅ run |
| D11 | Admin looks for travelers or bags anywhere | no screen shows them | 🤖 auto (preset has no `traveler:read`) |

---

## 10 · Cross-role checks (two testers, two consoles)

The notifications below were seen arriving in a full run; the "within ~4 s" timing is the sync poll interval and was measured for bookings only (guide Part E).

| # | Tester A does | Tester B should see (within ~4 s on the shared database) |
| --- | --- | --- |
| R1 | Backend verifies a traveler | Transport Manager notification "Pickup verified — <building>"; Dispatch lists the building as **Verified** |
| R2 | Transport dispatches the truck | Check-in's flight card shows the customer; Transport's own trip lists the stop |
| R3 | Check-in hands bags to Transport | Transport's stop reads **Ready — 2 bag(s) handed over** |
| R4 | Transport arrives at the warehouse | Warehouse Upcoming → Receiving shows the truck |
| R5 | Warehouse closes the airport load | Transport and the Airport Coordinator both get "TRK-001 loaded for the airport" |
| R6 | Transport arrives at the airport | Airport Seal check lists the truck (right airport only) |
| R7 | Airport accepts the voucher | Backend Manifest enables **Confirm loaded**; Backend notified |
| R8 | Ops closes the flight | all seven operational roles get "Flight SV 1821 closed" |
| R9 | Window Monitor **Raise to Ops** | Ops notification + (Ops can raise it as an exception) |
| R10 | Two tabs or two devices write at once | see `testing-guide.md` Part E (no booking lost, labels renumbered, tabs follow each other) |

---

## 11 · What this guide did **not** run

These carry a 📖 or 🤖 mark above and were not clicked through this time: identity refusal for an unverified
traveler, count mismatch / over-limit bags at the door, skip-stop, holding rack, SGS disputes and short count,
cancel and rebook fan-out, Nusuk-outage fallback, CSV exports, PIN reset, the Off-duty side effect of a reroute,
and Test connection's exact wording. Their rules are pinned by the automated suites (`npm run check`,
`npm run test:browser`); a human pass on them is the next thing to schedule.
