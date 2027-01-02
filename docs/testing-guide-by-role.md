# Testing guide — by role

> **The test folders named in this guide were removed.** The current test is `docs/test-data/TEST-PLAN.md` (5 airlines,
> 50 travelers, the normal route). To bring the old folders back: `git checkout 04fe078 -- docs/test-data`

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
  Ops' flight schedule, three imports, cut-offs, verify (which creates the bags), the airline documents file (which
  tags them), truck dispatched) and then test any role from there.
  The "Needs" column says how far along the flow a case has to be.
* **Files and paper to scan:** `docs/test-data/README.md` → "What you need for a manual test". The files of the first run are in
  `docs/test-data/basic/`; the ID cards, boarding passes, tags and truck codes are in `docs/test-data/printouts/`. Its `extra/` folder
  has the files for B8 and B10 (mismatch, missing), B13 (not in Nusuk), B14 (address in no area), a damaged tag, and O16 (rebooking).
* **Boarding pass and tag cases** (B15b–B15e, C5–C5c, C7b, C10b–C10c, O2b): load `docs/test-data/airline-docs/`
  instead and follow `testing-guide.md` → "The airline's boarding passes and tags". It has a traveler for each case:

  | Case | Use | Type |
  | --- | --- | --- |
  | B15b, O2b (overdue warning) | GA 981 with its cut-off at now + 30 h | — |
  | B15c / B15d (short, then on time) | SV 1821 with its cut-off at now + 60 h | import `05-airline-documents-part1.csv`, then `06-…-part2.csv` |
  | B15e (refused lines) | after part 1 and 2 | import `07-airline-documents-refused.csv` |
  | C5 (Nusuk ID typed) | Layla Haddad | `2400000001` |
  | C7b (wrong Nusuk ID, 3 tries) | Siti Nurhaliza | `2400000099` ×3, then `2400000008` |
  | C10b (wrong boarding pass) | Rania Fawzi | `BP1821601`, then `BP1821603` |
  | C10c (right pass, typed with spaces) | Mona Saleh | `BP 1821 604` |
  | C10c (no pass from the airline) | Tariq Aziz | — |
  | C7c (one bag, one left-over tag; also B15f) | Nabil Qasim | count `1` |
  | C8 (three bags, one waits for a tag) | Huda Mansour (the airline sent a spare 3rd tag) | count `3` |
  | C5c (no Nusuk ID) | not in the files: leave a traveler out of the Nusuk file and put their address in the Hajj Mission file (B13) | passport last 4 |
* **Prohibited item cases** (W5c–W5g): load `docs/test-data/prohibited-items/` instead, bring the bags to the warehouse,
  and follow `testing-guide.md` → "Prohibited items at screening" (`cases.csv` is the script). It has a traveler for each case:

  | Case | Use | Type |
  | --- | --- | --- |
  | W5c (an item, a second item, Clear only when all are removed; witness; photos) | Farid Haddad, Hamza Rauf | witness `Faisal` (refused), then `Omar Saleh` |
  | W5c (nothing found: a note is required) | Karim Nasser | `Alarm at the X-ray, nothing inside` |
  | W5d (tag cannot be scanned, found by name) | Saima Riaz | `Saima` |
  | W5d (dangerous item: authorities only) | Imran Qureshi | `Lt. Saad Harbi`, `MKK-2027-0415` |
  | W5e (give back a stored item) | Salma Idris | `Salma Idris`, ID ticked |
  | W5f / W5g (refuse, then hand to the authorities) | Tahir Mahmood | `Weapon found`, `Cage 1`, `MKK-2027-0416` |
  | W5f / W5g (refuse, then return to the traveler) | Nadia Aslam | `Cage 2`, signature `Nadia Aslam` |
  | a record made by mistake | Zubair Khan | `It was a plastic comb` |
  | an item given to a relative; only one bag set aside | Amina Yusuf | `Bilal Yusuf (son)` |
* **Flight schedule cases** (O0d, O0e, B1): load `docs/test-data/flight-schedule/` instead (run `generate.py` first)
  and follow `cases.csv` (19 steps; `testing-guide.md` → "The airline's flight schedule (Ops)"). Where each case is:

  | Case | Step | File or type |
  | --- | --- | --- |
  | O0d (a bad line refuses the whole file) | 2–4 | `07-…`, `08-…`, `09-schedule-refused-….csv` |
  | B1, O0e (imported before the schedule: they wait, Ops is told) | 5–6 | `03-nusuk.csv` |
  | O0d (new flights, waiting pilgrims linked, a night flight's cut-off the evening before) | 7 | `02-flight-schedule.csv` |
  | B1 (verify refused until the flight is scheduled) | 10 | Hafizah Rahman |
  | O0d (an upload moves a cut-off, adds a flight, leaves a cancelled one alone) | 12–15 | `06-flight-schedule-update.csv` |
  | B15e (the airline's tags for a cancelled flight refused) | 17 | `10-airline-documents.csv` |
* **Transport voucher cases** (W9–W9d, X15, X15b, A3–A3d, A4): load `docs/test-data/transport-voucher/` instead, bring
  the 20 bags to the warehouse and screen them, then follow `cases.csv` (37 steps, three airport runs; `testing-guide.md`
  → "Transport voucher for the airport truck"). Where each case is:

  | Case | Run · step | Type |
  | --- | --- | --- |
  | W9 (no seal, no ID tick, then issued) | run 1 · steps 4–6 | `SEAL-1001` |
  | W9b (cancel, take a bag off, the old seal refused) | run 1 · steps 7–10 | `Wrong bag loaded`; Lina Barakat's bag 2; `SEAL-1001`, then `SEAL-1002` |
  | W9c (driver changed before leaving: same seal) | run 2 · steps 18–20 | Hamza Qureshi, `SEAL-2001` |
  | W9c (truck changed before leaving: scan, count again, new seal) | run 3 · steps 27–31 | `TRK-003`, count `7` then `8`, `SEAL-3002` |
  | W9d (all vouchers, search a tag) | step 36 | Lina Barakat's bag 2 tag → 3 vouchers |
  | X15 (Depart refused without a valid voucher) | run 2 · step 19 | — |
  | X15b (truck changed on the road) | run 2 · step 21 | `TRK-001`, `Truck broke down`, `SEAL-2002` |
  | A3b / A3d (no seal shown before the seal check) | run 1 · step 12 | — |
  | A3 (wrong seal → High Seal Broken) | run 3 · step 33 | `SEAL-3009` |
  | A3c / A4 (offload, Received n of n) | steps 14, 23, 34 | `7`, `5`, `8` |

* A role's console only works with its own ID prefix. The sign-in boundary check below is the same for every
  console.

### 0.1 · Accounts

| Role | Console | IDs | Scope (what it can see) |
| --- | --- | --- | --- |
| Traveler | `/pilgrim/` | Nusuk ID + passport → OTP | its own collection, bags and receipt only |
| Backend Team | `/backend-team/` | `BE-001` | everything |
| Check-in Staff | `/checkin-staff/` | `CHK-001` | **every collection area** (Ops may add more accounts, O11) |
| Transport Manager | `/transport/` | `TM-001` | everything (every area's trips) |
| Warehouse Manager | `/warehouse-staff/` | `WM-001` | **its own warehouse** (Makkah) |
| Airport Coordinator | `/airport-coordinator/` | `APC-001` | **its own airport** (JED) |
| Window Monitor | `/window-monitor/` | `MON-001` | everything, **read-only** |
| Ops Manager | `/operations-manager/` | `OPS-001` | everything |
| System Admin | `/system-admin/` | `ADM-001` (+ 2FA) | accounts, airline policy, integrations, audit — **no traveler data** |
| Airline | `/airline-portal/` | `AIR-SV`, `AIR-GA`… and a **password** (not a PIN) — **made by System Admin** on **Airlines** (D13), one per airline | **its own airline's flights and uploads**; passengers by name and booking ref only, no bag places |

There is **one active account per role**, except Check-in Staff, who may be several. `CHK-002`, `CHK-003`, `WM-002` and `APC-002` existed before and are now Disabled (Ops → Staff → **Show disabled**); a second active account in any other role is refused. Area, warehouse and airport scoping still exist in the code and are covered by unit tests, but a manual tester cannot see them without a second account.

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

**Owns:** its own contact details (flat no., landmark, phone — nothing else), watching its bags,
its baggage handover receipt, messaging support. It does **not** book. **Needs:** step 2 of the flow guide (Nusuk file imported).

| # | Do | You should see | |
| --- | --- | --- | --- |
| T1 | Nusuk ID `2000000001` + a **wrong** passport | "Booking not found in Nusuk or airline data" | ✅ run |
| T2 | An ID that does not exist (`2000000999`) | the same message (it does not say which half was wrong) | ✅ run |
| T3 | Booking ref `SV7K2M` + wrong passport | the same message | ✅ run |
| T4 | Leave both boxes empty → Continue | "Enter your Nusuk ID or booking reference and your passport number." | ✅ run |
| T5 | Right ID + passport → OTP `000000` | "That code is not correct. Please try again." (stay on the code screen) | ✅ run |
| T6 | OTP `123456` | signed in; Home shows Bag tracking and Baggage handover receipt, no booking | 🤖 auto (`apps.spec.js`) |
| T7 | Profile → edit contact | Only **three** fields are editable: Flat no., Landmark, Contact phone. Name, passport and flight are not editable | ✅ run |
| T8 | Change all three → **Save changes** | "3 changes saved." Reload: the new values are still there | ✅ run |
| T9 | **Save changes** again without editing | "Nothing changed." | ✅ run |
| T10 | Open an old booking link (`#/book`) | it lands on **Track my bags**; there is no booking form | 🤖 auto (`apps.spec.js`) |
| T11 | Track my bags | **Three stages only** — Preparing · On the way · At the airport — and each bag with its current status chip (`Tag Assigned`…). Never 13 steps | ✅ run |
| T11b | After the warehouse clears a bag that had an item | a message and SMS "Items removed from your bag"; the item shows under that bag on Track. A dangerous item is never shown | 🤖 auto (`prohibited-items.spec.js`, `securityCheck.test.js`) |
| T11c | After the warehouse refuses one of two bags | a message and SMS "Your bag cannot travel"; that bag shows `Refused at Screening` and "Contact support to get it back"; the stages follow the other bag. With a dangerous item nothing is shown or sent | 🤖 auto (`refused-bags.spec.js`, `refusedBags.test.js`) |
| T12 | Track my bags → **Contact support** → type a message → send | "Message sent to support." | ✅ run |
| T13 | After Check-in marks you absent: Track my bags | "We missed you — ask us to visit again" → **Visit me again** → toast "We will visit you again.", status back to **Assigned**. Once collection has closed there is no button: "please contact support" | ✅ run; closed case 🤖 auto |
| T14 | After Check-in: **View handover receipt** (or the Receipt tab) | receipt `RCPT-ASG-…` with the handover time, tags and weights | 📖 code (flow step 12 creates it) |
| T15 | Try to open another traveler's data (edit the URL / `#/track` of a different login) | impossible: a traveler is scoped `own` | 🤖 auto (`rbac` unit tests) |

**Notified:** "Your collector is on the way", "Bags checked in — digital receipt" (+ a simulated SMS each), flight
cancelled / rebooked messages.

---

## 2 · Backend Team (`/backend-team/`, `BE-001`)

**Owns:** the three imports, matching, **verify** (which also tags), fixes/rejects, tags list (the airline prints the tags),
boarding-pass check, manifest → **Loaded on Aircraft**. **May set bag status:** Data Verified · Tag Assigned ·
Loaded on Aircraft. **Menu:** Dashboard · Data collection · Check-in · **Tags & boarding pass** (one section, three tabs: Tags · Boarding pass · From the airline) · Manifest.

| # | Do | You should see | |
| --- | --- | --- | --- |
| B1 | Data collection → import **airline**, **Hajj Mission**, and **Nusuk** (optional) (flow step 2, after Ops' schedule, O0d) | the three upload messages; the pilgrims are linked to the flights the schedule made. **No upload makes a flight**: one naming a flight not in the schedule says "Not in the flight schedule yet: …", the rows read **Flight not in the schedule** and Match & verify refuses them until Ops uploads it | ✅ run |
| B2 | Matching needs the airline file and the Hajj Mission file; Nusuk is optional. After only the airline file | rows read **missing · not in Hajj Mission · Awaiting Hajj Mission**; after the Hajj Mission file, **matched · To verify**, with or without Nusuk | 🤖 auto (`collectionData.test.js`) |
| B3 | **Verify all 2 matched** (flow step 5) | rows **Verified**; each traveler gets a collection and the bags their airline allows, at **Data Verified**: they get their tags from the airline's documents file (B15c), never from Check In. If the file is already in, they reach Tag Assigned at once | 🤖 auto |
| B4 | Verify all **with a flight or airline filter on** | verifies only that filter's rows | 🤖 auto (`apps.spec.js`) |
| B4b | Verify a traveler whose collection **cannot open** (address not linked, collection closed) | still **Verified**; the row shows **No bags yet — <reason>**. Linking the area creates and tags the bags at once | 🤖 auto (`apps.spec.js`) |
| B5 | A traveler verified earlier with no collection → **Arrange collection** (row) or **Arrange N missing collection(s)** (bulk) | the collection is created and its bags tagged; nobody else is touched | 🤖 auto (unit) |
| B6 | Tags | every tagged bag: airline tag (10 digits, issuer in the airline's codes), status; flight filter; **no Print button** (the airline prints the tags) | 🤖 auto (`apps.spec.js`) |
| B7 | Tags page has **no** import box or label generator | correct — do not report as missing | 🤖 auto (`apps.spec.js` pins it) |
| B8 | A traveler whose name differs between files | **mismatch**; ⋯ → **Traveler details** shows all three sources side by side | ✅ run (guide C3) |
| B8b | ⋯ → **Traveler details** of someone whose bag had a prohibited item | a **Prohibited items** list: item, where it is now, tag, date. Read only | 🤖 auto (`prohibited-items.spec.js`) |
| B9 | **Apply fix** needs a reason and one choice per field | refused until both are given | ✅ run (guide C3) |
| B10 | A traveler missing from the airline file or the Hajj Mission list | **missing**, naming the absent source. Missing from Nusuk only is not a problem: **matched** | ✅ run (guide C3) for Hajj Mission; Nusuk 🤖 auto |
| B11 | Manifest → **Confirm loaded** per flight after SGS has signed (flow step 26) | "2 bag(s) → Loaded on Aircraft." | ✅ run |
| B11b | Manifest → a flight → **Print flight manifest** · **Download CSV** | every passenger by name with seat, gender, document no., bag tags, pieces and weight, then the totals. Someone absent, or not collected when collection closed, is orange with **No show**; checked in without bags is a white row with 0 pieces. Bags that do not travel are listed under the totals. It says **DRAFT** and why while someone can still be visited, else **Final** | 🤖 auto (`flight-manifest.spec.js`, `flightManifest.test.js`) |
| B12 | Manifest → manual confirm | needs a **reason** | ✅ run — with 1 bag missing from the airline manifest the card says "1 bag(s) missing from the airline manifest"; **Notify Ops** → "Ops notified of the manifest gap."; **Confirm loaded** opens "Manual confirmation"; no reason → "1 bag(s) are missing from the airline manifest — notify Ops or enter a reason."; with a reason → "2 bag(s) → Loaded on Aircraft (manual)." (audit says manual). A flight with no gap confirms without a reason. (The gap was made with `state.simulated.manifestDrops`, the demo switch.) |
| B13 | Nusuk down (Admin → Integrations → Nusuk ⋯ → **Simulate outage**), or simply no Nusuk file → import the airline file, then the Hajj Mission file with the address columns → **Match & verify** | Banner "Nusuk is not answering … Carry on: Nusuk is optional." The traveler is verified and gets a visit and bags | 🤖 auto (`apps.spec.js`) |
| B13b | The same, with no address in the Hajj Mission file | **Verified**, and the row says **No bags yet — No address yet. It comes with the Hajj Mission or Nusuk file.** Import either file with the address → **Arrange collection** | 🤖 auto (unit) |
| B13c | Nusuk later names a verified traveler (same passport) | no second traveler. Same name: nothing changes. Another name: **Re-check against Nusuk** with **Fix the mismatch** | 🤖 auto (unit) |
| B14 | Unmapped address → **Link area** | row leaves the "unmapped" group | ✅ run — a traveler whose district is "Mina" appears under **Unmapped address (1)**, offered Aziziyah / Al-Awali / Shisha; **Link area** → "Address linked to the collection area."; the section disappears and the traveler's area is set |
| B15 | Tags & boarding pass → **Boarding pass** tab → verify / fix | per-traveler boarding-pass number checked against the airline file | ✅ run — equal numbers: **Verify** → "Boarding pass verified."; Nusuk BPX111 vs airline BPY222: "Flagged for check-in supervisor." and the row offers **Fix & re-verify**; no reason (or no number) → "A reason is required."; number + reason → "Fixed and verified." |
| B15b | Tags & boarding pass → **From the airline** | one row per flight: cut-off, **due** (48 h before it), boarding passes and bag tags needed, a status (*Due in …* · **Overdue** · **Received on time** · **Received late** · **Some still missing** · **Printed pack to come / on its way / overdue**), and where the printed pack is. Overdue and short first | 🤖 auto (`airlineDocs.test.js`, `airline-docs.spec.js`) |
| B15c | **Import airline documents file** → a CSV (`booking_ref, passport, flight, flight_date, boarding_pass_no, tag_no` and optional `seat`, one line per tag) → **Import and verify** | "Airline documents: N tag(s) accepted. N bag(s) tagged." The boarding passes are marked received, the tags are on file, verified travelers' bags reach **Tag Assigned**. Nothing is typed in: there is no count box | 🤖 auto (`airlineDocs.test.js`, `airline-docs.spec.js`) |
| B15d | Part of a flight's documents only, then the rest | first **Some still missing**, Ops **and Backend** get "Airline documents short" ("The rest are still to come."); after the rest, **Printed pack to come** and Ops gets "Airline documents received: <flight>" ("The printed pack has not arrived yet."); after **Mark received** (B15j), **Received on time**. Importing a line again counts it "already on file" | 🤖 auto |
| B15g | Tags & boarding pass → From the airline → **Uploads from airlines** | what the airlines sent through their portal (airline, file, status, result); **N line(s)** opens the refused lines the airline sees | ✅ run (`airline-portal.spec.js`) |
| B15h | Documents begun before the deadline and completed after it | **Received late** (judged by when the numbers were complete and when the pack was received). Complete on time stays **Received on time** when an extra bag's tag comes later | 🤖 auto (`airlineDocsTimeline.test.js`) |
| B15i | Tags & boarding pass → From the airline → **Messages with airlines** (or **Open** on a flight's row, or the bell) | the conversations, new ones first; the open one with what the airline was told automatically. Under the box: the airline reads the whole thread, and whether the airline has no portal account yet | ✅ run (`airline-portal.spec.js`) |
| B15j | Tags & boarding pass → From the airline → a flight's **Mark received** (Printed pack column) → check the box → **Pack received** | "Printed pack received. The airline has been told." With every number on file: **Received on time / late**; without them: **Some still missing** (past the deadline with no number at all, **Overdue**). **Undo** takes a mistake back and tells the airline. It works whether or not the airline marked the pack as sent, and it blocks nothing | ✅ run (`airline-portal.spec.js`, `airlinePack.test.js`) |
| B15e | A file with wrong lines | the good lines go in; "N line(s) refused" and a box with each line and why: a flight not in the schedule, nobody with that booking ref / passport on the flight, someone else's boarding pass, a tag already on file or twice in the file, a tag of another airline, more tags than the airline allows (bags + extra) | 🤖 auto |
| B17 | **Check-in** | flights in priority order (P1, P2…), the same order and numbers as the Check-in Staff home; each with a band (Overdue / At risk / Open / Coming up / Done), when collection closes, the time the visits need, and what needs you. The filters never change a number. A visit Ops gave to someone says "Assigned to …"; when that person has too much, the flight says who | 🤖 auto (`checkinDesk.test.js`, `checkinAssign.test.js`, `checkin-desk.spec.js`, `assign-checkin.spec.js`) |
| B17b | Check-in → open a flight | travelers grouped: Needs Backend · Absent · In progress · To visit · Not ready · Done. Empty groups are hidden. A name opens the visit's timeline | 🤖 auto |
| B17c | Check-in Staff count one bag more than expected at the door | the traveler moves to the top of **Needs Backend** with **Collector waiting**; **Issue tag(s)** clears it and the collector can go on | 🤖 auto (`checkin-desk.spec.js`) |
| B17d | Traveler absent | **Visit again** puts them back on the collector's list. After collection has closed it is **Tell Ops** instead, once | 🤖 auto (unit) |
| B17e | Leave a flight past its collection time with visits left | it is **Overdue** and stays at the top, even after the cut-off, until Ops closes or cancels it | 🤖 auto (unit) |
| B17f | A flight dated provisionally (only when the schedule is switched off, `flightsFromSchedule: false`) | **Provisional cut-off** chip here, on the Check-in Staff home and on Ops → Flights, until Ops changes the time or ticks "The time shown is already the real cut-off". Changing only the route keeps it | 🤖 auto (`checkin-desk.spec.js`) |
| B15f | A traveler brought fewer bags than the airline packed tags for → **Tags** | **Unused tags to give back**: tag, traveler, flight, collector. "Collector still at the door" until the check-in is complete, then **Mark returned** takes it off the list | 🤖 auto (`door.spec.js`, `checkin.test.js`) |
| B16 | Try to open **Dispatch** or any Transport/Warehouse screen | not possible: those are other consoles; Backend cannot advance bags to Checked-in, Screened, Received at Airport… | 🤖 auto (`rbac`, `departure-line.test.js`) |

**Notified:** new flight (SV/GA) · "SGS signed for <flights>" · flight closed.
**Backend verifying also tells the Transport Manager** ("Pickup verified — <building>") so a truck can be sent early. It is one message per building: more travelers verified at the same address are added to it ("20 bag(s) for 10 travelers") until it is read or a truck is sent there.

---

## 3 · Check-in Staff (`/checkin-staff/`)

**Owns:** going to the traveler's residence, identity, count, weights, scanning each bag's airline tag once, receipt, hand-over to Transport. **May set bag status:** Checked-in only.
**Menu:** Assignments · Exceptions · Handover. **Needs:** flow step 9 (a traveler is verified).

| # | Do | You should see | |
| --- | --- | --- | --- |
| C1 | Home | **Flight-first**: flight cards, most urgent first (the order Backend → Check-in shows: overdue, at risk, open, coming up, then earliest cut-off; a flight nobody has a visit on yet keeps its number, so yours can skip one) with customers / to collect / done / absent / bags | ✅ run |
| C1a | After Ops assigned residences (O11c): open the flight as that person, then as a colleague | the person: **Assigned to you** first. The colleague: **Other staff**, folded, with the name and no Start button; the home card says "N with other staff" | 🤖 auto (`assign-checkin.spec.js`) |
| C2 | Open a flight → customer | that flight's customers, still-to-collect first, with address (district included), bags, tags ready, Maps + phone. **Order: Residence** (default) lists them by district, building, then flat (flat 2 before flat 10); **Route** puts the nearest stop next; the choice stays after a reload | ✅ run |
| C2b | A flight with several travelers in one building (names typed `Al-Safwa Hotel`, `AL SAFWA HOTEL`… still match) | one stop with one button: **Start route for N** → a tick list (this flight ticked; another flight of the same airline listed, not ticked) → **Arrived: confirm N** → **Next traveler** | 🤖 auto (`same-address.spec.js`, `addressVisit.test.js`) |
| C2c | …then check each traveler | passport, bag count, weights, scans and receipt are still one person at a time. The receipt offers **Next traveler here** | 🤖 auto |
| C2d | …then **Hand N bags to Transport** | everyone checked in at the address is handed over together; the unfinished are named and can follow later. Transport gets one message and one stop for the building (X3b) | 🤖 auto |
| C2e | Transport sends a truck to the building | the flight page and the customer page show "Truck TRK-001 arrives about 12:29"; a message says the same. Under it, **Truck arrived: scan TRK-001**: scan (or type) the truck's QR → "TRK-001 confirmed at …", Transport is told, the line says the truck is there. Another truck's code → "That is not the truck sent to …"; a second scan → already confirmed | 🤖 auto (`truck-arrival.spec.js`, `truckTiming.test.js`) |
| C3 | **Start route** | "On the way — the traveler has your ETA." | ✅ run |
| C4 | **Arrived — capture location** | "Arrived — location captured." | ✅ run |
| C5 | Identity: tick photo match → scan the **Nusuk ID card** (or **Manual entry** and type the 10-digit Nusuk ID; spaces and dashes are ignored) | "Nusuk ID matches." → "Identity confirmed." There is no passport box | 🤖 auto (`airline-docs.spec.js`, `checkin.test.js`) |
| C5b | Scan the Nusuk ID before ticking the photo box | "Tick “Photo / ID matches the traveler” first, then scan again." | 📖 code |
| C5c | A traveler with **no Nusuk ID** (not in the Nusuk file) | the passport box comes back: last 4 characters → **Confirm identity** | 🤖 auto (unit) |
| C6 | Open the assignment of a traveler Backend has **not verified** (after **Arrived**) | The screen already says **"Call supervisor — stop. This traveler has not been verified by Backend. Do not continue check-in."** There is no passport box and none of the boarding pass and bags cards. **Call supervisor** → "This traveler has not been verified by Backend. Call your supervisor — check-in is stopped." Ops receives a **critical** "Supervisor needed: <name>" — saved at once, even though the step was refused (was Finding F1, fixed) | ✅ run |
| C7 | Count box starts **empty**. Fewer bags than the airline allows (2 expected, 1 presented) | "1 bag(s) not presented — left out." **No** exception: the 2 was the allowance, not the traveler's number. Re-check with 2 brings the bag back | 🤖 auto (unit) |
| C7b | Another traveler's Nusuk ID | "This Nusuk ID does not match the traveler. Check the card and scan again." Third wrong try also raises a **High Data Mismatch**; the right ID still works afterwards. Every read is a scan event (`RESIDENCE_NUSUK_ID`) | 🤖 auto (saved at once) |
| C8 | Count: extra bag within the airline's limit (SV allows 4; presented 3) | "1 extra bag(s) accepted — tag request sent to Backend." The bag appears as Bag 3 · **Extra** with "Waiting for a tag from Backend"; Backend gets "Extra tag request: <name>" | ✅ run |
| C8b | Count beyond the limit (GA allows 3; presented 5) | "1 extra bag(s) accepted — tag request sent to Backend. 2 stay with the traveler (over the limit)." and **Over Airline Limit · Medium** "5 bags presented; GA allows 3. 2 stay with the traveler." | ✅ run |
| C8c | Backend → Tags → **Extra-bag tag requests** → **Issue tag(s)** | "1 extra bag(s) tagged." per traveler; the extra bag gets a spare tag the airline sent in its documents file, status Tag Assigned. No spare on file → "… waiting for an airline tag": the airline must send one | ✅ run |
| C7c | …the tag of the bag that was not brought | the card says "Give this tag back to Backend: <tag>". The scanner refuses it ("left unused at <name>’s visit"). A re-count that finds the bag brings the tag back. The receipt repeats which tag to give back | 🤖 auto (`door.spec.js`, `checkin.test.js`) |
| C9 | One bag at a time: scan its tag, then type its weight and press Enter | after the scan the cursor is in that bag's weight; after Enter the scanner is ready for the next bag. There is no Save button: leaving the box also saves. A tag read while the cursor is in a weight box is taken as a tag, never as a weight | 🤖 auto (`door.spec.js`, desktop and phone) |
| C9b | A bag over the airline's kg | the row turns red, "✗ Over the airline’s limit (max X kg) — Repack required"; the cursor stays in that box; Finish names the bag | 🤖 auto (`door.spec.js`) |
| C10 | Scan: a wrong or duplicate tag | the exact reason (Invalid format / Duplicate / Wrong flight …) and a Problem scan on Backend → Tags | ✅ run (guide C4) |
| C10b | **2 · Give the boarding pass** (right after the ID) → scan another traveler's pass | "This is not <name>'s boarding pass. Check the name on it and scan the right one." Until the right one is scanned the Bags card says "Opens when the boarding pass is given." | 🤖 auto (`airline-docs.spec.js`) |
| C10c | …the right pass (scan, or **Manual entry** and type its number) | "✓ <no> given to <name> at …" and the Bags card opens. The receipt lists it. A traveler the airline gave no pass: the card says so and the bags are open at once | 🤖 auto |
| C11 | **Complete check-in** → **Hand bags to Transport** | receipt `RCPT-ASG-…` → "2 bag(s) handed to Transport." | ✅ run |
| C12 | **Traveler not at residence** (after **Arrived**) | Screen shows **"Traveler absent — The traveler was asked to tell us when they are back. You can also visit again yourself."** with **Visit again**; exception **Traveler Absent · Medium** is raised ("<name> was not at the residence.") | ✅ run |
| C13 | Exceptions tab | lists the Traveler Absent exception for your area, with raised-by and time | ✅ run |
| C14 | Handover tab | shift summary (pilgrims checked in, bags, kg, overweight events, open exceptions, trucks loaded, bags awaiting truck) + notes + next-shift person | ✅ run (opens; counts 0 on an unused shift) |
| C15 | **All areas.** With open collections in more than one area, `CHK-001` sees them all: the Assignments subtitle reads "All areas · N flights · …" | | ✅ run (browser test); area isolation 🤖 unit tests |

---

## 4 · Transport Manager (`/transport/`, `TM-001`)

**Owns:** dispatching trucks to **buildings**, loading them, driving the collection trip, the warehouse →
airport run (seal), the drivers and trucks. **May set bag status:** Loaded to Collection Truck · In Transit to
Airport. **Menu:** Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports.

| # | Do | You should see | |
| --- | --- | --- | --- |
| X1 | Dispatch → tick both buildings → **Send truck to selected** | stops read **Verified** → "Truck on its way to 2 building(s)." | ✅ run (flow step 9) |
| X2 | A building that Check-in has marked **absent/rescheduled** | cannot be ticked (Blocked) | ✅ run — before: the building is ticked-able ("Checking in"); after Check-in's **Traveler not at residence** (assignment → `Traveler Absent`) it is **no longer offered** on Dispatch (4 other buildings remain), and forcing it through the service is refused: `STOP_BLOCKED — Nobody is expecting a truck at Al Hidaya — the collection was cancelled or rescheduled.` |
| X3 | Collection trip → per building type the counted number (the box starts empty) → **Confirm count & load** | "2 bag(s) loaded." Mismatch with Check-in's hand-over log → **Count Mismatch**, blocks that stop only | ✅ run (flow step 14, guide C5) |
| X3b | Several travelers in one hotel (spelled a little differently), only some handed over → send the truck → type the total | Dispatch shows **one** building, "5 travelers", "6 of 10 bag(s) handed over"; the trip has **one** card and one count box, and names whose bags are in the pile and who is still with check-in. A wrong total loads nothing | 🤖 auto (`building-truck-stop.spec.js`, `addressVisit.test.js`) |
| X3c | …Check-in hands over another traveler **before** the truck leaves | the same card asks again: "Handed over since: 2 bag(s)". Count the new bags only | 🤖 auto |
| X3d | …**Depart** while someone in the building is not finished | Ops gets one **Pickup Skipped** saying how many bags stayed; the building is back on Dispatch at once ("0 of 2 bag(s) handed over · 8 already collected") for another truck | 🤖 auto |
| X3e | Dispatch, with the collector on the way | the building reads **Send now**, "Ready 12:43 · drive 30 min · send 11:58–12:03". Sent then, the truck is there 10–15 min before loading. Nobody has set off yet → "Ready about … (estimate)" and never more than **Get ready** | 🤖 auto (`truck-timing.spec.js`, `truckTiming.test.js`) |
| X3f | Check-in is slower, or a traveler is absent | the ready time and the send time move by themselves | 🤖 auto (`truckTiming.test.js`) |
| X3g | Trip → each building | no Truck arrived button and no truck scan here: Check-in confirms the truck at the building (C2e) and the building shows **Arrived** and **Confirmed by Check-in · name**, and the trip reads **Arrived at building** instead of Dispatched until it is loaded. After a reroute to another truck it reads Dispatched again until that truck is scanned. The count box works with or without it | 🤖 auto (`truck-arrival.spec.js`, `truckTiming.test.js`) |
| X3h | Send a truck whose bags have not been received at the warehouse yet | refused: the truck is still full | 🤖 auto (`truckTiming.test.js`) |
| X3i | Dispatch: read the suggestion on a building, tap **Send TRK-00x** | the smallest free truck that takes every bag, never the same truck for two buildings at once. None in time → "No truck left for 12:19: TRK-002 is free about 13:15." | 🤖 auto (`truck-choice.spec.js`, `truckChoice.test.js`) |
| X3j | A hotel with more bags than one truck holds (add a truck with a small number of bags to try it) | "10 bags do not fit on one truck. Suggested: TRK-001 … + TRK-002 …". After the first is sent the hotel stays on the list with the rest. On the trip the card names the travelers whose bags go on this truck; the count is for them only | 🤖 auto (`truck-choice.spec.js`, `truckChoice.test.js`) |
| X3k | A hotel with more than 50 bags → send a truck → load 50 | No truck takes more than 50, whatever its size. Before sending: Transport's bell says "… needs more than one truck"; after sending: "Send another truck to …" and "Do this next" says the same. When 50 are on board, **Ops and Transport** each get "TRK-00x is full (50 bags): send another truck to <area>" with the buildings still waiting. The rest stays on Dispatch; sending the second truck marks the address message read | 🤖 auto (`truck-limit.spec.js`, `truckLimit.test.js`) |
| X3k | Tick several buildings | the truck is chosen for all of them, the hint shows the visiting order and times. Too many bags for the truck → the button is disabled and says why. Bags that would wait more than 15 min longer → "A second truck is better there." | 🤖 auto (`truck-choice.spec.js`, `truckChoice.test.js`) |
| X3l | Trucks → **New truck** with 0, a minus or a decimal number of bags; reroute a loaded trip to a truck smaller than its load | refused | 🤖 auto (`truckChoice.test.js`) |
| X4 | Collection trip → **Leave behind** on a building | reason empty → "Say why this building is being left behind."; with a reason → "Building left behind — Ops notified." and a **Pickup Skipped · Medium** ("TRK-002 left Dar Al Salam (Aziziyah) without its bags: Nobody at the door") — raised **at that moment**, not at departure. Depart stays disabled ("Load at least one building before departing.") until one building is loaded; after Depart the skipped stop stays **Skipped** | ✅ run |
| X5 | **Depart for warehouse** → **Arrived at warehouse** | "Trip complete — 4 bag(s) from 2 building(s)"; driver and truck back to Available | ✅ run |
| X6 | Drivers → **New driver** (name, phone, licence) | "Test Driver added as DRV-004." | ✅ run |
| X7 | Driver row → **Set off duty** / **Set available** | "Test Driver is now Off duty." / "…is now Available." | ✅ run |
| X8 | Trucks → **New truck** (plate, capacity) | "TRK-004 added." | ✅ run |
| X8b | Trucks → **Change size** on a truck → a new number of bags → **Save** | "TRK-003 now holds 45 bags." Dispatch uses it at once. Refused: empty, 0, a decimal, or fewer bags than are on the truck now | 🤖 auto (`truck-choice.spec.js`, `truckChoice.test.js`) |
| X9 | A driver or truck that is **Busy on a trip** cannot be set Off duty — reroute first | refused | ✅ run — the screen does not even offer **Set off duty** for a Busy row (it says "On an active trip"); asked through the service: `BUSY — Hamza Qureshi is on an active trip — reroute the trip first.` / `BUSY — TRK-001 is on an active trip — reroute the trip first.` |
| X10 | Active trip → **Reroute** with no new driver/truck chosen | "Choose a different driver or truck to reroute to." Reason empty → "A reason is required." | ✅ run |
| X11 | Reroute with a reason | "Trip rerouted." A replaced **truck** goes **Off duty** (new one Busy); a replaced **driver** goes back to **Available** (new one Busy) | ✅ run |
| X12 | Window board | one row per area: pending pickups, flight priority, and the same word Ops → Areas shows (*On time / At risk / Behind / Will miss cut-off*) with why. Dispatch's area rows show the word only when it is not On time. No Red / Amber / On schedule | 🤖 auto (`forecast.spec.js`, `forecastBoard.test.js`) |
| X13 | Reports | collection trips sent / arrived, bags to the warehouse, avg. drive to the warehouse (min), trucks or drivers changed (airport trucks too), airport runs, bags to the airport. A truck counts when it arrived, not when it was sent | ✅ run |
| X13b | Reports → **Trucks on time** | each arrival is **On time** (0–15 min before loading), **Too early**, **Late** ("Bags waited 18 min") or **Not recorded** (Check-in never scanned the truck); the percentages leave out the last kind | 🤖 auto (`truck-report.spec.js`, `truckTimes.test.js`) |
| X13c | Reports → **Real times**, after 10 trips to one area in 24 h | "Measured"; Dispatch then says "drive 40 min (measured)". With fewer: "N more needed" and the setting is used | 🤖 auto (`truck-report.spec.js`, `truckTimes.test.js`) |
| X14 | Dispatch → Airport runs → **Dispatch airport truck**, with bags received and **none screened** (flow step 17) | row reads "4 bag(s) waiting for the airport — 4 to screen, 0 screened"; "Airport truck dispatched to the warehouse." With no bags at the warehouse there is no airport row | ✅ run |
| X14b | Dispatch → Airport runs **while the collection truck is still on the road** | "Screening starts about 12:11 · 2 bag(s) · send the airport truck 11:56–12:01" and **Send now**; it can be dispatched before any bag is received | 🤖 auto (`truck-timing.spec.js`, `truckTiming.test.js`) |
| X14c | The first airport truck has left the warehouse and more bags are waiting | a second airport truck can be sent. While the first is still at the warehouse it cannot | 🤖 auto (`truckTiming.test.js`) |
| X15 | Airport trips → open the run before and after the warehouse issues the voucher → **Depart** | before: "Waiting for the transport voucher", no **Depart** button. After: "TRV-… is on the road — 4 bag(s) in transit." There is no Arrived button: the Coordinator's scan (A1b) turns the trip to **Arrived** | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| X15b | Dispatch → Airport runs → **Reroute** a truck that has left → another truck, its seal, a reason | "Trip rerouted. The airport has been told." The voucher stays valid; the trip page shows "Changed on the road to truck TRK-003: …" and asks for the paper to be corrected by hand | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| X16 | One truck, buildings in two different areas | not allowed — every stop on one truck is in the same area | 🤖 auto |

**Notified:** "Pickup verified — <building>" · "N bag(s) ready at <building>" · "Airport truck can go to …" ·
"TRK-001 loaded for the airport" · "TRK-001 emptied at JED".

---

## 5 · Warehouse Manager (`/warehouse-staff/`)

**Owns:** receiving a truck (**one truck scan, no per-bag scan**), screening, loading the airport truck (**truck scan + typed
count, no bag scan**), the holding rack for cancelled flights. **May set bag status:** Received at Warehouse ·
Screened · Loaded to Airport Truck. **Menu:** Monitor · Upcoming · Receiving · Screening · Loading · Holding ·
Exceptions. **Needs:** flow step 15.

| # | Do | You should see | |
| --- | --- | --- | --- |
| W1 | Upcoming | the inbound collection trip, most urgent flight first | ✅ run |
| W1b | Upcoming, with a truck on the road | "Due about 12:01 · screening about 12:11" | 🤖 auto (`truck-timing.spec.js`, `truckTiming.test.js`) |
| W2 | Receiving → **Start receiving** → Manual entry `TRK-001` (the id or the plate) | after the scan **every bag on the truck is listed** (airline tag, traveler, flight, weight) | ✅ run |
| W3 | Scan something that is not the truck | refused | 🤖 auto (`warehouseService` tests) |
| W4 | **Receive the bags** | "4 bag(s) received." and the 2-hour clock starts (amber 90 min, red 120 min) | ✅ run |
| W5 | A bag that is no longer on the truck / an empty truck | High **Count Mismatch** naming it; receipt **blocked** | ✅ run, with one artificial step: a bag was set to `Held – Cancelled Flight` by editing the saved copy (it stands in for a bag moved off the truck after loading). The list says "1 can't be received"; **Receive the bags** → "1 of the 4 bag(s) on TRK-001 cannot be received: RBL-D-000004 (Held – Cancelled Flight). Sort them out before receiving."; a High Count Mismatch is open, no bag moved, the trip stays Arrived. With all 4 bags moved off: "4 of the 4 bag(s) … cannot be received", same block. |
| W5b | Screening → **Start screening N bag(s)** | the start time is saved; bags stay `Received at Warehouse` until **Mark screened** | 🤖 auto (`truck-timing.spec.js`, `truckTiming.test.js`) |
| W5c | Screening → type the last 4 digits in **Find a bag** → **Problem found** on its row (a shield icon on a phone) → **Add item**, scan the bag's tag when asked (another bag's tag is refused) → a second **Add item** needs no scan (the first item with a photo) → **Mark screened** the others → each item **Removed** → **Clear bag** | the bag is under **Set aside**, cannot be ticked or loaded, and "0 of 2 removed" counts up; **Clear bag** works only at 2 of 2; then it is on Loading. **Removed** with no witness, or with your own name, is refused; the photo shows on the record and opens larger on a click; **Add photo** works after removal | 🤖 auto (`prohibited-items.spec.js`, `securityCheck.test.js`) |
| W5d | Monitor (or Screening) → **Record prohibited item** → scan a tag no bag has, then the bag's tag → type, quantity, a photo → **Save item**. Again with **The tag cannot be scanned** → last 4 digits → **Use this bag** | the first scan is refused with the reason; the right one opens the item form with the bag on top; saving sets the bag aside and you land on its page. The second way is logged as "number typed, not scanned" | 🤖 auto (`prohibited-items.spec.js`, `securityCheck.test.js`) |
| W5d | The same with a dangerous item (Weapon) | "Dangerous item. Do not handle it yourself."; only **Handed to the authorities** is offered (officer + reference); Ops gets an alert, **no exception** is raised; once it is removed **Clear bag** works at once, without Ops | 🤖 auto (`prohibited-items.spec.js`, `securityCheck.test.js`) |
| W5e | **Prohibited items** → type part of a tag → **Give back** with no ID tick, then with it → **Download CSV** | one record left; "Check the ID of the person who takes the item."; then "Given back to …"; the CSV holds the records shown | 🤖 auto (`prohibited-items.spec.js`, `securityCheck.test.js`) |
| W5f | A set-aside bag → ⋯ → **Refuse bag** → a reason, first without a place, then with one | "Record where the bag is kept."; then "… is refused and will not travel."; the bag is under **Prohibited items → Refused bags here** and on no other list. If it was on a truck that has not left, it is taken off | 🤖 auto (`refused-bags.spec.js`, `refusedBags.test.js`) |
| W5f2 | Read the **Refuse bag** box, and the red box on a bag with a dangerous item | the refuse box says who gets an alert and "Nobody has to approve it."; the red box says "Ops gets an alert, but nothing waits for Ops: once the item is removed, clear the bag yourself." | 🤖 auto for the red box (`prohibited-items.spec.js`); the refuse box ✅ run |
| W5g | Open the refused bag → **Return to traveler** without the ID tick, then with it. Another one → **Handed to the authorities** | "Traveler ID check and signature are required."; then "Taken by …". With a dangerous item the bag goes back only after the item was handed to the authorities; Ops is not asked | 🤖 auto (`refused-bags.spec.js`, `refusedBags.test.js`) |
| W5h | A bag set aside with 30 minutes or less until the last truck | an amber "19 min left" chip, red "Too late for the last truck" after it; Ops gets **one** message (the Warehouse app must be open; it looks every 15 seconds) | 🤖 auto (`refused-bags.spec.js`, `refusedBags.test.js`) |
| W6 | Screening → **Select all** per flight → **Mark screened** | 4 bags Screened; cancelled-flight bags are excluded; with an airport truck there the page says "Airport truck TRK-001 is at the screening area." | ✅ run |
| W7 | Loading with no airport truck | **no request button** — "No airport truck here yet. Transport sends one to the screening area — there is nothing to request." | ✅ run |
| W8 | Loading → scan the airport truck's QR (`TRK-002`, manual entry) → tick the screened bags → type the count → **Load the picked bags** | all picked bags Loaded to Airport Truck in one step, no bag scanned; a wrong truck code is refused; a wrong count loads nothing, raises a Count Mismatch and opens **Find the difference**: a checklist (no scanner) — tick the bags really on the truck, the number ticked must equal the typed count, **Load the ticked bags** loads those and leaves the rest Screened | 🤖 auto (units + `tests/e2e/find-the-difference.spec.js`) |
| W8z | More than 50 screened bags of one flight → Loading → tick the flight | Only what fits is ticked (50 in all) and the hint says how many wait for the next truck. Picking more by hand disables the button. At 50 on board, **Ops and Transport** get "Airport truck … is full (50 bags): another one is needed" | 🤖 auto (`truck-limit.spec.js`, `truckLimit.test.js`) |
| W9 | **Issue transport voucher** → first without a seal, then without the ID tick, then with both → **Print voucher** | "Type the seal number fitted to the truck door."; "Check the driver's ID."; then "Transport voucher TRV-… issued." Transport **and** the Airport Coordinator are told. The paper is the Rabel form in Arabic and English, two copies: truck and its size, driver, flight with departure and destination, seal, pieces, signature boxes; every airline tag is on the next sheet; no traveler name. With bags still waiting it first asks "Close the load and leave N bag(s) behind?" | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| W9b | ⋯ → **Cancel voucher** with a reason → a bag's ⋯ → **Take off the truck** → issue again | the load is open; the bag is `Screened` again; the old seal number is refused; the new voucher ends in `-2`; the old one is still listed and prints with CANCELLED across it | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| W9c | Transport reroutes the truck run before it leaves | another **driver**: the voucher is cancelled, issue a new one with the same seal. Another **truck**: scan it, count every bag again, new seal | 🤖 auto (`transportVoucher.test.js`) |
| W9d | Loading → **All transport vouchers** → type an airline tag, choose a state, **Print**, **Download CSV** | the vouchers that carried that tag, cancelled ones too, and where the bag is now; the CSV holds what is shown. The same page is in Transport → Airport trips and Ops → Reports | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| W10 | Cancel a flight whose bags are already at the warehouse → Holding | "Cancelled flights only · 0 stored · 2 to move in". **Select all → Move to holding** with the rack empty: "Record which rack the bags are stored on."; rack `R-04`: "2 bag(s) moved to holding." (the bags leave Screening/Loading) | ✅ run |
| W10b | **Return to traveler** | nothing ticked, or ID ticked without a signature: "Traveler ID check and signature are required."; both: "Bag returned to the traveler." (status `Returned to Traveler`) | ✅ run |
| W11 | ~~Warehouse isolation (`WM-002`)~~ — `WM-002` is Disabled; the one manager sees TRK-001 "At the gate" | | retired |
| W12 | Exceptions | read-only list — the Warehouse Manager raises by working, **only Ops resolves** | 📖 code |

---

## 6 · Airport Coordinator (`/airport-coordinator/`)

**Owns:** seal check, offload count, SGS signature. **May set bag status:** Received at Airport · Handed to
Airport Authority. **Menu:** Dashboard · Incoming trucks · Seal check · Offload · SGS signature · Exceptions · Handover. **Needs:** flow step 21.

| # | Do | You should see | |
| --- | --- | --- | --- |
| A1 | ~~Airport isolation (`APC-002`, MED)~~ — `APC-002` is Disabled; `APC-001` Seal check shows "1 truck(s) waiting to be opened" for the truck at the **JED** gate | | retired |
| A1b | Incoming trucks → **Truck arrived: scan TRK-002** → scan or type the truck's QR | the trip goes **En route → Arrived**, Transport is told, the Seal check opens. Another truck's code → "That is not TRK-002's QR code", nothing changes | 🤖 auto (`transport-voucher.spec.js`, `airportService.test.js`) |
| A2 | Seal check → type `SEAL-4471` → **Record the seal check** | "Seal SEAL-4471 matches — start the offload." | ✅ run |
| A3 | Seal check → a **different** seal | High **Seal Broken** exception, trip flagged, Ops told. The offload is **not** blocked, but the flight cannot close while it is open | ✅ run (guide C6) |
| A3b | Incoming trucks and Seal check, before the seal is typed | the Transport voucher number, its state and the bags per flight, but **no seal number** and no **Print** | 🤖 auto (`transport-voucher.spec.js`) |
| A3c | After the offload: the truck's page, and Offload → **Received in the last 24 hours** | "Received 3 of 3", or "Received 2 of 3" in red when a bag is reported missing. The exceptions name the Transport voucher | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| A3d | Incoming trucks → **All transport vouchers**, before the seal check | "seal shown after the seal check", no **Print**, no seal in the CSV, and a search for the seal finds nothing | 🤖 auto (`transport-voucher.spec.js`, `transportVoucher.test.js`) |
| A4 | Offload → **Offload this truck** → type the count → **Receive the bags at the airport** | all bags Received at Airport, no bag scanned; a wrong count receives nothing, raises a High Count Mismatch and opens **Find the difference**: a checklist (no scanner) — tick what came off (the number must equal the typed count) → **Report N missing and receive M** → confirm: the ticked bags are Received at Airport, the others stay In Transit to Airport and Ops is told which tags are missing | 🤖 auto (units + `tests/e2e/find-the-difference.spec.js`) |
| A5 | **SGS signature** → **Open the voucher** → officer's name → the officer signs in the box → **Sign for 4 bag(s)** (the button stays off until there is a name and a signature) | "SGS signed for 4 bag(s)." All bags of the truck, both flights, are Handed to Airport Authority. The page, the vouchers list and the printed voucher show **Signed by SGS** with name, time and signature | 🤖 auto (`airportService.test.js`, `find-the-difference.spec.js`) |
| A6 | Before signing: **SGS refuses it** on a bag → reason → **Leave it out**, then sign for the rest | the row reads "Refused: <reason>"; the other bags are signed for; the refused bag **stays with Check In**, a High **Count Mismatch** names it and Ops is told. The flight cannot close while it is open | 🤖 auto (`airportService.test.js`, `find-the-difference.spec.js`) |
| A6b | The refused bag → type what you checked → **SGS takes it now** → sign again (there is no scanner on this page) | with the note empty nothing happens; with a note the bag goes back to the list and is signed for on the same voucher; Ops is told the exception can be resolved | 🤖 auto (`airportService.test.js`) |
| A7 | Add a **photo of the signed paper** before signing | "Photo ready."; the photo is kept with the signature and shown on screen, not on the printout | 🤖 auto (`airportService.test.js`) |
| A8 | ~~Voucher with a short count~~ — SGS issues no voucher any more; a bag they do not take is A6 | | retired |
| A9 | Cancelled flight's bags already at the airport → **Hold the selected bags** | racked at the airport | ✅ run — after Ops cancels GA 981 with 2 bags received, Offload shows **Cancelled flights at the airport**; nothing selected → "Select the bags to hold."; no rack → "Record where the bags are being held."; rack "Bay A rack 12" → "2 bag(s) held." and both become `Held – Cancelled Flight` with that rack |
| A10 | **Send the empty truck back** | trip closes, "TRK-001 emptied at JED" to Transport | ✅ run — toast "Transport has been asked to collect the empty truck."; Transport gets "TRK-001 emptied at JED". Note: the trip itself **stays Arrived** (it does not close here) and the button stays on screen, so it can be pressed again |

---

## 7 · Window Monitor (`/window-monitor/`, `MON-001`) — read-only

**Owns:** nothing but looking, and one write: **Raise to Ops**. **Menu:** none — one board.

| # | Do | You should see | |
| --- | --- | --- | --- |
| M1 | Sign in | "Board open." — **12-hour window** board: flights to watch, bags still to move, "updated live"; **Past cut-off, not finished** on top when a flight's cut-off has passed with bags still to move; each flight says *On time / At risk / Behind / Will miss cut-off* (with why) and has its window bar; a line names the flights **waiting for a real cut-off**; **COLLECTION AREAS**, **RIGHT NOW** | ✅ run · 🤖 auto (`forecast.spec.js`) |
| M2 | Buttons | only **Full screen** and **Raise to Ops** | ✅ run |
| M3 | **Raise to Ops** → write a message → **Send to Ops** | "Ops has been notified." Ops sees it in Notifications | ✅ run |
| M4 | Look for anything that changes data (a bag, a flight, a trip) | none exists; the preset holds only `ops:notify` | 🤖 auto (`rbac` / `monitorService` tests) |
| M5 | Board numbers match the Ops consoles (same flights, same counts) | the wall composes the same read models as the consoles | 🤖 auto |

---

## 8 · Ops Manager (`/operations-manager/`, `OPS-001`)

**Owns:** flights (cut-offs, cancel, rebook, close), areas, staff accounts, **working every
exception**, reports, closure. **Menu:** Flights · Forecast · Exceptions · Areas · Staff · Reports · Closure.

| # | Do | You should see | |
| --- | --- | --- | --- |
| O0 | Flights: the four tiles **Delayed · On time · Completed · Cancelled** and the groups under them | each flight is in one group: *Will miss cut-off* / *Behind* (Delayed, listed first, never folded), *On time* (with the stage, or "Not started · opens in …"), *Ready to close* / *Closed* / *No bags* (Completed), *Cancelled*. A tile shows only its group, tapped again shows all. Completed and Cancelled start folded unless something is left to do (ready to close, held bags). **Do this next** names a delayed flight first, then a flight ready to close. A flight moves group by itself when its bags catch up or time passes | 🤖 auto (`ops-flight-groups.spec.js`, `flightGroups.test.js`) |
| O0b | **Forecast** | tiles *Will miss cut-off · Behind · At risk · On time* (tap = only those); **Past cut-off, not finished** (red, ranked first) · **Next 24 hours** · **Cut-off to confirm** (imported flights with a provisional cut-off more than 24 h away, each with **Edit cut-off**) · "N more flight(s) after the next 24 hours". An at-risk flight says why ("3 visit(s) left need about 1 h 30 min; residence collection closes in 30 min"); the window bar marks *now*. No airport-run amber while a truck drives | 🤖 auto (`forecast.spec.js`, `forecastBoard.test.js`) |
| O0c | **Areas** and **Reports** | the same words as the Forecast: each area card says *On time / At risk / Behind / Will miss cut-off* for the worst of its open flights, and why ("SV 1821: 2 bag(s) not at the airport by cut-off − 30 min"); the Reports flight table's *State* column says the same per flight. No Red / Amber / On schedule | 🤖 auto (`forecast.spec.js`, `forecastBoard.test.js`) |
| O0e | Flights → **Departure update** → choose a day → **Add** a missing destination, **Add note** (duty manager, remark) → **Print** · **Download CSV** | every flight of that day by departure time: vouchers with "n of m bags", passengers checked in, collection hours, hotels, state; a cancelled flight stays, marked Cancelled; the paper is A4 landscape with the same data and all hotels | 🤖 auto (`departure-update.spec.js`, `departureUpdate.test.js`) |
| O0e2 | Flights → a flight → **Bags & details** → **Print flight manifest** · **Manifest CSV** | the same manifest as Backend's (B11b). A cancelled flight has none | 🤖 auto (`flight-manifest.spec.js`) |
| O0e3 | Departure update → **Team schedule** → choose a collection day → **Print team schedule** · **Print N information sheets** | one group per flight and building with collection time, location, passengers and the warehouse; leader and mobile are empty boxes; **Check-in staff** are the people you assigned (empty on paper when nobody). A flight at 02:00 is on the day before. The information sheet has one page per flight: hotels, drivers with mobile and truck, duty manager, remark, lines to write on | 🤖 auto (`team-sheets.spec.js`, `teamSheets.test.js`) |
| O0e4 | Flights → a flight's ⋯ → **Print information sheet** | that flight's page only; a cancelled flight has none | 🤖 auto (`team-sheets.spec.js`) |
| O0d | Flights → **Import flight schedule** → the airline's schedule (`flight, flight_date, departure_time, baggage_cutoff_time, airport, destination`) | "Flight schedule: N new, N updated." The flights appear with their cut-off; pilgrims already uploaded are linked ("N waiting pilgrim(s) linked"); Backend is told. A bad line (airline with no policy, past date, time not HH:MM, a line twice, unknown airport) refuses the **whole** file and names the line. Uploading again updates the cut-offs; cancelled and completed flights are left alone | 🤖 auto (`flightService.test.js`, `repeat-flights.spec.js`); by hand: `docs/test-data/flight-schedule/` (§0) |
| O0f | Flights, after an airline sent its schedule through the portal (AL3) | **Do this next**: "SV sent a flight schedule: accept or refuse it" and a card **Schedules from airlines** (airline, sent, lines, "1 new, 0 changed"). **Review** shows the lines; **Accept and import** → "Schedule from SV accepted: 1 new, 0 updated." and the flight appears; **Refuse** with an empty reason → "Say why the schedule is refused: the airline sees it." | ✅ run (`airline-portal.spec.js`); Refuse 🤖 auto (`airlinePortal.test.js`) |
| O0g | Flights → **Airline uploads** (shown once an airline has sent something) | everything the airlines sent, newest first: status, result, and **N line(s) refused** with why | ✅ run (`airline-portal.spec.js`) |
| O0h | Flights → **Airline messages**, the red chip on a flight card, or a card's ⋯ → **Message the airline** | the same conversation Backend sees, one per flight. Reading it leaves Backend's copy new; an **answer** from either clears it for both | ✅ run (`airline-portal.spec.js`) |
| O0e | The bell, when an import names a flight that is not in the schedule | "Flight not in the schedule: <flight>", once | 🤖 auto; by hand: `docs/test-data/flight-schedule/` (§0) |
| O1 | Flights → ⋯ → **Edit** → set the cut-off (Riyadh time) | "Saved."; the flight's priority re-ranks; collections left outside the new window are reported | ✅ run (flow step 3) |
| O1b | Areas → ⋯ → **Edit** → truck minutes (whole numbers, 0–300) | saved; Dispatch uses them at once. Empty = the usual time | 🤖 auto (`truck-timing.spec.js`, `truckTiming.test.js`) |
| O1c | Areas, when a drive is already measured → enter another number | Areas shows "40 min (measured)"; the new number counts at once until 10 newer trips | 🤖 auto (`truck-report.spec.js`, `truckTimes.test.js`) |
| O2 | Exceptions | everything raised by every role. After a Check-in absence: **Traveler Absent · EXC-000001 · Medium · Open · "Dewi Lestari was not at the residence."**, raised by the Check-in user | ✅ run |
| O2b | The bell | "Airline documents received: <flight>" when Backend imports the airline's documents file (a warning when late; "Airline documents short" when some are still missing — Backend gets that one too); "No airline documents yet: <flight>" once, to Ops **and Backend** (and the airline), when nothing came 48 h before a confirmed cut-off | 🤖 auto (`airlineDocs.test.js`) |
| O2c | The bell, 36 h before the cut-off, documents still not complete | "Call the airline: <flight> documents N h overdue" (a warning; the airline gets its own message, AL12). From 24 h, Forecast shows the flight **At risk**: "airline documents missing: N boarding pass(es), N tag(s)" | 🤖 auto (`airlineDocsTimeline.test.js`) |
| O3 | Exception → **Assign** | "Assigned." | ✅ run |
| O4 | **Resolve** with an empty text | "Record how this was resolved." | ✅ run |
| O5 | **Resolve** with text → (Show resolved & closed) **Close** → **Reopen** (needs a reason) | "Resolved." → "Closed." → "Reopened." | ✅ run |
| O6 | Other roles try to resolve | they cannot — they can read and raise only | ✅ run — Check-in lists the exceptions of its area and Warehouse its warehouse with **no buttons** (Warehouse says "the Operations Manager resolves them"); Airport's list has only **Export CSV**; Ops has **Resolve** on every open row. Through the service, Check-in, Warehouse, Airport, Transport, Backend and Window Monitor are each refused `assign`, `escalate` and `resolve`: `FORBIDDEN — <role> is not allowed to exception:resolve` |
| O7 | Closure: a flight with an open High/Critical exception | **Close flight** is disabled; the checklist reads "1 High/Critical exception(s) are still open." | ✅ run (guide C6) |
| O10 | Staff → **New account** — role list | **Backend Team (BE-), Check-in Staff (CHK-), Warehouse Manager (WM-), Window Monitor (MON-)** only. Not Transport, Ops or Admin | ✅ run |
| O11 | Create a Check-in account | "Test Collector created as CHK-004 (PIN 1234)." Needs an area | ✅ run |
| O11b | Flights → a flight's **⋯ → Assign check-in staff** (also a button on **Areas**) | one row per residence with its travelers and bags, who goes, progress; not assigned first. With one Check-in account the page says there is nobody else to choose | 🤖 auto (`assign-checkin.spec.js`) |
| O11c | Tick a residence → **Assign 1 residence** → choose a person → **Assign to …** | the name is on the row; that person gets one message. Someone who works in another area cannot be chosen. A warning appears when the work may not fit before collection closes | 🤖 auto (`checkinAssign.test.js`, `assign-checkin.spec.js`) |
| O11d | Row ⋯ → **Change person** / **Remove assignment** | the person who loses it is told; after Remove anyone in the area can go. A visit that has started is not changed, and is named | 🤖 auto (`checkinAssign.test.js`) |
| O11e | Backend verifies another traveler of the same flight and building | joins the same person; when two people share the building the traveler shows **Not assigned** | 🤖 auto (`checkinAssign.test.js`) |
| O11f | The person is **on the way**: row ⋯ → **Change person** → someone else | the button says "Say why first" until a reason is typed. Then the visit is **To visit** again, the first person gets "Do not go to …" with the reason, the traveler "Another collector will come". At the door it cannot be changed | 🤖 auto (`checkinAssign.test.js`, `assign-checkin.spec.js`) |
| O11g | Give one person more visits than fit before collection closes, then share them out | the flight turns **At risk** (Forecast, and Backend → Check-in names the person), and Dispatch shows a later *Ready* time for the buildings; after sharing out both go back | 🤖 auto (`checkinAssign.test.js`, `truckTiming.test.js`) |
| O11g | Staff → move or disable someone who still has residences | a warning first: "… still has N residence(s): …". Moving can be cancelled. Afterwards those residences show **Not assigned** | 🤖 auto (`checkinAssign.test.js`, `assign-checkin.spec.js`) |
| O11h | Flights, collection open, two Check-in accounts, a residence with nobody | **Do this next**: "SV 1821: N residences not assigned" → **Assign staff** | 🤖 auto (`assign-checkin.spec.js`) |
| O12 | Row ⋯ → **Disable account**; empty reason | "A reason is required to disable an account." | ✅ run |
| O13 | Disable with a reason | "Account disabled." Signing in as it: **"Account disabled: End of test."** | ✅ run |
| O14 | Row ⋯ → **Reset PIN** | "PIN reset to 1234." (always 1234 — there is no screen to choose one); audit `staff.reset_pin` names the account and the actor, never the PIN | ✅ run |
| O15 | Flights → card ⋯ → **Cancel flight** → reason → **Cancel flight** → type the flight code in the confirm box | The confirm button stays disabled until the code is typed exactly (`GA 981`; `GA 98` is not enough). Empty reason → "Record why the flight was cancelled." Then "GA 981 cancelled — 0 collection(s) called off, 2 bag(s) to move to holding, 1 traveler(s) notified." Notified: Backend, Check-in, Transport, Warehouse, Airport, Window Monitor, Ops, and the traveler. The card moves to the **Cancelled** group (the Cancelled tile counts it) | ✅ run |
| O16 | **Cancelled** tile (or group) → **Rebook N held bag(s)** | The target list shows **Same airline (GA)** flights first (default) and **Different airline — new tags come from that airline** separately; choosing another airline shows a warning | ✅ run (was Finding F4, fixed) |
| O16b | **Rebook selected** | "2 bag(s) rebooked. Backend has been asked for new tags." Status `Rebooked` | ✅ run |
| O16c | Backend → Tags → **Rebooked bags — new tag needed** → **Issue new tag(s)** | "2 rebooked bag(s) re-tagged." New airline tags for the new flight, taken from its documents file (none on file → the bags wait and the flight is flagged); bags `Tag Assigned`; the Warehouse Manager is told | ✅ run (was Finding F2, fixed) |
| O16d | Warehouse → Holding → **Release back to the line** | "<airline tag> is back on the line at “Screened”." (the stage the bag was held from) | ✅ run |
| O17g | Reports → **Flight summary** (or a flight's ⋯ → **Flight summary**) → choose a day, search a driver or truck → open a flight | per flight: bags, where they are, trucks, drivers, state. One flight: eight movement lines that add up to its bags, both truck journeys with driver, phone and times, and a bag list naming who carried each bag. Missing bags are red | 🤖 auto (`flight-summary.spec.js`, `flightSummary.test.js`) |
| O17h | The same two pages → **Print** · **Download CSV** | the list prints and saves the flights shown. One flight prints its movement and trucks, and the bags only when **Include the bag list when printing** is ticked; its CSV has one line per bag. No driver phone number on paper or in the files | 🤖 auto (the same) |
| O17i | **Reports**: note *Right now*, then press **Today**, **Yesterday**, **Last 7 days**, **All** | only *What was done* and *Flights of this period* change; *Right now* stays the same. The places under it add up to *bags still to deliver*. Each number opens the page behind it | 🤖 auto (`reports.spec.js`, `opsOverview.test.js`) |
| O17j | Rebook a held bag to another flight, load that flight's other bags, then **Closure** | the flight cannot close: "1 bag(s) are not accounted for", until the rebooked bag has its new tag and is on the aircraft | 🤖 auto (`flightService.test.js`) |
| O17k | Reports → choose a period → **Print** | one A4 page (more with many flights): the numbers of the moment you pressed, the chosen period and its flights | 🤖 auto (`reports.spec.js`) |
| O17 | Reports → **Download** → **Bags / Problems / Scans** (Scans holds the chosen period, the others everything) | Three downloads `check-in-<kind>-<date-time>.csv`. Bags: `bag_id,airline_tag_no,status,traveler,nusuk_id,flight,flight_date,flight_status,area,weight_kg,extra,checked_in_at,received_at_warehouse_at,screened_at,received_at_airport_at,loaded_on_aircraft_at,updated_at`. Exceptions: `id,type,severity,status,raised_at,raised_by,owner,bag_id,flight_id,area_id,value,notes,resolution,resolved_at,closed_at`. Scans: `id,at,step,method,symbology,result,raw_value,user_id,bag_id,flight_id,device_id`. Row counts matched the data (4 bags, 2 exceptions, 17 scans); no PIN or secret in any file | ✅ run |
| O17b | Reports → *Problems* (**bags set aside**, **refused**) and **Download** → **Prohibited items** | the bags set aside and refused in the period, each a link to the Prohibited items page; one CSV row per record | 🤖 auto (`prohibited-items.spec.js`, `securityCheck.test.js`) |
| O17e | **Prohibited items** (menu) | read only: **Bags scanned at screening** (every scan, also a refused one or one with no item) and every record from every warehouse (type, dangerous, where it went, witness, photos), search, flight and type filters, **Download CSV**; no button changes anything. Every item and every refused bag also comes as a message that opens this page | 🤖 auto (`prohibited-items.spec.js`) |
| O17f | **Exceptions**, on data saved before prohibited items stopped needing Ops | no **Prohibited Item** request is open: any old one is **Closed** with the note "Closed automatically: prohibited items no longer need Ops…" (tick **Include closed** to see it). Nothing to resolve | 🤖 auto (`closeItemRequests.test.js`) |
| O17c | Flights, while a bag is set aside with 30 minutes or less left | **Do this next** says "Bag … may miss SV 1821". Works even when the Warehouse app is closed | 🤖 auto (`refused-bags.spec.js`, `refusedBags.test.js`) |
| O17d | Closure of a flight with a refused bag, the others on the aircraft | "Refused at screening 1", **Ready to close**, also with a dangerous item. An old open *Prohibited Item* exception (from before this change) is only a warning | 🤖 auto (`refusedBags.test.js`) |
| O18 | System Admin → Integrations → **Reset demo data** (no longer on Ops → Reports) | empties the data for **everyone** on a shared database — tell the other testers first | ✅ run (live reset done) |

---

## 9 · System Admin (`/system-admin/`, `ADM-001`)

**Owns:** Transport / Ops / Admin accounts, **each airline's portal login and baggage rules (Airlines)**, roles table, integrations, audit. It has **no**
traveler or bag permission by design. **Menu:** Accounts · Roles · Integrations · Airlines · Prohibited items · Audit.

| # | Do | You should see | |
| --- | --- | --- | --- |
| D1 | `ADM-001` + `1234` → 2FA `000000` | "That verification code is not right." | ✅ run |
| D2 | 2FA `123456` | signed in | ✅ run |
| D3 | Accounts → **New account** — role list | **Transport Manager (TM-), Operations Manager (OPS-), System Admin (ADM-)** only — the mirror of Ops's list. No Airline: the form links to **Airlines** (D13) | ✅ run (`airline-portal.spec.js`) |
| D4 | Roles | generated from the role presets, so it cannot drift from what the apps enforce | 🤖 auto |
| D5 | Airlines → **Import policy file** (flow step 1; failure cases in guide C1) | "Airline policy: 2 added, 0 updated." Bad file → nothing imported (all-or-nothing) | ✅ run |
| D6 | A BTIC code added here | accepted by tag validation from then on | 🤖 auto |
| D7 | Airlines: an airline code that travelers carry but has **no policy row** | listed as `XX — no airline policy` so the gap is visible | ✅ run (guide C2) |
| D8 | Integrations → **Test connection** on each adapter | Nusuk "OK — No sample records: Nusuk data is uploaded as a file." · airline feed "OK — No sample records: reservations are uploaded as a file." · Hajj Mission "OK — No sample records: the roster is uploaded as a file." · SMS "OK — Message endpoint answers." | ✅ run |
| D9 | Integrations → Nusuk ⋯ → **Simulate outage** | "Nusuk is now simulated as down." and a red **Simulated outage** chip. **Test connection** on Nusuk now says "Failed — Nusuk did not answer (simulated outage)."; the other four stay OK. **End simulated outage** → "Nusuk is now answering again." Backend side: cases B13–B13c | ✅ run |
| D10 | Audit | "49 entries · every service writes here · PINs are never recorded"; filter facets (action…); **Export CSV** | ✅ run |
| D10b | **Prohibited items** → **Add type**; a row ⋯ → **Mark as dangerous**, **Hide from the list** | the warehouse's **Add item** list changes at once; saved records stay as they were. The four dangerous starting types and *Other* have no ⋯ | 🤖 auto (`refused-bags.spec.js`, `refusedBags.test.js`) |
| D11 | Admin looks for travelers or bags anywhere | no screen shows them | 🤖 auto (preset has no `traveler:read`) |
| D12 | The bell, about the airline's documents | nothing: these messages go to Ops and Backend only (O2b) | 🤖 auto (`airline-docs.spec.js`) |
| D13 | **Airlines** → the Saudia row → **Create login** → keep or change the made-up password → **Create login** | "Login AIR-SV created." and a card with the address, username and password, **Copy** and **Done**. It is the only time the password is shown. The row then says **Password not changed**, *Never signed in* | ✅ run (`airline-portal.spec.js`) |
| D13b | A second login for the same airline | not possible: the row has no **Create login** button any more. Another airline's (GA → `AIR-GA`) is fine | 🤖 auto (`airlinePortal.test.js`) |
| D13c | **Airlines**, after the airline has signed in and chosen its password | **Active**, "Last sign-in <time>"; the password is shown nowhere, also not in Audit | ✅ run (`airline-portal.spec.js`) |
| D13d | The row's ⋯ → **Reset password** | a new first password on the same card, shown once; **Password not changed** again. The old password stops working at once | ✅ run (`airline-portal.spec.js`) |
| D13e | ⋯ → **Disable login** → reason | **Disabled**; an airline that is signed in is sent to the sign-in page. Its flights, uploads and messages stay. ⋯ → **Enable login** brings it back with the same password | ✅ run (`airline-portal.spec.js`) |
| D13f | Accounts → an airline's row | listed, with **Manage on Airlines** instead of buttons | 📖 code |
| D13g | A login made before this change (`AIR-001`, PIN `1234`) | still signs in, with no forced change; **Reset password** gives it a password. **Reset demo data** removes it, then **Create login** makes `AIR-SV` | 🤖 auto (`airlinePortal.test.js`) |

## 9b · Airline (`/airline-portal/`, `AIR-SV` once System Admin has made it)

**Owns:** sending its own flight schedule, passenger list and boarding passes + tags. It sees **only its own** flights
and uploads, passengers by name and booking ref, counts of what has arrived — never Nusuk or Hajj Mission data,
addresses, phones, or where the bags are. **Menu:** My flights · Uploads · Messages. Test data: `docs/test-data/five-airlines/`.

| # | Do | You should see | |
| --- | --- | --- | --- |
| AL1 | Sign in with `BE-001` | "This portal is for airline accounts (AIR-…)." A wrong password: "Wrong username or password." | 📖 code |
| AL1b | First sign-in: `AIR-SV` + the password System Admin gave | **Choose your own password**. No other page opens until it is done | ✅ run (`airline-portal.spec.js`) |
| AL1c | Type the given password, then your own twice → **Save password** | My flights opens. Refused: fewer than 8 characters · a space · two that differ ("The two new passwords are not the same.") · the same one again · a wrong current password | ✅ run (`airline-portal.spec.js`); 🤖 auto (`airlinePortal.test.js`) |
| AL1d | Account menu (your name) → **Change password** | the same page, with **Cancel**; "Password changed." | 🤖 auto (`airline-portal.spec.js`, opened and cancelled; `airlinePortal.test.js`) |
| AL2 | Sign in `AIR-SV` → **My flights** | only SV flights (never GA 981): passengers, boarding passes and bag tags as *received of expected*, a status chip (*Due in …* · **Overdue** · **Some still missing** · **Printed pack to come / on its way / overdue** · **Received on time** · **Received late**), the printed pack (*Not sent · Sent · Received*) and **Do this next** | ✅ run (`airline-portal.spec.js`) |
| AL3 | Uploads → **Upload flight schedule** → `02-sv-schedule.csv` | "Flight schedule sent (1 line(s)). Check In will accept or refuse it." History: **Waiting for Check In**. No flight changes until Ops accepts (O0f); then **Accepted** and the bell says "Flight schedule accepted" (or **Refused** with Ops' reason) | ✅ run (`airline-portal.spec.js`) |
| AL4 | A schedule with another airline's line (`03-…-other-airline.csv`) or a bad line | refused whole: "Flight schedule, line 3: GA 981 is not a SV flight: send only your own flights." History: **Not accepted** with that reason | 🤖 auto (`airlinePortal.test.js`) |
| AL5 | **Upload passenger list** → `07-sv-passengers.csv` | "Passenger list imported: 0 new, 3 updated, 1 line(s) refused." (Rizky's GA line). Backend's bell: "SV sent a passenger list (3 passengers)" | 🤖 auto (`airlinePortal.test.js`) |
| AL6 | **Upload boarding passes + tags** → `10-sv-documents-part1.csv` | "Documents: 4 tag(s) accepted, 2 line(s) refused." and the box of refused lines with why (line 6 another airline, line 7 not a 10-digit tag). The same checks as Backend's import (B-airline docs) | ✅ run (`airline-portal.spec.js`) |
| AL7 | My flights → the flight | **Some still missing**; the list by passenger: "Huda Mansour · SV8002 · 0 of 2 · Missing · 0 of 2 tag(s); no boarding pass" | 🤖 auto (`airlinePortal.test.js`) |
| AL8 | The same file again | "0 tag(s) accepted, 4 already on file": nothing counted twice | 🤖 auto (`airlinePortal.test.js`) |
| AL10 | The bell, after Ops accepts the schedule | "SV 1821 · <date>: documents due <date − 2 days> 12:00", once | 🤖 auto (`airlineDocsTimeline.test.js`) |
| AL11 | The bell, once the cut-off is less than 72 h away and something is missing | "Documents due in N h: SV 1821 · …" with what is missing, once | 🤖 auto (`airlineDocsTimeline.test.js`) |
| AL12 | The bell after the 48 h deadline / 36 h before the cut-off | "Your documents are overdue: <flight>" or "Documents incomplete at the deadline: <flight>"; then "Urgent: your documents are N h overdue: <flight>". Its own messages, never Check In's: reading them leaves Ops' and Backend's unread. Signing in sends any that are due at once | ✅ run (`airline-portal.spec.js`: sample data, the overdue message) |
| AL13 | A passenger list with a passenger who is on **another airline's** flight | that line is refused ("… is on another airline's flight at Check In. Backend has been told…"), the passenger is unchanged, Backend's bell: "SV listed 1 passenger(s) of another airline". The same booking reference at two airlines is two passengers | 🤖 auto (`airlinePortal.test.js`) |
| AL14 | A passenger line with an empty booking ref, passport, name or flight | that line is refused ('"passport" is empty.'), the rest go in | 🤖 auto (`airlinePortal.test.js`) |
| AL15 | A second schedule before Ops looked at the first | the first reads **Replaced** when the new one names all its departures; if it also names other flights it stays, and Ops must accept or refuse it first | 🤖 auto (`airlinePortal.test.js`) |
| AL16 | A CSV that Excel saved with semicolons | read like one with commas, in every import | 🤖 auto (`tags.test.js`) |
| AL17 | My flights → a flight → **Messages** → write → **Send** (or Ctrl+Enter) | the message on the right with your name; above it, the reminders Check In sent you ("Check In, automatic"). Backend's and Ops' bells: "SV wrote about <flight>"; several messages before they read them are one bell message | ✅ run (`airline-portal.spec.js`) |
| AL18 | Backend or Ops answers | **Messages** in the menu shows the number of new messages; My flights: "N new messages from Check In". An answer that arrives while you type is shown, and what you typed stays | ✅ run (`airline-portal.spec.js`, phone) |
| AL19 | An empty message; more than 1000 characters; a closed flight; another airline's flight | "Write a message first."; the limit is named; "… is closed: its messages can only be read."; "That flight is not one of yours." | 🤖 auto (`airlineMessages.test.js`) |
| AL20 | My flights → a flight → **Mark pack sent** | "Sent <time>"; Backend's bell: "SV sent the printed pack: <flight>". **Not sent after all** takes it back. Once Backend has marked it received: "Check In has it." and no button | ✅ run (`airline-portal.spec.js`) |
| AL21 | Every number is in, the pack is not | **Printed pack to come** (or **on its way**), after the deadline **Printed pack overdue**; the bell asks for the pack only | 🤖 auto (`airlinePack.test.js`) |
| AL9 | Signed in as GA (`AIR-GA`) | none of SV's flights, uploads or bell messages | 🤖 auto (`airlinePortal.test.js`) |

---

## 10 · Cross-role checks (two testers, two consoles)

The notifications below were seen arriving in a full run; the "within ~4 s" timing is the sync poll interval and was measured for new collections only (guide Part E).

| # | Tester A does | Tester B should see (within ~4 s on the shared database) |
| --- | --- | --- |
| R1 | Backend verifies a traveler | Transport Manager notification "Pickup verified — <building>"; Dispatch lists the building as **Verified** |
| R2 | Transport dispatches the truck | Check-in's flight card shows the customer; Transport's own trip lists the stop |
| R3 | Check-in hands bags to Transport | Transport's stop reads **Ready — 2 bag(s) handed over** |
| R4 | Transport arrives at the warehouse | Warehouse Upcoming → Receiving shows the truck |
| R5 | Warehouse closes the airport load | Transport gets "TRK-001 loaded for the airport"; the Airport Coordinator gets "TRK-001 on its way" |
| R6 | Transport arrives at the airport | Airport Seal check lists the truck (right airport only) |
| R7 | SGS signs the Transport voucher | Backend Manifest enables **Confirm loaded**; Backend notified |
| R8 | Ops closes the flight | all seven operational roles get "Flight SV 1821 closed" |
| R9 | Window Monitor **Raise to Ops** | Ops notification + (Ops can raise it as an exception) |
| R10 | Two tabs or two devices write at once | see `testing-guide.md` Part E (no collection lost, tags renumbered, tabs follow each other) |

---

## 11 · Findings from running the second pass

Run against this code in a real browser (private profiles, no sync). All four were fixed afterwards and
re-run in a browser; each row says what was wrong and what you should see now.

| # | Where | What was wrong | Now |
| --- | --- | --- | --- |
| **F1** | Check-in → identity step | A refused step (unverified traveler, wrong passport digits) changed state in memory — the **critical "Supervisor needed" alert to Ops, the attempt counter and the High Data Mismatch after the 3rd wrong try** — but the screen only saved on success, so they surfaced after the tab's next action (or never). | Those refusals carry `persist: true` and every app's `run()` saves them at once. Checked: notifications 1 → 2 straight after the click; Data Mismatch 1 → 1 → 1 → 2 across three wrong tries. |
| **F2** | Ops rebook → Backend | After **Rebook** the bag stayed `Rebooked` for ever: Warehouse said Backend issues a new tag, but **no screen did**. | Backend → Tags → **Rebooked bags — new tag needed** → **Issue new tag(s)** (a new airline tag, old ones voided). Checked end to end through Warehouse **Release back to the line**. |
| **F3** | Backend → Nusuk file import | An airline-only traveler verified during an outage was not matched when Nusuk returned them: a **second traveler** was created and `recheck` was never reached. | The Nusuk row attaches to the existing record by passport; the row shows **Re-check against Nusuk**. Re-importing the same file updates it. |
| **F4** | Ops → Rebook | Every live flight was offered, other airlines included, with no warning. | **Same airline** first (and the default); other airlines in their own group with a warning about that airline's tags and policy. |

Two statements in the docs were **wrong and have been corrected** (CLAUDE.md, this guide, and the two older guides):
a short-count voucher moves **no** bag (not "only the matching bags"), and a reroute sends a replaced **driver
back to Available** (only a replaced truck goes Off duty).

### Third pass — the cases that were still open

Offload short count (A4), holding a cancelled flight's bags at the airport (A9), Send the empty truck back (A10),
manual manifest confirmation (B12), Link area (B14), boarding-pass verify/fix (B15), Busy driver/truck refusals (X9),
a Blocked stop after the traveler is marked absent (X2), the warehouse missing-bag block (W5), and Ops-only resolution (O6) were all run in a real browser against this code (no console errors).
Short counts: A4 refused with "4 bag(s) were loaded but 3 came off TRK-001. Find <airline tag> before closing the
offload." plus a High Count Mismatch, and scanning the 4th tag let it close.

Two cases used a demo switch or a saved-copy edit to create the situation (B12's manifest gap, W5's bag moved off
the truck); both say so in their rows. Observations, not defects: the Transport screen hides **Set off duty** for a
Busy row rather than refusing it (X9), and **Send the empty truck back** leaves the trip on Arrived and the button on
screen (A10).

**Nothing is left in the "still not run" list.**
