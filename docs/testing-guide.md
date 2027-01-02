# Testing guide — the revised workflow, from an empty database to "Loaded on Aircraft"

> **The test folders named in this guide were removed.** The current test is `docs/test-data/TEST-PLAN.md` (5 airlines,
> 50 travelers, the normal route). To bring the old folders back: `git checkout 04fe078 -- docs/test-data`

**This is the current guide.** It replaces `docs/import-workflow-testing.md` and the first half of
`docs/demo-testing-guide.md`, which describe the older seeded demo. Every step, button name and message
below was run for real in a browser against this code (no sample data, shared Supabase database on).

What changed, and so what this guide covers:

| Area | Before | Now |
| --- | --- | --- |
| Airlines | typed one at a time | Admin → **Import policy file** (CSV) |
| Flights | made by the Nusuk / airline upload, with a guessed cut-off | **Ops uploads the airline's flight schedule** (Flights → **Import flight schedule**): it is the only thing that makes a flight. A pilgrim whose flight is not in it waits as **Flight not in the schedule** |
| Boarding passes and tags | Check In made up the tag numbers; Backend typed how many documents arrived | **The airline sends them in its documents file**, one line per tag; Backend imports it and the file is checked line by line. Until it is in, verified bags wait at Data Verified. Late or short: Ops **and Backend** are told |
| Sample data | seeded travelers, bags, bookings | **none** — the files you upload are the data |
| Late bags | a bag added after verifying (an extra bag at the door) stayed untagged | **"Tag N bag(s) added since verifying"** tags only those bags |
| Verify all | ignored the screen's filters | stays inside the flight and airline filter |
| Trucks | sent to a district | sent to **buildings** (address stops) |
| Times | device time in some fields | **Riyadh time** everywhere, including the cut-off field |
| Database | two devices could draw the same collection/bag/tag number and one collection vanished; tabs of one browser could overwrite each other | **fixed** — see Part E |

**Testing one role at a time?** Use [`testing-guide-by-role.md`](testing-guide-by-role.md).

Each step says who does it, what to do, and **what you should see**. If you see something else, stop and
write down the step number, the role and the exact message.

---

## Part A · Before you start

### A1 · Serve the suite

```bash
npm run dev        # → http://localhost:5173
```

ES modules need an HTTP server; opening a file from disk will not work. Use Chrome.

### A2 · You are probably on the shared database

`shared/config.js` points every browser at the project's Supabase database. So testing at
`localhost:5173` **reads and writes the same data as everyone else using that database**, and
**Reset demo data empties it for everybody.** Before you start, tell the other testers.

To test privately instead (nothing leaves your machine): in `shared/config.js` set `publishableKey: ''`,
use a **private (incognito) window**, and close that window when you are done, then put the key back.
Do not switch the key back on in a browser that still holds private test data.

### A3 · Start from empty

Open once:

```
http://localhost:5173/system-admin/index.html?seed=departure
```

Every console is signed out and the data is emptied. What remains is only: 14 staff logins, 3 collection
areas, 3 drivers, 3 trucks. **No airlines, flights, travelers or bags.** That is correct.

### A4 · Roles and logins

Staff PIN is **1234**. Admin's second step and the traveler OTP are **123456**. There are no demo accounts
on any login screen — type these.

| Role | Open | Sign in |
| --- | --- | --- |
| System Admin | `/system-admin/` | `ADM-001`, PIN, then 2FA `123456` |
| Backend Team | `/backend-team/` | `BE-001` |
| Ops Manager | `/operations-manager/` | `OPS-001` |
| Check-in Staff | `/checkin-staff/` | `CHK-001` |
| Transport Manager | `/transport/` | `TM-001` |
| Warehouse Manager | `/warehouse-staff/` | `WM-001` |
| Airport Coordinator | `/airport-coordinator/` | `APC-001` |
| Window Monitor | `/window-monitor/` | `MON-001` (read-only) |
| Traveler | `/pilgrim/` | Nusuk ID + passport → OTP `123456` |

Work in **one tab and change role by changing the URL**, or one tab per role. Sign out from the account menu
(top right). The Traveler signs out from Profile → **Log out**. For a *second traveler at the same time*, use a
separate window of another browser or a private window, not another tab.

### A5 · The six files

**Ready-made:** `docs/test-data/basic/`, files `01` to `06` in import order (run `python3 docs/test-data/generate.py` first for the
dates). The ID cards, boarding passes and bag tags to scan are in `docs/test-data/printouts/basic.pdf`, the truck codes in
`trucks.pdf`. What each test needs: `docs/test-data/README.md`. Or paste each of these into its import box:

**Airline policy** — Admin → Airlines → **Import policy file**
```csv
code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status
SV,Saudia,065,2,2,23,Connected
GA,Garuda Indonesia,126,2,1,20,Connected
```
**Flight schedule** — Ops → Flights → **Import flight schedule**. Replace `YYYY-MM-DD` with the date **three days
from today** (a past date is refused)
```csv
flight,flight_date,departure_time,baggage_cutoff_time,airport,destination
SV 1821,YYYY-MM-DD,18:00,12:00,JED,CGK
GA 981,YYYY-MM-DD,18:00,12:00,JED,CGK
```
**Nusuk** — Backend → Data collection → **Import Nusuk file**
```csv
nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark
2000000001,Siti Rahayu,A1234567,SV 1821,Burj Al Noor,402,King Fahd Rd,Aziziyah,+966500000001,next to the pharmacy
2000000002,Dewi Lestari,B2345678,GA 981,Dar Al Salam,11,Al Hijrah Rd,Aziziyah,+966500000002,opposite the clinic
```
**Airline** — **Import airline file**
```csv
booking_ref,passport,name,flight,boarding_pass_no
SV7K2M,A1234567,Siti Rahayu,SV 1821,BP1821001
GA9P4R,B2345678,Dewi Lestari,GA 981,BP0981001
```
**Hajj Mission** — **Import Hajj Mission file**
```csv
passport,name,group_no
A1234567,Siti Rahayu,G-12
B2345678,Dewi Lestari,G-12
```
**Airline documents** — Backend → Tags & boarding pass → **From the airline** → **Import airline documents file**.
One line per tag: each traveler has 2 bags, so 2 lines with the same boarding pass
```csv
booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no
SV7K2M,A1234567,SV 1821,,BP1821001,0651000001
SV7K2M,A1234567,SV 1821,,BP1821001,0651000002
GA9P4R,B2345678,GA 981,,BP0981001,1261000001
GA9P4R,B2345678,GA 981,,BP0981001,1261000002
```

---

## Part B · The main run (two travelers, four bags)

Siti is on **SV 1821**, Dewi on **GA 981**, both in the same building area (Aziziyah). Do the steps in order.

| # | Role | Do | You should see |
| --- | --- | --- | --- |
| 1 | Admin | Airlines → **Import policy file** → paste → **Import** | "Airline policy: 2 added, 0 updated." SV and GA listed |
| 1b | Ops | Flights → **Import flight schedule** → paste → **Import** | "Flight schedule: 2 new, 0 updated." SV 1821 and GA 981 appear, cut-off 12:00 on that date. Backend's bell: "Flight schedule uploaded" |
| 2 | Backend | Data collection → import **airline**, then **Hajj Mission**, then **Nusuk** (optional in the app; this run uses it for the addresses and the Nusuk IDs) | "Airline data: 2 rows (2 new)." · "Hajj Mission: 2 rows, 2 new." · "Nusuk: 2 rows (0 new)." Both travelers **matched · To verify**. (Had the schedule not been uploaded, the message would add "Not in the flight schedule yet: SV 1821, GA 981" and the rows would read **Flight not in the schedule**) |
| 3 | Ops | Flights → card **⋯ → Edit** on SV 1821: set the cut-off (Riyadh time) to **now + 10 h** → Save. GA 981 → **now + 14 h** | "Saved." SV is **P1**, GA **P2**. Do this before verifying: verifying opens the collections, and they close 4 h before the cut-off |
| 4 | — | *(removed: travelers no longer book)* | Go to step 5 |
| 5 | Backend | Data collection → **Verify all 2 matched** → confirm | Both **Verified**. Each gets a collection and 2 bags (the airline's allowance), at **Data Verified**: they wait for the airline's tags (Check In makes none). Nobody books |
| 6 | Traveler (Siti) | `/pilgrim/`: Nusuk ID `2000000001` + passport `A1234567` → OTP | Home shows **Bag tracking** and **Baggage handover receipt**. There is no booking. Tabs: Home · Track · Receipt · Support · Profile |
| 7 | — | *(removed: verifying already created every bag)* | — |
| 8 | Backend | **Tags & boarding pass** → **From the airline** → **Import airline documents file** → paste → **Import and verify** | "Airline documents: 4 tag(s) accepted. 4 bag(s) tagged." All 4 bags at **Tag Assigned**. Both rows read **Printed pack overdue**; press **Mark received** on each: **Received late** (step 3 moved the cut-offs to under 48 h away; with the schedule's own cut-off: **Printed pack to come**, then **Received on time**). Ops' bell: "Airline documents received: …" |
| 8b | Backend | **Tags** | "4 tagged bag(s)". Airline tags SV `0651000001`, `0651000002`, GA `1261000001`, `1261000002` (the file's). A "Damaged tag — void & replace" section |
| 9 | Transport | Dispatch → tick **both buildings** → **Send truck to selected** | Both stops read **Verified**, "0 of 2 bag(s) handed over" → "Truck on its way to 2 building(s)." (TRIP-000001). The truck can go **before** check-in has finished |
| 10 | Check-in | Home shows flight cards (**P1 SV 1821**, **P2 GA 981**). Open SV 1821 → Siti → **Start route** → **Arrived — capture location** | "On the way — the traveler has your ETA." → "Arrived — location captured." |
| 11 | Check-in | Tick **Photo / ID matches the traveler** → Nusuk ID card: **Manual entry** → type `2000000001` → Enter (a real card is scanned) → **2 · Give the boarding pass**: **Manual entry** → `BP1821001` → Enter, and give the pass to the traveler | "Identity confirmed." → "✓ BP1821001 given to Siti Rahayu". Until then the Bags card says "Opens when the boarding pass is given." |
| 12 | Check-in | **3 · Bags**: type **2** in the (empty) count → **Check count**. For each bag: **Manual entry**, type the **airline tag**, Enter (**Show code (demo)** reveals it), then type its weight `19`, Enter | Each scan is accepted and the cursor moves to that bag's weight; after Enter the scanner is ready for the next bag. "All counts match ✓". Then **Complete check-in** (receipt `RCPT-ASG-000002`) → **Hand bags to Transport** → "2 bag(s) handed to Transport." |
| 13 | Check-in | Repeat 10–12 for Dewi (flight GA 981, Nusuk ID `2000000002`, boarding pass `BP0981001`) | Same results |
| 14 | Transport | Collection trips → open the trip card → per building count the bags, type the number in the (empty) box, **Confirm count & load** | "2 bag(s) loaded." twice. Leaving the box empty is refused |
| 15 | Transport | **Depart for warehouse** → **Arrived at warehouse** | "Trip complete — 4 bag(s) from 2 building(s)" |
| 16 | Warehouse | Receiving → **Start receiving** → Manual entry `TRK-001` → **Receive the bags** | "4 bag(s) received." The 2-hour warehouse clock starts. No per-bag scan here |
| 17 | Transport | Dispatch → Airport runs ("4 bag(s) waiting… 4 to screen, 0 screened") → pick driver and truck → **Dispatch airport truck**. No request from the warehouse; Transport is notified when the load is received | "Airport truck dispatched to the warehouse." (TRIP-000002) |
| 18 | Warehouse | Screening → it says the airport truck is at the screening area → **Select all** per flight → **Mark screened** | 4 bags Screened |
| 19 | Warehouse | Loading → scan the airport truck's QR (`TRK-002`, Manual entry) → tick the 4 screened bags → type `4` → **Load the picked bags**. No bag tag is scanned (unscreened bags are refused) | "4 bag(s) loaded (4 on board)." |
| 20 | Warehouse | **Issue transport voucher (4)** → type the seal `SEAL-4471` → tick the driver's ID → **Issue voucher** → **Print voucher** (both copies print at once, on the Rabel form in Arabic and English). With bags still waiting it first asks before leaving them behind | "Transport voucher TRV-000002 issued. Print it for the driver." |
| 21 | Transport | Airport trips → open the run (it shows the voucher and seal `SEAL-4471`) → **Depart** | "TRV-000002 is on the road — 4 bag(s) in transit." |
| 22 | Airport | Incoming trucks → **Truck arrived: scan TRK-002** (Manual entry `TRK-002`): the trip turns **Arrived**. Then Seal check (it shows the Transport voucher number, not the seal) → type `SEAL-4471` → **Record the seal check** | "Seal SEAL-4471 matches — start the offload." |
| 23 | Airport | Offload → **Offload this truck** → type `4` → **Receive the bags at the airport** | 4 bags Received at Airport (no bag is scanned) |
| 24 | Airport | **SGS signature** → **Open the voucher** → check the bags with the SGS officer (one they do not take: **SGS refuses it** → reason) | Both flights of the truck are on one page, 4 bags |
| 25 | Airport | Same page: type the officer's name → the officer signs in the box with a finger → (optional) photo of the signed paper → **Sign for 4 bag(s)** | "SGS signed for 4 bag(s)." Bags are Handed to Airport Authority; the Transport voucher shows **Signed by SGS** with name, time and signature |
| 26 | Backend | Manifest → **Confirm loaded** per flight | "2 bag(s) → Loaded on Aircraft." |
| 27 | Ops | Flights → the SV 1821 card now has **Closure** → **Close flight** → note → confirm | "SV 1821 closed." |
| 28 | Monitor / Traveler | Window Monitor board; Traveler → Track my bags | Board shows the flights; Track shows **Loaded on Aircraft** per bag |

**End state to check:** 4 bags Loaded on Aircraft · SV 1821 completed · about 17 scans · no open exceptions ·
nothing red in the browser console.

---

## Part C · Failure cases

Run these after Part B (or on a fresh empty start with the files below). Each is independent.

### C1 · Bad files — Admin → Airlines → Import policy file
| Paste | You should see |
| --- | --- |
| a row with a 2-digit BTIC (`SV,Saudia,65`) | "Airline policy file, line 2: Every BTIC issuer code is exactly 3 digits (the first 3 digits of the airline tag)." |
| the same airline on two lines | "Airline policy file, line 3: SV is listed twice." |
| a header without `btic_codes` | "The airline policy file must have the columns: code, name, btic_codes (missing btic_codes)." |

Nothing is saved when a line fails (all-or-nothing).

### C2 · An airline that has no policy yet
Skip step 1 and import the flight schedule. → refused: "Flight schedule, line 2: airline SV is not in the airline
policy. Ask System Admin to add it first." Nothing is saved. Import the policy, then the schedule again: it works.

### C2b · A flight that is not in the schedule
Skip step 1b and import the three data files. → "Nusuk: 2 rows (2 new). Not in the flight schedule yet: SV 1821,
GA 981. Those pilgrims wait until Ops uploads it (Ops has been told)." The rows read **Flight not in the schedule**
and **Match & verify** is refused ("Cannot verify: Siti Rahayu's flight is not in the flight schedule yet. Ops uploads it
(Flights → Import flight schedule)."). Ops' bell: "Flight not in the schedule: SV 1821". Ops imports the schedule →
"… 2 waiting pilgrim(s) linked to their flight." and the rows read **To verify**.

### C2c · A wrong line in the airline documents file
File: `docs/test-data/basic/extra/documents-wrong-boarding-pass.csv`. Import the A5 documents file with one line changed: `SV7K2M,A1234567,SV 1821,,BP0981001,0651000003` (Dewi's boarding
pass on Siti's line). → "… 1 line(s) refused" and a box: line 2, "Boarding pass BP0981001 is not Siti Rahayu's (the
airline file gave BP1821001)." The other lines go in. More refusals: `docs/test-data/airline-docs/07-airline-documents-refused.csv`.

### C3 · Mismatch, missing, and the filters — Backend → Data collection
Files: `docs/test-data/basic/extra/mismatch-1…3`, instead of `03` to `05`; or paste:

Use these instead of the A5 airline and Hajj Mission files. Add two lines to the end of the A5 Nusuk file:
```csv
2000000003,Ahmad Yusuf,C3456789,SV 1821,Al Safwa,7,Olaya St,Aziziyah,+966500000003,near the mosque
2000000004,Khalid Rahman,D4567890,SV 1821,Al Safwa,9,Olaya St,Aziziyah,+966500000004,near the school
```
Airline file, then Hajj Mission file:
```csv
booking_ref,passport,name,flight
SV7K2M,A1234567,Siti Rahayu,SV 1821
GA9P4R,B2345678,Dewi Lestari,GA 981
SVAH01,C3456789,Ahmed Yusof,SV 1821
SVKH01,D4567890,Khalid Rahman,SV 1821
```
```csv
passport,name,group_no
A1234567,Siti Rahayu,G-12
B2345678,Dewi Lestari,G-12
C3456789,Ahmad Yusuf,G-12
```
| Check | You should see |
| --- | --- |
| Ahmad's row | **mismatch · name** and **Fix the mismatch** |
| Khalid's row | **missing · not in Hajj Mission**. Match & verify is refused: "Cannot verify: record missing from Hajj Mission data." He is **not** counted in "Verify all N matched" |
| Fix the mismatch | drawer "Fix mismatch — Ahmad Yusuf": pick Nusuk / Airline / Hajj Mission for **name**, write a reason, **Apply fix** → "Mismatch fixed — you can now match & verify." |
| Filter the screen to **GA** | the button reads "Verify all 1 matched" and verifies **only** GA |
| Verify all with no filter | verifies every matched traveler, leaves Khalid ("1 to verify") |

### C4 · At the door — Check-in
| Do | You should see |
| --- | --- |
| Nusuk ID `2000000099` | "This Nusuk ID does not match the traveler. Check the card and scan again." |
| boarding pass `BP0981001` for Siti | "This is not Siti Rahayu's boarding pass. Check the name on it and scan the right one." The Bags card stays closed |
| a weight over the limit (30 kg on SV) | the row turns red: "✗ Over the airline’s limit (max 23 kg) — Repack required"; the cursor stays in that box and Finish says "Bag 1 is over the weight limit: repack it" |
| scan `12345` as the airline tag | "Not accepted — "12345" is not a 10-digit tag number." An **Invalid Tag Format** exception appears in Ops → Exceptions and a Problem scan in Backend → Tags |
| scan bag 1’s tag again for bag 2 | refused as a duplicate; a **Duplicate Tag** exception |
| re-check the count as **1** bag, then scan the left-over tag | the card says "Give this tag back to Backend: …"; the scan is refused, "left unused … Give it back to Backend". A re-count of 2 brings the tag back |

### C5 · At the truck — Transport → Collection trips → open the trip
| Do | You should see |
| --- | --- |
| type **1** presented when check-in logged 2 → **Confirm count & load** | "2 bag(s) expected from the check-in log at Burj Al Noor; 1 were presented. Resolve the mismatch before loading this building." A **Count Mismatch** exception; **that building only** is blocked |
| then type 2 → load | "2 bag(s) loaded." The exception stays **Open** until Ops resolves it |
| **Leave behind** on a building | needs a reason; raises **Pickup Skipped** to Ops |

### C6 · At the warehouse and the airport
| Do | You should see |
| --- | --- |
| Start receiving → scan `TRK-999` | "Not accepted — That is not TRK-001's QR code. Scan the truck parked at this bay." |
| Seal check → tick **The seal is broken, cut or missing** | "Seal problem recorded. Ops has been told; offload the truck and keep the bags together." A **High "Seal Broken"** exception. The offload is **flagged, not blocked** |
| Ops → the flight's **Closure** screen while that High exception is open | **Close flight** is disabled and the checklist lists "1 High/Critical exception(s) are still open." Resolve it in Ops → Exceptions (**Resolve**, write how), and the button works: "SV 1821 closed." Medium exceptions (a bad scan, a count mismatch) are only warnings and never block |

### C7 · Retired login — Transport
`TS-001` + `1234` → "Moved to Transport Manager". Transport Staff no longer sign in.

---

### The same flight on two dates
Files: `docs/test-data/repeat-flight/`, from an empty database.
1. Import 01 (Admin), 01b (Ops → **Import flight schedule**), then 02, 03, 04 (Backend). **Expect** two flights in Ops: `SV 1821 · 20 May` and `SV 1821 · 27 May`, two pilgrims each. (These files are dated May 2027 and are not regenerated.)
2. Import 05 as a Nusuk file. **Expect** it is refused: line 2 has no date and SV 1821 flies on two.
3. Ops → a flight's ⋯ → **Add another date**. **Expect** the form one week later; saving makes a third flight with no pilgrims.
4. Cancel one date. **Expect** the others unchanged.
5. To go on to the door: verify all 4, then Backend → From the airline → `06-airline-documents.csv`. **Expect** 8 tags accepted, 8 bags tagged. (Do this before step 4, or the cancelled date's 4 lines are refused.)

### The airline's boarding passes and tags
Files: `docs/test-data/airline-docs/`, from an empty database (SV 1821 with 7 travelers, GA 981 with 4; the list of
travelers and what each one tests is in `travelers.csv` and `docs/test-data/README.md`).
1. Import 01 (Admin), 01b (Ops → **Import flight schedule**; run `generate.py` first if its date has passed), then
   02, 03, 04 (Backend). **Expect** 11 matched travelers on SV 1821 and GA 981.
2. Ops → Flights → **Edit**: SV 1821 cut-off **now + 60 h**, GA 981 **now + 30 h**. Backend → **Verify all 11 matched**.
   **Expect** 22 bags at **Data Verified** (no tag yet).
3. Backend → Tags & boarding pass → **From the airline**. **Expect** GA 981 **Overdue** (4 boarding passes, 8 tags);
   within 15 s Ops and Backend get "No airline documents yet: GA 981 · …", once, and Ops also gets "Call the airline:
   GA 981 · … documents 18 h overdue" (its cut-off is under 36 h away). SV 1821 reads **Due in 12 h**
   (6 boarding passes — Tariq Aziz has none — and 14 tags).
4. **Import airline documents file** → `05-airline-documents-part1.csv`. **Expect** "21 tag(s) accepted. 20 bag(s)
   tagged."; SV 1821 **Some still missing** (Mona Saleh's are not in it) and "Airline documents short" for Ops and
   Backend; GA 981 **Printed pack overdue**. Import `06-airline-documents-part2.csv` → SV 1821 **Printed pack to come**, all
   22 bags at Tag Assigned. **Mark received** on both flights → GA 981 **Received late**, SV 1821 **Received on time**. Import `07-airline-documents-refused.csv` → "7 line(s) refused" and a box with each line and why
   (the list is in `docs/test-data/README.md`).
5. Check-in (`CHK-001`) at the door, tick the photo box first each time. The order is ID → boarding pass → bags:

| Traveler | Do | You should see |
| --- | --- | --- |
| Layla Haddad | **Manual entry** → `2400000001` → Enter; then on **2 · Give the boarding pass** → `BP1821601` | "Nusuk ID matches." · "✓ BP1821601 given to Layla Haddad"; the Bags card opens |
| Rania Fawzi | Nusuk ID `2400000001` (Layla's) | "This Nusuk ID does not match the traveler. Check the card and scan again." Then `2400000003` works |
| Rania Fawzi | boarding pass `BP1821601` (Layla's) | "This is not Rania Fawzi's boarding pass. Check the name on it and scan the right one." The Bags card stays closed. Then `BP1821603` works |
| Mona Saleh | boarding pass typed `BP 1821 604` | accepted: spaces are ignored |
| Tariq Aziz | the **Boarding pass** card | "The airline gave no boarding pass for this traveler. Tell Backend; check-in can go on." The Bags card is open at once |
| Siti Nurhaliza | Nusuk ID `2400000099`, three times | the third try raises a **High Data Mismatch** (Ops → Exceptions); `2400000008` still works after |
| Yusuf Karim | open him after Layla | same building (Burj Al Noor), one stop, but his own Nusuk ID `2400000002` and pass `BP1821602` |
| Nabil Qasim | `2400000010`, `BP1821610`, count **1** | "Give this tag back to Backend: 065…". That tag is refused at the scanner. After **Complete check-in**, Backend → Tags → **Unused tags to give back** → **Mark returned** takes it off the list |
| Huda Mansour | `2400000011`, `BP1821611`, count **3** | "1 extra bag(s) accepted — tag request sent to Backend." Bag 3 reads **Waiting for a tag from Backend**; Backend → Tags → **Issue tag(s)**, then it can be scanned |

### Prohibited items at screening
Files: `docs/test-data/prohibited-items/`, from an empty database (SV 1821 and PK 760, 10 travelers with 2 bags each;
`cases.csv` is the script, one line per item, and `docs/test-data/README.md` explains it).
1. Import 01 (Admin), 01b (Ops), then 02, 03, 04 (Backend). **Expect** 10 matched. Backend → **Verify all 10 matched**,
   then **From the airline** → import `05-airline-documents.csv`. **Expect** 20 bags at Tag Assigned.
2. Bring the bags to the warehouse the normal way: Check-in (`CHK-001`) checks in all ten (2 bags each, any weight under
   23 kg), Transport sends a truck to each building and runs it, Warehouse → **Receiving** receives each load.
   **Expect** 20 bags Received at Warehouse.
3. Warehouse (`WM-001`, Faisal) → **Screening**. "Bag 1" and "Bag 2" are the traveler's bags in the order the screen
   lists them. Each item is found with **Problem found** on the bag's row (or **Record prohibited item**), the bag's tag
   is scanned when asked, and the witness is **Omar Saleh**:

| Traveler | Do | You should see |
| --- | --- | --- |
| Karim Nasser | bag 1 → **Problem found** → **Nothing found** with no note, then with "Alarm at the X-ray, nothing inside" | "Nothing was recorded. Write a short note on what was checked."; then the bag is Screened |
| Salma Idris | bag 1: Power bank × 2 → **Kept in store**, shelf `B-3` → **Clear bag**; then **Prohibited items** → **Give back** to `Salma Idris`, ID ticked | the record says given back to Salma Idris; she gets "Items removed from your bag" at Clear |
| Hamza Rauf | bag 1: Lighter × 1 → **Destroyed**, witness `Faisal`, then `Omar Saleh` | "The witness must be someone else, not you."; then removed, and **Clear bag** works |
| Amina Yusuf | bag **2**: Zamzam water × 1 → **Given to the traveler**, `Bilal Yusuf (son)`, ID ticked → **Clear bag** | only bag 2 was set aside; bag 1 is screened with the others |
| Farid Haddad | bag 1: Aerosol × 3 (store, `B-4`) **and** Sharp object × 1 (Destroyed); 3 photos on the aerosol, then a 4th; **Clear bag** after the aerosol only | "… already has 3 photos."; **Clear bag** is refused ("Not removed yet: Sharp object."); after the knife is removed it works |
| Imran Qureshi | bag 1: Fuel or flammable liquid × 1 → officer `Lt. Saad Harbi`, ref `MKK-2027-0415` → **Clear bag** | "Dangerous item. Do not handle it yourself."; only **Handed to the authorities** is offered; Ops gets a warning; the traveler gets **no** message about it |
| Tahir Mahmood | bag 1: Weapon × 1 → ⋯ → **Refuse bag** (`Weapon found`, `Cage 1`) → **Return to traveler**, then **Handed to the authorities** (`Lt. Saad Harbi`, `MKK-2027-0416`) | the return is refused ("A dangerous item is still in the bag. Only the authorities may take it."); then the bag is **Refused at Screening** and handed over; bag 2 flies |
| Nadia Aslam | bag 1: **Other** × 1 with no description, then `large gas cylinder for cooking` → **Refuse bag** (`Cylinder too big to remove`, `Cage 2`) → **Return to traveler** (ID ticked, signature `Nadia Aslam`) | "Describe the item."; then the bag is **Returned to Traveler** |
| Zubair Khan | bag **2**: Sharp object × 1 (`scissors`) → **Mark as a mistake** (`It was a plastic comb`) → **Nothing found** with a note | the record stays, marked **Recorded by mistake**; the bag is Screened |
| Saima Riaz | **Record prohibited item** → **The tag cannot be scanned** → type `Saima` → **Use this bag** → Power bank × 1 (store, `C-1`) → **Clear bag** | the bag is found by her name; its scan is logged as typed (MANUAL) |

4. **Expect** at the end: 10 item records (`PRH-000001`…), 2 still in the store (Farid's aerosol, Saima's power bank),
   18 bags Screened (screen the rest as usual), Tahir's bag 1 Refused at Screening, Nadia's bag 1 Returned to Traveler.
   Ops → **Prohibited items** shows them all; Ops got a message per item and **no exception** was opened; both flights
   can still close.

### Transport voucher for the airport truck
Files: `docs/test-data/transport-voucher/`, from an empty database (SV 1821 with 12 bags, GA 981 with 8; the trucks and
drivers every empty start has). `cases.csv` is the script: 37 steps in order, each with who does it, what to type and
what they should see. Voucher numbers are `TRV-` + the trip's number, `-2` for the second on the same run.
1. Import 01 (Admin), 01b (Ops), then 02, 03, 04 (Backend). **Expect** 10 matched. Backend → **Verify all 10 matched**,
   then **From the airline** → import `05-airline-documents.csv` (20 bags at Tag Assigned).
2. Bring the bags to the warehouse and screen them the normal way. **Expect** 20 bags Screened.
3. Follow `cases.csv`. The cases worth watching:

| Run · step | Do | You should see |
| --- | --- | --- |
| 1 · 4–5 | **Issue transport voucher** with the seal box empty, then with `SEAL-1001` and the driver's ID not ticked | "Type the seal number fitted to the truck door."; "Check the driver's ID." |
| 1 · 7–10 | ⋯ → **Cancel voucher** (`no`, then `Wrong bag loaded`) → Lina Barakat's bag 2 → **Take off the truck** → issue with `SEAL-1001`, then `SEAL-1002` | "Write why the voucher is cancelled."; the bag is Screened again; "The doors were opened after seal SEAL-1001. Fit a new seal and type its number."; then voucher `-2` with 7 bags |
| 1 · 12 | Airport → the truck's Transport voucher before the seal check | no seal number and no **Print** |
| 1 · 13 | Seal check `SEAL-1002` | "Seal SEAL-1002 matches — start the offload." |
| 2 · 18–20 | Transport → **Reroute** to driver Hamza Qureshi (`Driver unwell`) → **Depart** → Warehouse issues again with `SEAL-2001` | "Transport voucher TRV-… cancelled" (Driver changed: Driver unwell); "The warehouse must issue the transport voucher first."; the same seal is accepted |
| 2 · 21 | After **Depart**: **Reroute** to `TRK-001` (`Truck broke down`, seal `SEAL-2002`) | the voucher is **not** cancelled; it reads "Changed on the road to truck TRK-001: Truck broke down."; TRK-003 is Off duty; the airport's seal check with `SEAL-2002` matches |
| 3 · 27–31 | **Reroute** to `TRK-003` before it leaves (`Flat tyre`) → issue before scanning it → scan → count `7` → count `8` with `SEAL-3001` → `SEAL-3002` | "Scan the airport truck's QR code first."; "8 bag(s) are on the list but you counted 7. …" (a Medium Count Mismatch); the old seal refused; then voucher `-2` on TRK-003 |
| 3 · 33–35 | Seal check `SEAL-3009` → offload 8 → Ops → Closure for GA 981 | "Seal problem recorded. Ops has been told; offload the truck and keep the bags together."; the offload still works; the checklist says "1 High/Critical exception(s) are still open." until Ops resolves it |
| 36 | Warehouse → Loading → **All transport vouchers** → search Lina Barakat's bag 2 tag | 3 vouchers: run 1's first and run 2's first (Cancelled), run 2's second (Received 5 of 5) |

4. **Expect** at the end: 6 vouchers, 3 Cancelled and 3 Received (7 of 7, 5 of 5, 8 of 8), one Medium Count Mismatch
   and one High Seal Broken open.

### The airline's flight schedule (Ops)
Files: `docs/test-data/flight-schedule/`, from an empty database (run `generate.py` first: the dates are counted from
that day). SV 1821 on two dates (A and B, a week apart), GA 981, PK 760 (a night flight) and MH 151, 11 travelers.
`cases.csv` is the script, 19 steps in order; `docs/test-data/README.md` explains each file.

| Step | Do | You should see |
| --- | --- | --- |
| 2 | Ops → Flights → **Import flight schedule** → `07-schedule-refused-unknown-airline.csv` | "Flight schedule, line 3: airline EK is not in the airline policy. Ask System Admin to add it first." No flight appears, not even line 2's |
| 3 | `08-schedule-refused-cutoff-passed.csv` | "Flight schedule, line 2: the baggage cut-off of SV 1899 on <today> has already passed." |
| 4 | `09-schedule-refused-bad-date.csv` | "Flight schedule, line 2: "31/12/2027" is not a flight date. Write it as YYYY-MM-DD." |
| 5 | Backend → **Import Nusuk file** → `03-nusuk.csv`, before any schedule | "Nusuk: 11 rows (11 new). Not in the flight schedule yet: …" (all 5 departures); every row reads **Flight not in the schedule**; Ops' bell has 5 "Flight not in the schedule: …" |
| 6 | Ops → the bell | 5 messages "Flight not in the schedule: …", one per departure |
| 7 | Ops → `02-flight-schedule.csv` | "Flight schedule: 4 new, 0 updated. 9 waiting pilgrim(s) linked to their flight." SV 1821 has two cards; PK 760 departs 01:30 and its cut-off is 20:00 the evening before |
| 8 | Backend → the bell | "Flight schedule uploaded: 4 new flight(s) (…), 0 updated. 9 pilgrim(s) who were waiting for their flight are now on it: verify them." |
| 9–11 | Backend → airline + Hajj Mission files → Hafizah Rahman → **Match & verify** → **Verify all 9 matched** | "Cannot verify: Hafizah Rahman's flight is not in the flight schedule yet. Ops uploads it (Flights → Import flight schedule)."; then 9 verified, 18 bags at Data Verified |
| 12–13 | Ops cancels SV 1821 on date B, then imports `06-flight-schedule-update.csv` | "Flight schedule: 1 new, 1 updated, 2 unchanged, 1 closed or cancelled left alone. 2 waiting pilgrim(s) linked to their flight." GA 981's cut-off is now 10:00; date B stays Cancelled |
| 14–15 | Ops → Flights → GA 981, then SV 1821 on date B | GA 981's cut-off reads 10:00 and its collection window moved with it; date B still Cancelled (its new 19:00 / 13:00 times are ignored) |
| 16 | Backend → Data collection → **Verify all 2 matched** | Hafizah Rahman and Amirul Hakim are on MH 151 and verified: 4 more bags at Data Verified |
| 17 | Backend → **From the airline** → `10-airline-documents.csv` | "Airline documents: 18 tag(s) accepted, 4 line(s) refused. 18 bag(s) tagged."; lines 8–11: "SV 1821 · … is cancelled." |
| 18 | Check-in (`CHK-001`) → Assignments | flight cards GA 981, SV 1821 (date A), PK 760, MH 151 — never the cancelled date B |
| 19 | Ops → `02-flight-schedule.csv` again | "0 new, 1 updated, 2 unchanged, 1 closed or cancelled left alone." GA 981 is back at 12:00: the latest file wins |

## Part D · Verified, but no bags (2 minutes)

Files: `docs/test-data/basic/extra/no-area-1…4` (Omar Farooq). Verifying opens the collection, unless something stops it. Import one more traveler whose district is not a
collection area (for example `Nowhere`) in all three files, then **Match & verify**:
1. The row is **Verified** and shows **"No bags yet — The address is not linked to a collection area."**
2. In the **Unmapped address** card pick an area → **Link area**. The bags are created at once; they wait at Data
   Verified until the airline's documents file brings their tags (if it is already in, they are tagged at once).
3. A traveler verified before this change who never booked shows **No collection yet**. Use **Arrange collection**
   on the row, or the bulk button **"Arrange N missing collection(s)"** (it stays inside the filters).
4. An extra bag presented at the door still needs a tag: **"Tag N bag(s) added since verifying"** or Backend → Tags.

---

## Part E · Database and several devices

Every collection is a table in Supabase; each browser keeps a local copy and syncs it every 4 seconds, sending
only what changed. Three things were broken and are now fixed. Test them with **two browsers** (Chrome plus a
private window) — each one is a "device" with its own storage.

**What you must check on every run:** no sync note at the bottom of the screen. If you see
"Not syncing: no connection. Your changes are kept on this device." the browser is offline, "…tables are not
set up yet" means the SQL (E5) was not run, "…refused the key" means the key or permissions are wrong.

### E1 · Two devices verify while apart — **nothing is lost, no duplicate tags**
*Fixed: both devices used to draw the same collection and bag numbers, so the second sync silently overwrote
the first.*

1. Do steps 1–3 (both travelers **not** verified). Open Backend → Data collection in **window 1** and
   **window 2** (private).
2. In window 2: DevTools → Network → **Offline**. Within a few seconds the note "Not syncing: no connection…"
   shows.
3. Window 2 (offline): **Match & verify** Dewi. Window 1: **Match & verify** Siti.
4. Window 2 back **Online**; wait about 10 seconds.
5. **You should see:** **Tags** lists 4 bags with **four different** airline tags (the second device's are
   renumbered). Ops → **Areas** shows **2** collection(s) to do for Aziziyah, not 1. Both windows agree.

> A tag printed or handed out while a device was offline can be renumbered when it reconnects. In the
> demo that is harmless; in real use, reprint after a reconnect.

### E3 · Several tabs of one browser — **nothing is overwritten**
*Fixed: with no signal (or sync off), one tab's save overwrote the other tab's copy and a reload lost the work.*

1. Tab 1: Backend, Tab 2: Ops (both signed in).
2. In Tab 1 verify a traveler. In Tab 2, **without reloading**, change a flight's cut-off.
3. **You should see:** each tab shows the other's change within a moment (it redraws when you are not typing),
   and after a reload of either tab **both** changes are there. This also holds offline.

### E4 · Losing the connection
Go offline in DevTools, work for a minute, go back online. **You should see:** the note appears while offline
and clears by itself; everything you did is in Supabase within ~10 s; other devices receive it.

### E5 · One-time database step (cleanup)
Run `docs/supabase-schema.sql` in the Supabase **SQL Editor** (it is safe to run again). **Newest change: the table
`prohibited_items`. Run the SQL before the new website goes live**, or a device that records an item can no longer share
anything. An earlier change:
it drops the old unused `pending_pickups` column from `collection_areas`. **The sync fixes themselves are in the
website code — they do not need the SQL**, but every device must reload to get them; a device still running the old
code can still overwrite bookings.

### E6 · Read-only checks in the SQL Editor (optional)
```sql
-- every record is unique
select count(*) as rows, count(distinct id) as ids from public.collection_assignments;
select tag_no, count(*) from public.bags where tag_no is not null group by tag_no having count(*) > 1;
select airline_tag_no, count(*) from public.bags where airline_tag_no is not null group by airline_tag_no having count(*) > 1;
```
Expect: `rows = ids`, and the two duplicate queries return **no rows**.

---

## Part F · Automated gates (run before you hand a build over)

```bash
npm run check          # lint + typecheck + unit/e2e (417 pass, 11 todo) + build + seed
npm run test:browser   # 81 Playwright checks in the installed Chrome (about 2 minutes)
```
Both must be green. The browser tests never touch the real database. Sync, the two-device bookings and the
two-tab case are covered by `tests/unit/sync.test.js` and `tests/e2e/apps.spec.js`.

---

## Part G · Known issues (not fixed — do not report again)

* Backend → Data collection: a flight group's **cut-off** shows the device's time in US format, not Riyadh time.
* Backend → Manifest: the **Confirm loaded** button stays after the flight is 2/2 loaded.
* Ops → flight card still says stage "Residence collection" / status "New" after every bag is on the aircraft.
* Traveler → Track my bags: the heading can still say "Handed to Transport" while the bags are Loaded on Aircraft.
* **Demo security only:** anyone with the site can read and change everything, staff PINs included. Use test data.
* The arrival apps (delivery, driver, accommodation, `/arr/*`) have no way to create data, so their screens are
  empty by design.
