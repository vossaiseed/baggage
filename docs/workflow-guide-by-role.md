# Workflow guide — each role's part, step by step

> **The test folders named in this guide were removed.** The current test is `docs/test-data/TEST-PLAN.md` (5 airlines,
> 50 travelers, the normal route). To bring the old folders back: `git checkout 04fe078 -- docs/test-data`

The whole departure workflow, cut up by **who does it**. Every role gets its own numbered steps, what it must
wait for before it can start, what it should see, and **what it hands to the next role**.

Use it two ways:

* **One tester, all roles** — follow the *relay* in section 2 from top to bottom, changing role each time the
  table says so.
* **A team, one tester per role** — everyone opens their own section (3 to 11). Each section starts with
  **"You can start when…"**; do your steps, then tell the next role you are done. This is also the real
  hand-off, so the test doubles as a rehearsal.

Related guides: [`testing-guide.md`](testing-guide.md) is the same run as one table (plus failure cases and
database checks); [`testing-guide-by-role.md`](testing-guide-by-role.md) lists every *case* per role (what each
role must be refused, what it is told). This guide is the **happy path split by role**; the branches at the end of
each section point to the case numbers in the by-role guide.

Staff PIN is **1234**; Admin's second step and the traveler OTP are **123456**. There are no demo accounts on any
login screen — type the IDs below. If you see something other than what a step says, stop and write down the
role, the step number and the exact message.

---

## 1 · What changed in the workflow (why this order)

| Old idea | The workflow now |
| --- | --- |
| Sample travelers, flights and bags were pre-loaded | **No sample data.** The six files you upload *are* the data |
| The Nusuk / airline imports created the flights, with a guessed cut-off | **Ops takes the flight schedule from the airline and uploads it** (Flights → **Import flight schedule**). It is the only thing that makes a flight; a pilgrim whose flight is not in it waits as **Flight not in the schedule** and cannot be verified. Nusuk and Hajj Mission stay with Backend |
| Nusuk and the airline matched a traveler | **The airline file and the Hajj Mission roster must agree.** Nusuk is optional; if it holds the traveler it must agree too |
| Travelers went to a check-in counter | **No counter.** Check-in Staff go to the traveler's residence, check in and tag the bags there, and hand them to Transport |
| A truck was sent to a district | A truck is sent to **buildings** (address stops), and can go as soon as Backend has verified the traveler |
| Check In made up the tag numbers when Backend verified | **The airline sends the tags** (and the boarding passes) in its **documents file**, one line per tag. Backend imports it under **From the airline** and the file is checked line by line; a wrong line is refused with why. The bags reach Tag Assigned as soon as both the file and Match & verify are done, in either order |
| Check In printed the boarding passes and tags; Backend typed how many arrived | **The airline prints both.** They must reach Backend **48 h before the cut-off**. Ops is told when the file is in; Ops **and Backend** are told when some are missing, and warned once when nothing came |
| Check-in Staff typed the last 4 passport characters | They **scan the traveler's Nusuk ID card** (or type its 10-digit number with **Manual entry** when it will not scan), then **scan the boarding pass** and give it to the traveler |
| All bags were weighed, then all were scanned, and the boarding pass came last | **ID → boarding pass → bags.** Each bag is tagged and weighed before the next one. Tags left over from the airline's pack go back to Backend |
| 12 statuses shown to everyone | The Traveler sees **3 stages** (Preparing · On the way · At the airport); staff see the exact status |
| Times were device time in some places | **Riyadh time** everywhere |

---

## 2 · The relay — one bag, nine roles

Do the steps in order. Each role's own steps, with more detail, are in sections 3 to 11 (Admin 3 · Backend 4 · Ops 5 · Traveler 6 · Transport 7 · Check-in 8 · Warehouse 9 · Airport 10 · Monitor 11).

| Flow # | Role | Does | Next role learns it by |
| --- | --- | --- | --- |
| 1 | Admin | imports the airline policy | SV and GA appear in the airline list |
| 1b | Ops | imports the airline's flight schedule | flights SV 1821 / GA 981 now exist; Backend is told |
| 2 | Backend | imports airline → Hajj Mission → Nusuk (optional) | the pilgrims are on their flights |
| 3 | Ops | sets the real cut-offs | flights re-rank P1 / P2; the collection window follows |
| 4 | — | *(removed: travelers no longer book)* | — |
| 5 | Backend | **Verify all**: creates each collection and its bags (at Data Verified, waiting for the airline's tags) | Transport gets "Pickup verified — building"; Check-in sees the customers |
| 6 | Traveler | signs in and follows the bags | — |
| 7 | Backend | imports the airline's documents file (boarding passes + tags) | bags at Tag Assigned; Ops is told "Airline documents received" |
| 8 | Backend | checks **Tags** | 4 tagged bags listed |
| 9 | Transport | dispatches a truck to both buildings | Check-in sees the customers on its flight cards |
| 10–13 | Check-in | goes to each residence: route, identity, weights, tags, hand-over | Transport's stop reads **Ready — 2 bag(s) handed over** |
| 14 | Transport | confirms the count and loads each building | bags `Loaded to Collection Truck` |
| 15 | Transport | departs, arrives at the warehouse | Warehouse sees the truck under Receiving |
| 16 | Warehouse | receives the truck (one truck scan) | bags `Received at Warehouse`, 2-hour clock starts |
| 17 | Transport | sends the airport truck to the screening area | Warehouse sees it on Screening |
| 18 | Warehouse | screens the bags | bags `Screened` |
| 19 | Warehouse | scans the airport truck QR once, ticks the screened bags, types the count | bags `Loaded to Airport Truck` |
| 20 | Warehouse | seals the truck and issues the Transport voucher, which closes the load | Transport **and** the Airport Coordinator are told |
| 21 | Transport | departs (refused without a Transport voucher) | Airport Incoming trucks lists the truck, En route |
| 22 | Airport | scans the truck QR once when it arrives (trip → **Arrived**, Transport is told), records the seal check | offload may start |
| 23 | Airport | offloads (types the count) | bags `Received at Airport` |
| 24–25 | Airport | the SGS officer checks the bags and signs the Transport voucher, once per truck | bags `Handed to Airport Authority`; Backend is told |
| 26 | Backend | confirms loaded per flight | bags `Loaded on Aircraft` |
| 27 | Ops | closes the flight | all operational roles get "Flight SV 1821 closed" |
| 28 | Monitor / Traveler | look at the board / Track my bags | **Loaded on Aircraft** |

**End state:** 4 bags Loaded on Aircraft · SV 1821 completed · about 17 scans · no open exceptions · nothing red in
the browser console.

*Run end to end in a real browser on 15 Dec 2026 against this code (empty store, all nine roles, private profile, no sync): every flow step 1–28 and every role step above passed — 17 scans, 0 exceptions, no console errors.*

### Setup (once, before step 1)

```bash
npm run dev        # → http://localhost:5173  (ES modules need an HTTP server; use Chrome)
```

Open `http://localhost:5173/system-admin/index.html?seed=departure` once. Every console is signed out and the
data is emptied; only 14 staff logins, 3 collection areas, 3 drivers and 3 trucks remain. **No airlines, flights,
travelers or bags — that is correct.**

⚠ `localhost:5173` normally talks to the **shared Supabase database**, so the reset empties it for everyone. Tell
the other testers first, or test privately (see `testing-guide.md` A2).

Work in one tab and change role by changing the URL, or use one tab per role. **Sign out** is in the account menu
(top right); the Traveler signs out from Profile → **Log out**. For a second traveler at the same time use a
private window of another browser, not another tab.

| Role | Open | Sign in |
| --- | --- | --- |
| System Admin | `/system-admin/` | `ADM-001`, PIN, then 2FA |
| Backend Team | `/backend-team/` | `BE-001` |
| Ops Manager | `/operations-manager/` | `OPS-001` |
| Check-in Staff | `/checkin-staff/` | `CHK-001` (every area) |
| Transport Manager | `/transport/` | `TM-001` |
| Warehouse Manager | `/warehouse-staff/` | `WM-001` |
| Airport Coordinator | `/airport-coordinator/` | `APC-001` (JED) |
| Window Monitor | `/window-monitor/` | `MON-001` (read-only) |
| Airline | `/airline-portal/` | `AIR-SV`… and its own password (AD-2b) |
| Traveler | `/pilgrim/` | Nusuk ID + passport → OTP |

### The six files (paste each into its import box)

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
**Airline documents** — Backend → Tags & boarding pass → **From the airline** → **Import airline documents file**
(one line per tag)
```csv
booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no
SV7K2M,A1234567,SV 1821,,BP1821001,0651000001
SV7K2M,A1234567,SV 1821,,BP1821001,0651000002
GA9P4R,B2345678,GA 981,,BP0981001,1261000001
GA9P4R,B2345678,GA 981,,BP0981001,1261000002
```

---

## 3 · System Admin (`/system-admin/`, `ADM-001`)

**Your part:** give the system the airlines' rules. Everything downstream (flights, bag limits, tag validation)
depends on it, so you go first.
**You can start when:** the data has been reset (Setup).

| Step | Do | You should see |
| --- | --- | --- |
| AD-1 | Sign in `ADM-001` + `1234`, then 2FA `123456` | signed in |
| AD-2 | **Airlines** → **Import policy file** → paste the policy CSV → **Import** *(flow 1)* | "Airline policy: 2 added, 0 updated." SV and GA are listed |
| AD-2b | *(only if the airline sends its own files, section 17)* the airline's row → **Create login** → **Create login** → **Copy** → give it to the airline | a card with the address, username (`AIR-SV`) and first password, shown once; the row says **Password not changed** until the airline has signed in |
| AD-3 | **Integrations** → **Test connection** on each adapter | Nusuk / airline feed / Hajj Mission: "OK — No sample records … uploaded as a file." SMS: "OK — Message endpoint answers." |
| AD-3b | *(once)* **Prohibited items** → check the list against your airlines' rules → **Add type**, mark as dangerous, or hide | the Warehouse Manager sees the new list at once |
| AD-4 | *(optional)* **Audit** | an entry for the policy import; "PINs are never recorded" |

**Hands on:** the airline list. Without it Ops' flight schedule is refused (the airline code must be in the policy).
The airline documents messages go to Ops and Backend, not to you.
**Not yours:** travelers and bags — no screen shows them to you.
**Branches:** bad policy file / airline with no policy → `testing-guide.md` C1, C2; Nusuk outage switch → by-role D9.

---

## 4 · Backend Team (`/backend-team/`, `BE-001`)

**Your part:** turn three files into verified travelers, import the airline's documents file (the boarding passes
and the tags) and check it; later, confirm the bags are on the aircraft. You
work at the start, in the middle (if a row says **No bags yet**) and at the very end.
**You can start when:** the airline policy is imported (AD-2) and Ops has uploaded the flight schedule (OP-0).

| Step | Do | You should see |
| --- | --- | --- |
| BE-1 | **Data collection** → **Import airline file** → paste → **Import** *(flow 2)* | "Airline data: 2 rows (2 new)." (Before Ops' schedule it adds "Not in the flight schedule yet: SV 1821, GA 981" and the rows read **Flight not in the schedule**) |
| BE-2 | **Import Hajj Mission file** | "Hajj Mission: 2 rows, 2 new." Both travelers read **matched · To verify** |
| BE-3 | **Import Nusuk file (optional)**. This run uses it for the addresses and the Nusuk IDs; without it the addresses go in the Hajj Mission file | "Nusuk: 2 rows (0 new)." Still **matched** |
| BE-4 | Wait for **Ops (flow 3)** to set the cut-offs | — |
| BE-5 | **Verify all 2 matched** → confirm *(flow 5)* | both **Verified**. Each gets a collection and 2 bags (the airline's allowance), at **Data Verified**: they wait for the airline's tags. The Transport Manager is told "Pickup verified — <building>", once per building |
| BE-5b | When the airline sends its documents file: **Tags & boarding pass** → **From the airline** → **Import airline documents file** → paste (or choose the file) → **Import and verify** *(flow 7)* | "Airline documents: 4 tag(s) accepted. 4 bag(s) tagged." All 4 bags at **Tag Assigned**. The rows read **Printed pack overdue**. When the airline's printed pack arrives, press **Mark received** on the flight: **Received late** here, because OP-1 moved the cut-offs to under 48 h away (on the schedule's own cut-off: **Printed pack to come**, then **Received on time**). Part of a flight only → **Some still missing**, and Ops and you get "Airline documents short". A wrong line is refused and listed with why; the rest go in |
| BE-6 | *(only if a row says **No bags yet**)* clear the reason it gives, for example **Link area** | the bags are created at once (tagged at once if the airline's file is already in) |
| BE-6a | *(only when **Tags** shows **Unused tags to give back**)* take the tag from the collector → **Mark returned** | the tag leaves the list; it can never be used on another bag |
| BE-6b | **Check-in**, while the collectors work | every flight in priority order. Open one to see who needs you; a **Collector waiting** row always comes first. Use **Visit again** for an absent traveler |
| BE-7 | **Tags** *(flow 8)* | "4 tagged bag(s)". Airline tags SV `0651000001`, `0651000002`, GA `1261000001`, `1261000002` (from the airline's file). A "Damaged tag — void & replace" section. There is no Print: the airline prints the tags |
| BE-8 | Much later — after SGS has signed the Transport voucher: **Manifest** → **Confirm loaded** per flight *(flow 26)* | "2 bag(s) → Loaded on Aircraft." (twice) |

**Hands on:** BE-5 → Transport (a building is now dispatchable); BE-8 → Ops (the flight can be closed).
**Not yours:** advancing bags to Checked-in, Screened, Received at Airport… (other roles' steps).
**Branches:** mismatch / missing / fix / reject, unmapped address (**Link area**), boarding-pass verify/fix,
manual confirmation with a reason, a traveler who is not in Nusuk → by-role section 2
(B1–B17, B13 series); filters and the late-bag path alone → `testing-guide.md` C3, D.

---

## 5 · Ops Manager (`/operations-manager/`, `OPS-001`)

**Your part:** take the flight schedule from the airline and upload it, set the real cut-offs before Backend verifies, keep an eye on exceptions, and close the flight at the
end. You are the only role that may work an exception off.
**You can start when:** the airline policy is imported (AD-2). The schedule comes first: it makes the flights.

| Step | Do | You should see |
| --- | --- | --- |
| OP-0 | **Flights** → **Import flight schedule** → paste the schedule (or choose the file) → **Import** *(flow 1b)* | "Flight schedule: 2 new, 0 updated." SV 1821 and GA 981 appear with the cut-off 12:00 on that date. A wrong line refuses the whole file and names the line. Uploading again later updates the cut-offs |
| OP-1 | **Flights** → SV 1821 card **⋯ → Edit** → set the cut-off (Riyadh time) to **now + 10 h** → Save; GA 981 → **now + 14 h** *(flow 3)* | "Saved." SV is **P1**, GA **P2**. **Do this before Backend verifies** — residence collection closes 4 h before the cut-off |
| OP-1b | *(once)* **Areas** → ⋯ → **Edit** → *Truck: minutes from the warehouse* and *between two buildings* | Dispatch uses them at once. Empty = the usual 25 and 10 minutes. After 10 trips in 24 hours the app uses the real time by itself. Raise the number when traffic is heavy: it counts at once |
| OP-1d | *(any time)* **Forecast** | the next 24 hours, flights past their cut-off on top. **At risk** = not late yet, but will be at today's pace: act now. Imported flights are under **Cut-off to confirm** until you enter the real time (**Edit cut-off**) |
| OP-1c | *(any time)* **Flights**: look at the four tiles | **Delayed** first (*Will miss cut-off* or *Behind*, with why), then **On time**, **Completed** (*Ready to close* has the **Closure** button), **Cancelled**. Tap a tile to see only that group |
| OP-1e | *(any time)* **Reports** → **Flight summary** → open a flight | its bags and where they are, and the truck and driver of each part of the journey. **Print** and **Download CSV** are there |
| OP-1f | *(end of the shift)* **Reports** → **Today**, **Yesterday**, **Last 7 days** or **All** | *Right now* shows what still needs you; *What was done* shows the bags of each step, the times and the problems of that period. **Print** gives one page; **Download** gives the files |
| OP-1g | *(once, when more than one person collects)* **Staff** → **New account** → Check-in Staff, a name and an area | "… created as CHK-002 (PIN 1234)." (the next free number) Only Check-in Staff may have several accounts |
| OP-1h | *(after Backend verifies)* **Flights** → a flight's **⋯ → Assign check-in staff** → tick the residences → **Assign N residences** → choose a person → **Assign to …** | the residence shows the name. That person gets one message and sees it first; nobody else can start it. Residences you leave **Not assigned** stay open to everyone in the area. Use the row's ⋯ to change or remove a person. If that person is already on the way you must say why; they are told not to go. At the door it cannot be changed. Share the visits out: one person with too many makes the flight **At risk** and the truck times later. The names are printed on the **Team schedule** |
| OP-1i | **When Do this next says residences are not assigned:** **Assign staff** | it appears once collection has opened and there are two or more Check-in accounts |
| OP-2 | *(any time)* **Exceptions** | everything the other roles raised; empty on a clean run |
| OP-2d | *(any time)* the bell | "Flight not in the schedule: …" when Backend imports a pilgrim whose flight your schedule does not have: ask the airline and upload it |
| OP-2c | *(any time)* the bell | "Airline documents received: …" when Backend imports the airline's documents file ("Airline documents short" when some are missing, also sent to Backend); **"No airline documents yet: …"** (also to Backend) once per flight when they are still missing 48 h before a confirmed cut-off. Call the airline |
| OP-2a | *(any time)* **Prohibited items** | read only: which bags the warehouses scanned, what they found, where it went and how each case ended. Nothing waits for you; every item and every refused bag comes as a message |
| OP-2b | **When Do this next says a bag may miss its flight:** call the warehouse | the bag is still set aside 30 minutes before the last truck. It must be cleared or refused |
| OP-3 | After the flight is **Loaded on Aircraft**: it moves to **Completed** as *Ready to close* → **Closure** on its card | the checklist: every bag accounted for, no High/Critical exception open |
| OP-4 | **Close flight** → note → confirm *(flow 27)* | "SV 1821 closed." All operational roles are notified |

**Hands on:** OP-1 → Backend (verify); OP-4 → everyone.
**Branches:** cancel a flight → rebook → re-tag from Backend → release in Warehouse (by-role O15–O16d); exceptions
lifecycle (O2–O7); staff accounts (O10–O14); reports and CSV (O17).
**Flight schedule cases** (a refused file, pilgrims waiting for their flight, the same flight on two dates, a night
flight, a revised schedule): section 16 and `docs/test-data/flight-schedule/`.

---

## 6 · Traveler (`/pilgrim/`)

**Your part:** follow your bags and see your baggage handover receipt. There is nothing to book.
**You can start when:** Backend has imported the Nusuk file and your flight is in Ops' schedule (OP-0).

| Step | Do | You should see |
| --- | --- | --- |
| TR-1 | Sign in: Nusuk ID `2000000001` + passport `A1234567` → OTP `123456` | signed in; Home shows **Bag tracking** and **Baggage handover receipt** |
| TR-2 | *(optional)* **Profile** → edit contact | only **Flat no., Landmark, Contact phone** are editable → "3 changes saved." |
| TR-3 | After Backend has verified: **Track** | the collection is **Assigned** and 2 bags are listed |
| TR-4 | After Check-in has collected the bags: **Receipt** | the **Baggage handover receipt**: number, handover time, and each bag's airline tag and weight |
| TR-5 | **Track my bags** at any time *(flow 28)* | **three stages** — Preparing · On the way · At the airport — and each bag with its exact status chip. At the end: **Loaded on Aircraft** |

**You are told:** "Your collector is on the way" and "Bags checked in — digital receipt" (each with a simulated SMS).
**Branches:** wrong passport / wrong OTP, contact editing, support message, absent → **Visit me again** → by-role T1–T15.

---

## 7 · Transport Manager (`/transport/`, `TM-001`)

**Your part:** send trucks to buildings, load them, drive them to the warehouse; later take the sealed airport
truck to the airport. You dispatch **and** run the trip — there is no separate Transport Staff role.
**You can start when:** Backend has verified a traveler (BE-5) — you do not have to wait for Check-in.

| Step | Do | You should see |
| --- | --- | --- |
| TM-1 | **Dispatch** → tick **both buildings** → **Send truck to selected** *(flow 9)* | both stops read **Verified**, "0 of 2 bag(s) handed over" → "Truck on its way to 2 building(s)." (TRIP-000001). The truck may leave **before** Check-in has finished |
| TM-0 | *(once)* **Trucks** → **Change size** → how many bags each truck really holds | Dispatch suggests trucks and limits loading by this number, **never more than 50 bags on one truck**, to the warehouse or to the airport. When a truck is full, you and Ops are told to send another one |
| TM-1b | **Send each truck when Dispatch says so.** Every building shows *Ready · drive · send* times and **Later**, **Get ready**, **Send now** or **Late**. The list is in sending order | a truck sent at **Send now** is there 10–15 minutes before loading. The times move by themselves when check-in is faster or slower, or when Ops changes who goes |
| TM-1d | **Take the suggested truck**: each building names a truck and a driver. Tap **Send TRK-00x** beside it. For several buildings on one truck, tick them and use **Send truck to N buildings** | the smallest free truck that takes all the bags. A hotel with more bags than one truck holds gets two: send the first, then the second. Ticked buildings are visited in the order their bags are ready |
| TM-1c | Wait for Check-in to confirm the truck at the building (CI-6c) | a message "Truck TRK-001 is at Al-Safwa Hotel"; the trip changes from **Dispatched** to **Arrived at building** (Dispatch, Collection trips, the trip itself), and its building shows **Arrived** and **Confirmed by Check-in** |
| TM-2 | Wait for Check-in to hand the bags over (CI-6 / CI-7). A stop then reads **Ready — 2 bag(s) handed over** | — |
| TM-3 | **Collection trips** → open the trip card → per building type the counted number (the box starts empty) → **Confirm count & load** *(flow 14)* | "2 bag(s) loaded." twice. A count that does not match Check-in's hand-over is refused for that stop only |
| TM-3b | *(only when several travelers share a building)* it is **one stop**: count the whole pile once and type the total. If more is handed over before you leave, the card asks again for the new bags only | the card names whose bags are in the pile and who is still with check-in. Whoever is not ready when you leave goes back on **Dispatch** for another truck, and Ops is told |
| TM-4 | **Depart for warehouse** → **Arrived at warehouse** *(flow 15)* | "Trip complete — 4 bag(s) from 2 building(s)". The Warehouse Manager is told |
| TM-5 | As soon as the Warehouse has received the load (you are told "Airport truck can go to …"): **Dispatch** → Airport runs → **Dispatch airport truck** *(flow 17)*. Do not wait for screening. Even better: send it while the load is still on the road, when the row says **Send now** | "Airport truck dispatched to the warehouse." (TRIP-000002) |
| TM-6 | After the Warehouse issues the Transport voucher: **Airport trips** → open the run → check that the driver has the signed paper → **Depart** *(flow 21)*. The Airport Coordinator marks the arrival by scanning the truck (AP-0) | "TRV-000002 is on the road — 4 bag(s) in transit." After the scan the trip reads **Arrived** and you get a message. Before that the page says "Waiting for the transport voucher" |
| TM-6b | **Only when the truck breaks down or the driver changes on the road:** Dispatch → **Reroute** → the new truck or driver, the seal fitted to the new truck, the reason | the voucher stays valid and gets a note; the airport is told. Tell the driver to write the change on the paper by hand |
| TM-7 | *(any time)* **Reports** → 24 h / 3 days / All | how many trucks were on time, too early or late, how long bags waited, and the real drive times. **Check-in must scan the truck** (CI-6c): without it a truck cannot be judged and its drive out is not measured |

**Hands on:** TM-4 → Warehouse; TM-6 → Airport.
**Branches:** a driver/truck that is Busy cannot be set Off duty; reroute a trip; building blocked after the
traveler is absent; retired Transport Staff login → by-role section 4 (X1–X16), `testing-guide.md` C5, C7.

---

## 8 · Check-in Staff (`/checkin-staff/`, `CHK-001`)

**Your part:** go to the traveler's residence and do the whole check-in there: confirm who they are, give
them their boarding pass, count the bags, tag and weigh each one, hand the bags to the truck. There is no
check-in counter.
**You can start when:** Backend has verified the traveler (that creates the collection and the tagged bags). `CHK-001` works every collection area, so you see the whole list. Ops can add more people and give each their own residences.

| Step | Do | You should see |
| --- | --- | --- |
| CI-1 | **Assignments** home: flight cards in priority order *(flow 10)* | **P1 SV 1821**, **P2 GA 981**, each with customers, bags to collect |
| CI-2 | Open **SV 1821** → **Siti** → **Start route** → **Arrived — capture location** | "On the way — the traveler has your ETA." → "Arrived — location captured." |
| CI-2b | *(only when Ops has assigned residences)* look at the headings on the flight | **Assigned to you** comes first, then **Not assigned** (anyone may take them), then **Other staff**, folded. A colleague's residence has no Start button: "Assigned to … Ask Operations if you should go instead." |
| CI-3 | Tick **Photo / ID matches the traveler** → scan Siti's **Nusuk ID card**. It will not scan (no card in a demo): **Manual entry** → type `2000000001` → Enter *(flow 11)* | "Nusuk ID matches." → "Identity confirmed." **Show code (demo)** reveals the number |
| CI-4 | **2 · Give the boarding pass**: scan the airline's pass, or **Manual entry** → type `BP1821001` → Enter. Give it to the traveler *(flow 11)* | "✓ BP1821001 given to Siti Rahayu". The Bags card opens only now |
| CI-4b | **3 · Bags**: type **2** in the (empty) count → **Check count**. Then bag by bag: **Manual entry** → the **airline tag** → Enter (**Show code (demo)** reveals it), then its weight `19` → Enter *(flow 12)* | after a scan the cursor is in that bag's weight; after Enter the scanner waits for the next bag. Each row says "Meets the airline’s limit ✓"; Finish says "All counts match ✓" |
| CI-4c | *(only when the traveler brings fewer bags than there are tags)* put aside the tag the card names and give it to Backend | "Give this tag back to Backend: …". That tag is refused on any other bag |
| CI-5 | **Complete check-in** | receipt `RCPT-ASG-000001`; bags `Checked-in`; the traveler is told |
| CI-6 | **Hand bags to Transport** | "2 bag(s) handed to Transport." |
| CI-6b | *(only when several travelers share a building)* use the stop's own button: **Start route for N**, **Arrived: confirm N**, later **Hand N bags to Transport** | one confirmation for the address. Each Nusuk ID, boarding pass and bag is still checked one person at a time |
| CI-6c | When the truck reaches the building: **Truck arrived: scan TRK-001** under the address → scan the truck's QR label (or **Manual entry** and type `TRK-001` or its plate) | "TRK-001 confirmed at Al-Safwa Hotel. Transport has been told." No button = no truck sent yet |
| CI-7 | Repeat CI-2 to CI-6 for **Dewi** (flight GA 981, Nusuk ID `2000000002`, boarding pass `BP0981001`) *(flow 13)* | same results |

**Hands on:** CI-6 → Transport (the stop reads **Ready**).
**Branches:** unverified traveler ("call supervisor" and STOP), wrong Nusuk ID, wrong boarding pass, unused tags, fewer / extra / over-limit
bags, overweight and repack, wrong or duplicate tag, traveler absent and rescheduled → by-role section 3
(C1–C15), `testing-guide.md` C4.

---

## 9 · Warehouse Manager (`/warehouse-staff/`, `WM-001`)

**Your part:** receive the truck, screen the bags, load the airport truck. One scan to receive (the truck), one scan
to load (the airport truck) and a typed count — no bag is scanned.
**You can start when:** Transport has arrived at the warehouse (TM-4). You see only your own warehouse.

| Step | Do | You should see |
| --- | --- | --- |
| WH-1 | **Receiving** → **Start receiving** → Manual entry `TRK-001` → **Receive the bags** *(flow 16)* | "4 bag(s) received." The 2-hour warehouse clock starts. **No per-bag scan** here — after the truck scan every bag on it is listed |
| WH-1b | **Screening** → **Start screening N bag(s)** when you begin | the start time is saved. No bag changes status. **Upcoming** shows when each truck is due and when screening should start |
| WH-1c | **Only when screening finds a problem:** Screening → find the bag by its tag number → **Problem found** on its row (or **Record prohibited item** on Monitor or Screening) → scan the bag's tag when asked, before the first item → **Add item** for each other item → **Removed**, say where it went and name the witness (a photo is optional) → close the bag, screen it again → **Clear bag** | the bag waits under **Set aside** and cannot be loaded. After **Clear bag** it is `Screened`. A dangerous item: do not touch it, call the authorities, then **Removed → Handed to the authorities**; Ops is told, but you do not wait for Ops |
| WH-1d | **When an owner asks for a stored item:** **Prohibited items** → search by tag number or name → **Give back** → write who takes it and check their ID | the record says who took it, and the traveler gets a message |
| WH-1e | **When a bag may not travel at all:** open the set-aside bag → ⋯ → **Refuse bag** → reason and where it is kept. Later: **Prohibited items** → **Refused bags here** → **Return to traveler** (ID and signature) or **Handed to the authorities** (officer and reference) | Ops, Backend and the traveler are told, and the flight can close without the bag. With a dangerous item the traveler is not told |
| WH-2 | **Screening** → **Select all** per flight → **Mark screened** *(flow 18)*. With the truck there, the page says it is at the screening area | 4 bags `Screened` |
| WH-3 | **Loading** → scan the airport truck QR (`TRK-002`, Manual entry), tick the 4 screened bags, type `4`, **Load the picked bags** *(flow 19)*. There is nothing to request | "4 bag(s) loaded (4 on board)." A wrong count loads nothing and opens **Find the difference** — a checklist, not a scanner: tick the bags really on the truck (as many as you counted) → **Load the ticked bags** |
| WH-4 | Close and seal the doors → **Issue transport voucher (4)** → type `SEAL-4471`, tick the driver's ID → **Issue voucher** → **Print voucher** (both copies print at once) → sign as Loading supervisor *(flow 20)* | "Transport voucher TRV-000002 issued. Print it for the driver." Transport **and** the Airport Coordinator are told |
| WH-4b | **Only when something is wrong and the truck is still here:** ⋯ → **Cancel voucher** → reason. Take a bag off with ⋯ → **Take off the truck**, or load more, then issue again | the load is open again. The new voucher is TRV-000002-2. If the bags changed, a new seal is needed. The old one stays in the list with its reason |
| WH-4c | **When someone asks which truck carried a bag:** **All transport vouchers** → type the airline tag. The same page is in Transport → Airport trips, Airport → Incoming trucks and Ops → Reports | the voucher, truck, driver, seal and where the bag is now. **Print** and **Download CSV** are there too |

**Hands on:** WH-1 → Transport (send the airport truck); WH-4 → Transport + Airport.
**Branches:** a bag no longer on the truck blocks the receipt with a High Count Mismatch; holding and returning
bags of a cancelled flight; releasing a rebooked bag; exceptions list (read-only) → by-role section 5 (W1–W12).

---

## 10 · Airport Coordinator (`/airport-coordinator/`, `APC-001`)

**Your part:** scan the truck when it arrives, check the seal, offload, and get the SGS officer's signature on the Transport voucher.
**You can start when:** Transport has departed for the airport (TM-6). You see only your own airport.

| Step | Do | You should see |
| --- | --- | --- |
| AP-0 | When the truck is here: **Incoming trucks** → **Truck arrived: scan TRK-002** → scan its QR label (or **Manual entry**: `TRK-002` or the plate) | the trip changes from **En route** to **Arrived**, Transport is told, and the Seal check opens. Another truck's code is refused |
| AP-1 | Take the paper from the driver and check the Transport voucher number. **Seal check** → read the seal off the door → type `SEAL-4471` → **Record the seal check** *(flow 22)* | "Seal SEAL-4471 matches — start the offload." |
| AP-2 | **Offload** → **Offload this truck** → type `4` → **Receive the bags at the airport** *(flow 23)* | 4 bags `Received at Airport` — no bag is scanned |
| AP-3 | **SGS signature** → **Open the voucher** → check the bags with the SGS officer. A bag they do not take: **SGS refuses it** → reason *(flow 24)* | the bags of both flights on one page |
| AP-4 | Same page: the officer's name → the officer signs in the box with a finger → (optional) photo of the paper → **Sign for 4 bag(s)** *(flow 25)* | "SGS signed for 4 bag(s)." Bags are `Handed to Airport Authority`; Backend is told |

**Hands on:** AP-4 → Backend (BE-8: **Confirm loaded**).
**Branches:** broken or wrong seal, a short offload count, a bag SGS refuses (it stays with Check In), holding a
cancelled flight's bags at the airport, sending the empty truck back → by-role section 6 (A1–A10), `testing-guide.md` C6.

---

## 11 · Window Monitor (`/window-monitor/`, `MON-001`) — read-only

**Your part:** watch. One board, nothing to click except **Full screen** and **Raise to Ops**.
**You can start when:** any time — it is most useful once flights exist.

| Step | Do | You should see |
| --- | --- | --- |
| MO-1 | Sign in | "Board open." The 12-hour window board: flights to watch (late ones on top), each *On time / At risk / Behind / Will miss cut-off* with its window bar; imported flights waiting for a real cut-off are named in one line; **Collection areas**, **Right now** |
| MO-2 | Look at the board at three moments: after Ops sets the cut-offs, mid-run (after the truck is dispatched), after the flight is closed *(flow 28)* | the same flights and counts as the Ops consoles; the numbers move as the other roles work |
| MO-3 | *(optional)* **Raise to Ops** → message → **Send to Ops** | "Ops has been notified." Ops sees it in Notifications |

**Branches:** by-role section 7 (M1–M5).

---

## 12 · Hand-offs at a glance

What each role should see appear **by itself** (within a few seconds on a shared database) after another role acts.

| When this happens | …this role sees it |
| --- | --- |
| Backend verifies a traveler | Transport: notification "Pickup verified — <building>"; Dispatch lists the building as **Verified** |
| Ops uploads the flight schedule | Backend: "Flight schedule uploaded"; waiting pilgrims are linked to their flights |
| An import names a flight that is not in the schedule | Ops: "Flight not in the schedule: <flight>", once |
| Backend imports the airline's documents file | Ops: "Airline documents received: <flight>" (a warning when late); Ops **and Backend**: "Airline documents short" when some are missing |
| The airline marks its printed pack as sent | Backend: "SV sent the printed pack: <flight>" |
| Backend marks the printed pack as received | the airline: "Printed pack received: <flight>" and what is still missing, if anything |
| Every number is on file, the pack is not sent yet | the airline: "All numbers received, now the printed pack: <flight>", once |
| A flight added to the schedule | the airline (portal bell): "<flight>: documents due <when>", once |
| 72 h before the cut-off, something still missing | the airline: "Documents due in N h: <flight>" and what is missing, once |
| 48 h before a confirmed cut-off, nothing from the airline | Ops and Backend: "No airline documents yet: <flight>"; the airline: "Your documents are overdue: <flight>", once |
| 48 h, something received but short | Ops and Backend: "Airline documents short at the deadline: <flight>"; the airline: "Documents incomplete at the deadline: <flight>", once. Only the pack missing: "Printed pack not received at the deadline" and "Your printed pack is overdue" |
| 36 h, still not complete | Ops: "Call the airline: <flight> documents N h overdue" (a warning); the airline: "Urgent: your documents are N h overdue: <flight>", once |
| An airline lists a passenger who is on another airline's flight | the line is refused; Backend: "SV listed 1 passenger(s) of another airline" |
| An airline writes about a flight in its portal | Backend and Ops, each: "SV wrote about SV 1821 · …"; the bell opens the conversation |
| Backend or Ops answers | the airline: "Check In wrote about SV 1821 · …"; it is no longer new for the other Check In role |
| 24 h, still not complete | Ops → Forecast: the flight is **At risk**, "airline documents missing: …" |
| Transport dispatches the truck | Check-in: the customer on its flight card; Transport's own trip lists the stop |
| Check-in hands bags to Transport | Transport: stop reads **Ready — 2 bag(s) handed over** |
| Transport arrives at the warehouse | Warehouse: the truck under Upcoming → Receiving |
| Warehouse receives the collection truck | Transport: "Airport truck can go to Check In Central Warehouse — Makkah" |
| Transport dispatches the airport truck | Warehouse: "Airport truck TRK-001 is at the screening area" |
| Warehouse closes the airport load | Transport: "TRK-001 loaded for the airport"; Airport: "TRK-001 on its way" |
| Transport arrives at the airport | Airport: Seal check lists the truck (right airport only) |
| SGS signs the Transport voucher | Backend: **Confirm loaded** enabled; notification |
| Ops closes the flight | all seven operational roles: "Flight SV 1821 closed" |
| Window Monitor raises to Ops | Ops: notification |

---

## 13 · Rehearsing the boarding pass and tag steps (`docs/test-data/airline-docs/`)

The main run above uses two travelers. To rehearse the airline's documents with their failure cases, start from
empty and load `docs/test-data/airline-docs/` instead (SV 1821 with 7 travelers, GA 981 with 4). Each role does:

| Role | Steps | You should see |
| --- | --- | --- |
| System Admin | AD-2 with `01-airline-policy.csv` | "Airline policy: 2 added, 0 updated." |
| Ops | OP-0 with `01b-flight-schedule.csv` (run `generate.py` first if its date has passed) | "Flight schedule: 2 new, 0 updated." |
| Backend | BE-1 to BE-3 with files 02, 03, 04 | 11 rows each; **11 matched** |
| Ops | OP-1 with SV 1821 = **now + 60 h** and GA 981 = **now + 30 h** | GA 981 is already past its 48 h mark |
| Backend | BE-5 (**Verify all 11 matched**: 22 bags at Data Verified), then BE-5b with `05-airline-documents-part1.csv`, then `06-…-part2.csv`, then `07-…-refused.csv` | part 1: "21 tag(s) accepted. 20 bag(s) tagged.", SV 1821 **Some still missing**, GA 981 **Printed pack overdue**; part 2: SV 1821 **Printed pack to come**, 22 bags at Tag Assigned; **Mark received** on both: GA 981 **Received late**, SV 1821 **Received on time**; refused file: "7 line(s) refused" and a box with each line and why |
| Ops, Backend | the bell (OP-2c) | "No airline documents yet: GA 981 · …" once (Ops also "Call the airline: GA 981 · … documents 18 h overdue"), then "Airline documents short / received" |
| Check-in Staff | CI-2 to CI-6 for each traveler, with the Nusuk ID and boarding pass from `travelers.csv` | as CI-3 to CI-4b. The special cases: Rania Fawzi (another traveler's ID and pass refused), Siti Nurhaliza (3 wrong IDs → High Data Mismatch), Tariq Aziz (no boarding pass: not held), Mona Saleh (pass typed with spaces), Nabil Qasim (**1** bag: one tag goes back to Backend, BE-6a), Huda Mansour (**3** bags: the third waits for Backend → Tags → **Issue tag(s)**, which gives it the spare tag the airline sent) |

The full list with every expected message is `testing-guide.md` → "The airline's boarding passes and tags".

## 14 · Rehearsing prohibited items at screening (`docs/test-data/prohibited-items/`)

To rehearse what the Warehouse Manager does when screening finds something, start from empty and load
`docs/test-data/prohibited-items/` (SV 1821 and PK 760, 10 travelers with 2 bags each). `cases.csv` is the script.

| Role | Steps | You should see |
| --- | --- | --- |
| System Admin | AD-2 with `01-airline-policy.csv` | "Airline policy: 2 added, 0 updated." |
| Ops | OP-0 with `01b-flight-schedule.csv` | "Flight schedule: 2 new, 0 updated." |
| Backend | BE-1 to BE-3 with files 02, 03, 04, then BE-5 (**Verify all 10 matched**), then BE-5b with `05-airline-documents.csv` | **10 matched**; "20 tag(s) accepted. 20 bag(s) tagged."; 20 bags at Tag Assigned |
| Check-in Staff | CI-2 to CI-6 for all ten (2 bags each, under 23 kg) | every traveler Collected and handed to Transport |
| Transport Manager | TM-1 to TM-4 for each building | the loads reach the warehouse |
| Warehouse Manager | WH-1 (receive each load), then WH-1c to WH-1e with `cases.csv`, line by line (the witness is **Omar Saleh**), then WH-2 for the rest | 10 item records; 2 kept in the store; Tahir's bag **Refused at Screening** and handed to the authorities; Nadia's bag **Returned to Traveler**; the other 18 bags Screened |
| Ops | the bell and **Prohibited items** | a message per item (a warning for the petrol and the weapon), every record and bag scan listed, **no exception**; both flights can still close |
| Traveler | Salma Idris, Amina Yusuf → Track | "Items removed from your bag". Imran Qureshi and Tahir Mahmood are told nothing about a dangerous item |

The full list with every expected message is `testing-guide.md` → "Prohibited items at screening".

## 15 · Rehearsing the transport voucher (`docs/test-data/transport-voucher/`)

To rehearse the paper an airport truck travels with, start from empty and load `docs/test-data/transport-voucher/`
(SV 1821 with 12 bags, GA 981 with 8, three airport runs). `cases.csv` is the script, 37 steps in order.

| Role | Steps | You should see |
| --- | --- | --- |
| System Admin | AD-2 with `01-airline-policy.csv` | "Airline policy: 2 added, 0 updated." |
| Ops | OP-0 with `01b-flight-schedule.csv` | "Flight schedule: 2 new, 0 updated." |
| Backend | BE-1 to BE-3 with files 02, 03, 04, then BE-5 (**Verify all 10 matched**), then BE-5b with `05-airline-documents.csv` | **10 matched**; "20 tag(s) accepted. 20 bag(s) tagged."; 20 bags at Tag Assigned |
| Check-in, Transport, Warehouse | the normal path up to WH-2 | 20 bags Screened at WH-MAKKAH |
| Transport Manager | TM-5 for each run (TRK-002 + Idris, TRK-003 + Tariq, TRK-002 + Idris), TM-6 to depart and arrive, TM-6b for the three reroutes | a driver changed before leaving and a truck changed before leaving both cancel the voucher; a truck changed on the road keeps it, with a note |
| Warehouse Manager | WH-3, WH-4 and WH-4b as the steps say, WH-4c at the end | 6 vouchers; the old seal is refused whenever the doors were opened; a new truck is scanned and every bag counted again |
| Airport Coordinator | AP-1 and AP-2 for each truck | no seal shown before the seal check; `SEAL-1002` and `SEAL-2002` match; `SEAL-3009` raises a High **Seal Broken** and the offload still works |
| Ops | Exceptions and Closure for GA 981 | the Seal Broken blocks closing until it is resolved |

The full list with every expected message is `testing-guide.md` → "Transport voucher for the airport truck".

## 16 · Rehearsing the flight schedule (`docs/test-data/flight-schedule/`)

To rehearse Ops' part with the airline's schedule, start from empty and load `docs/test-data/flight-schedule/` (run
`generate.py` first: the dates count from that day). SV 1821 flies on two dates, PK 760 at night, MH 151 is missing from
the first schedule. `cases.csv` is the script, 19 steps in order.

| Role | Steps | You should see |
| --- | --- | --- |
| System Admin | AD-2 with `01-airline-policy.csv` | "Airline policy: 4 added, 0 updated." |
| Ops | OP-0 with the three refused files (`07`, `08`, `09`) | each refused with the line and why; no flight appears |
| Backend | BE-1 with `03-nusuk.csv`, **before** the schedule | every row **Flight not in the schedule**; Ops is told once per departure (OP-2d) |
| Ops | OP-0 with `02-flight-schedule.csv` | 4 new flights, 9 waiting pilgrims linked; Backend is told |
| Backend | BE-2, BE-3, then BE-5 | MH 151's two pilgrims still wait and cannot be verified; 9 verified |
| Ops | cancel SV 1821's second date, then OP-0 with `06-flight-schedule-update.csv` | 1 new (MH 151), 1 updated (GA 981 cut-off 10:00), the cancelled date left alone, 2 pilgrims linked |
| Backend | BE-5 again, then BE-5b with `10-airline-documents.csv` | 2 more verified; 18 tags accepted, the 4 for the cancelled date refused |
| Ops | OP-0 with `02-flight-schedule.csv` again | GA 981 back to 12:00: the latest file wins |

The full list with every expected message is `testing-guide.md` → "The airline's flight schedule (Ops)".

## 17 · Rehearsing the airline portal

> This rehearsal, with its refused lines, uses the removed `airline-portal/` set (see the top of this guide). For the normal
> route use `docs/test-data/TEST-PLAN.md`.

The airline can send its own files through the **airline portal** (`/airline-portal/`). Backend stays the receiver:
the passenger list and the documents go through Backend's own checks; the schedule waits for Ops. Start from empty and
follow `cases.csv` (40 steps; run `generate.py` first, the dates count from that day). Two airlines, so you can see
that each one sees only its own.

| Role | Steps | You should see |
| --- | --- | --- |
| System Admin | **Airlines** → import `01-airline-policy.csv`; **Create login** on SV, then on GA; copy each card | `AIR-SV` and `AIR-GA`, each with a first password shown once |
| Airline SV / GA (two browsers) | sign in with the first password → choose your own → **Save password** | **Choose your own password**, then **My flights**. Admin's Airlines page: **Active** |
| Airline SV | Uploads → flight schedule `03-…-other-airline.csv`, then `02-sv-schedule.csv` | the first refused (a GA line); the second **Waiting for Check In** |
| Ops | Flights → **Schedules from airlines** → Review → **Accept and import** | SV 1821 appears; SV's bell: "Flight schedule accepted" |
| Airline GA → Ops | `04-ga-schedule.csv` → Ops **Refuse** with a reason → `05-ga-schedule-fixed.csv` → Ops **Accept** | GA sees **Refused** and why; then GA 981, cut-off 10:00 |
| Backend | `06-nusuk.csv` | 6 new |
| Airline SV / GA | passenger lists `07-…`, `08-…` | 3 updated each; SV's GA line refused; Backend is told |
| Backend | `09-hajj-mission.csv`, **Verify all** | 6 verified, 12 bags wait for the airline's tags |
| Airline SV | documents `10-sv-documents-part1.csv` → My flights → SV 1821 | 4 accepted, 2 refused with why; **Some still missing**: Huda Mansour 0 of 2 tags, no boarding pass |
| Ops | Flights → SV 1821 → **Edit** → cut-off 20 h from now | Ops' bell: "Call the airline: SV 1821 · … documents 28 h overdue"; SV's bell: "Urgent: your documents are 28 h overdue: SV 1821 · …"; Forecast: SV 1821 **At risk**, "airline documents missing: 1 boarding pass(es), 2 tag(s), the printed pack" |
| Airline SV → Backend → Ops | SV: SV 1821 → **Messages**: "When is the last moment for Huda's tags?"; Backend answers from its bell; Ops opens Flights → **Airline messages** | Backend's and Ops' bells: "SV wrote about SV 1821 · …"; SV's bell: "Check In wrote about SV 1821 · …"; Ops sees both messages and nothing new. The reminders are in the same conversation |
| Airline SV / GA | `11-sv-documents-part2.csv`, `12-ga-documents.csv` | every number is in, 12 bags at Tag Assigned: SV 1821 **Printed pack overdue** (its deadline had passed), GA 981 **Printed pack to come** |
| Airline SV / GA → Backend | SV: SV 1821 → **Mark pack sent**; Backend: From the airline → **Mark received** on both flights | Backend's bell: "SV sent the printed pack: SV 1821 · …"; SV 1821 **Received late** and no longer At risk, GA 981 **Received on time** |

The airline's bell also gets "<flight>: documents due <when>" when Ops accepts its schedule, and "Documents due in N h"
once the cut-off is less than 72 h away and something is missing. Backend sees every upload and its refused lines on
**Tags & boarding pass** → **From the airline** → **Uploads from airlines**; Ops on **Flights** → **Airline uploads**.

## 18 · If a step does not do what it says

Write down: the **role**, the **step number** (for example `TM-3`), the **flow number**, what you clicked, and the
exact message or screen. Then check `testing-guide.md` Part G ("Known issues — do not report again") before
reporting it.
