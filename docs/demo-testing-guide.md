# Demo testing guide — A to Z, role by role

> Uses the **sample data**, which is switched off by default: A2 says how to switch it on for yourself only. To test the
> way the live app starts, from empty with files, use [`docs/testing-guide.md`](testing-guide.md).

A single guided run of the Check In departure demo. You follow **one traveler's two bags** from the
moment her data is verified to the moment they are loaded on the aircraft, and each role does
exactly its own step. Work top to bottom and nothing will be out of order.

* **Stops 1–14** are the run. Do them in order.
* **Part C** holds the branch and failure cases — run them *after* the main pass, they are independent.
* Companion docs: `docs/seeded-travelers.md` (every seeded row), `docs/manual-test-walkthrough.md`
  (the same ground as a terse test matrix for regression passes).

---

## Part A · Before you start

### A1 · Start the server

```bash
npm run dev     # → http://localhost:5173
```

ES modules need a real HTTP server. Opening `index.html` from the filesystem will not work.

### A2 · Switch on and load the sample data

**Switch the sample data on, for yourself only.** It is off by default, and the app shares its data with every device
through Supabase. So turn sharing **off** as well, or the sample records reach everybody:

1. In `shared/config.js` set `demoData: true` **and** `publishableKey: ''`. Never commit this change.
2. Open a **private (incognito) window** and do the whole run in it (A3 opens the tabs).
3. Afterwards close the private window first, then put both values back (`git checkout shared/config.js`, if you had no
   other change in that file).

**Start from clean sample data.** In the private window, open any departure app with `?seed=departure` once:
`http://localhost:5173/pilgrim/index.html?seed=departure`. The data is rebuilt and the parameter is stripped from the
URL. (Same as *Admin → Integrations → Reset demo data* or *Ops → Reports → Reset demo data*.) After a reset every
console signs you out: sign in again. Without step 1 the same address **empties the shared data for everyone**.

### A3 · Open one tab per role and sign them all in

Every app keeps its **own** session key, so all nine tabs can be signed in at the same time. That is
the fastest way to run this guide — you switch tabs instead of signing in and out.

| Tab | URL (`http://localhost:5173/…`) | Sign in as |
| --- | --- | --- |
| Traveler | `pilgrim/index.html` | Nusuk ID + passport + OTP |
| Backend Team | `backend-team/index.html` | `BE-001` Khalid |
| Check-in Staff | `checkin-staff/index.html` | `CHK-001` Omar (every area) |
| Transport | `transport/index.html` | `TM-001` Rashid |
| Warehouse Manager | `warehouse-staff/index.html` | `WM-001` Faisal (WH-MAKKAH) |
| Airport Coordinator | `airport-coordinator/index.html` | `APC-001` (JED) |
| Window Monitor | `window-monitor/index.html` | `MON-001` Noor |
| Ops Manager | `operations-manager/index.html` | `OPS-001` Layla |
| System Admin | `system-admin/index.html` | `ADM-001` Zaid (then 2FA) |

| Credential | Value |
| --- | --- |
| Staff PIN — every role | `1234` |
| Traveler OTP and Admin 2FA | `123456` |

The tabs of one browser follow each other by themselves within a few seconds. A page waits while you are typing in it;
press **F5** if one looks behind.

One tab per role, with no exceptions: Transport Staff used to share the Transport tab, but the role
was retired — `TM-001` now dispatches a trip **and** runs it, so you never sign out of this tab.

### A4 · How to scan without a scanner

Every scan screen uses the one shared scanner component. Click **Manual entry**, type the code, press
**Enter**. The hint above the box always tells you what it wants right now — *Scan the Nusuk ID card*,
*Scan the boarding pass*, *Scan airline tag*, *Scan truck QR*. (A manual entry is logged with method `MANUAL`; a real handheld
would log `HANDHELD`. Both are valid.)

### A5 · Where every code you need comes from

| Code | Looks like | Where to read it |
| --- | --- | --- |
| Airline tag | `0651000013` | Given by the airline when Backend verifies (stop 4). If Siti is the first traveler verified after a reset, hers are **`0651000013`** and **`0651000024`**. Backend → Tags lists every one. |
| Nusuk ID · boarding pass | `2000000001` · `BP-SV1821-001` | Printed on the card and on the airline's pass. At the door, **Show code** `demo` reveals each one, and each bag's airline tag. |
| Truck QR | `TRK-001` or `RBL 1001` | The truck id or its plate, or the label printed from Transport → Trucks → **Print QR**. Anything else is refused. |
| Seal number | `SEAL-4471` | You invent it at stop 10 and type the same one at stop 12. |

Any time you want the live truth, in the browser console:

```js
JSON.parse(localStorage.rabel_v7).bags
  .filter(b => b.flight_id === 'FLT-SV-1821')
  .map(b => `${b.airline_tag_no} | ${b.status}`)
```

### A6 · Who you are following

| | |
| --- | --- |
| **Traveler** | Siti Rahmah · Nusuk `2000000001` · passport `C1234567` · booking `SVK7Q1` |
| **Flight** | SV 1821 (`FLT-SV-1821`) JED → CGK · cut-off ≈ 6 h after you seeded |
| **Residence** | Al-Safwa Hotel, flat 412, Aziziyah → area Aziziyah, warehouse WH-MAKKAH, airport JED |
| **Bags** | 2, on file as Declared; her collection is already arranged. Nobody books |
| **Her chain of custody** | `CHK-001` → `TM-001` → `WM-001` → `TM-001` → `APC-001` → `BE-001` |

### A7 · The 14 stops at a glance

Several roles appear more than once — that is the real workflow, not a mistake in the guide. The
Transport Manager dispatches a truck, drives it, dispatches the next one and drives that one too
(four stops); a warehouse receives before it loads, so the Warehouse Manager comes back.

| Stop | Role | Account | What happens | Bag status after |
| --- | --- | --- | --- | --- |
| 1 | System Admin | `ADM-001` | Check the day's settings | — |
| 2 | Ops Manager | `OPS-001` | Read the day's picture | — |
| 3 | Traveler | Siti | Look at her bags | **Declared** |
| 4 | Backend Team | `BE-001` | Verify the data; the bags are tagged in the same click | **Data Verified** → **Tag Assigned** |
| 5 | Check-in Staff | `CHK-001` | Check in and tag at the residence | **Checked-in** |
| 6 | Transport Manager | `TM-001` | Dispatch the collection truck | — |
| 7 | Transport Manager | `TM-001` | Load and drive to the warehouse | **Loaded to Collection Truck** |
| 8 | Warehouse Manager | `WM-001` | Receive and screen | **Received at Warehouse** → **Screened** |
| 9 | Transport Manager | `TM-001` | Dispatch the airport truck | — |
| 10 | Warehouse Manager | `WM-001` | Load the airport truck, issue the transport voucher | **Loaded to Airport Truck** |
| 11 | Transport Manager | `TM-001` | Drive, arrive | **In Transit to Airport** |
| 12 | Airport Coordinator | `APC-001` | Seal check, offload, SGS signature | **Received at Airport** → **Handed to Airport Authority** |
| 13 | Backend Team | `BE-001` | Reconcile the manifest, confirm loaded | **Loaded on Aircraft** |
| 14 | Monitor · Ops · Admin · Traveler | — | Verify the trail, see what closing needs | — |

The 12 statuses move **forward only, one step at a time**. No screen anywhere can skip one.

---

## Part B · The run

### Stop 1 · System Admin — check the day's settings

**Tab:** `system-admin/index.html` · **Sign in:** `ADM-001` / `1234` → 2FA `123456`
**Menu:** Accounts · Roles · Integrations · Airlines · Prohibited items · Audit

| # | Do | Expect |
| --- | --- | --- |
| 1.1 | **Accounts** | One **active** account per role (8). **Show disabled (n)** reveals `TS-001` and `TS-002`, "Moved to Transport Manager". No Group Ameer, no check-in counter staff. |
| 1.2 | **Roles** | Nine role cards, generated from the role presets so they cannot drift from the code. Window Monitor is marked read-only. |
| 1.3 | **Integrations** → *Test connection* on Nusuk / Airline feed / Hajj Mission / SMS | Each gives a real answer (Nusuk 14 travelers, Hajj Mission 13 on its list) in place of "Never tested." |
| 1.4 | **Airlines** | SV 2+2 / 23 kg / BTIC `065`, GA 2+1 / 20 kg / `126`, PK 2+0 / 23 kg / `214`, feed *Not connected*. **Import policy file** and **Add airline** are here. |
| 1.5 | **Prohibited items** | The item types the warehouse can record. They can be added, hidden or marked dangerous, not renamed or deleted. |
| 1.6 | **Audit** | Entries from the seed; filters by role/action work. |

### Stop 2 · Ops Manager — read the day's picture

**Tab:** `operations-manager/index.html` · **Sign in:** `OPS-001` / `1234`
**Menu:** Flights · Forecast · Exceptions · Prohibited items · Areas · Staff · Reports · Closure

| # | Do | Expect |
| --- | --- | --- |
| 2.1 | **Flights** | Four tiles: Delayed 0 · On time 4 · Completed 0 · Cancelled 1. SV 1821 is P1 with 6 bags; SV 1944 is **Cancelled** (8 bags). Counts exclude pre-v7 "Legacy" bags. |
| 2.2 | **Forecast** | Tiles *Will miss cut-off · Behind · At risk · On time*, then the next 24 hours, earliest cut-off first; SV 1821 at the top, all On time. |
| 2.3 | **Areas** | Aziziyah / Al-Awali / Shisha, each On time with its collections to do, and a note that 1 traveler has no collection area (Noor Fatima, C6). |
| 2.4 | **Exceptions** | "Nothing open — every exception has been worked off." This is the only console that can resolve one. |

Leave this tab open. Everything you break later should surface here.

### Stop 3 · Traveler — track the bags

**Tab:** `pilgrim/index.html` · **Sign in:** `2000000001` / `C1234567` → **Continue** → OTP `123456`

**Travelers do not book.** Check In arranges the collection when Backend verifies the data.

| # | Do | Expect |
| --- | --- | --- |
| 3.1 | **Home** | Flight SV 1821, its cut-off, the baggage allowance, **Bag tracking** and **Baggage handover receipt**. No booking button. Tabs: Home · Track · Receipt · Support · Profile. |
| 3.2 | **Profile** → change flat no. / landmark / phone | Saves; name, passport, flight and building are read-only. |
| 3.3 | **Track** | Three stages: *Preparing · On the way · At the airport*, and two bags, each with its exact status (**Declared**). |

Keep this tab and watch every status land.

### Stop 4 · Backend Team — verify the data

**Tab:** `backend-team/index.html` · **Sign in:** `BE-001` / `1234`
**Menu:** Dashboard · Data collection · Check-in · Tags & boarding pass · Manifest

| # | Do | Expect |
| --- | --- | --- |
| 4.1 | **Data collection** (*Sync Nusuk*, *Sync Hajj Mission* and *Import airline file* are here) | 14 travelers, one card per flight, already filled by the seed. A traveler is **matched** only when Nusuk, the airline **and** the Hajj Mission agree. Switch between *By flight / By airline / By Nusuk source / By collection area*: the numbers agree. |
| 4.2 | Find **Siti Rahmah** → **Match & verify** | "Verified — collection arranged, 2 bag(s)." Her bags go **Declared → Data Verified → Tag Assigned** in one click: the airline's tags are requested, assigned and released. Nothing to import or release by hand. (**Verify all N matched** does everyone; leave it for later, so her tag numbers stay as in A5.) |
| 4.3 | **Tags & boarding pass** → **Tags** | One card per flight, listing every tagged bag; SV 1821 shows `0651000013` and `0651000024`. Search and flight filter work. There is no import and no Print: the airline prints the tags. |
| 4.4 | **Boarding pass** tab | Ahmad Yusuf and Mariam Khan are **Flagged** (their copy differs from the airline's). Leave them for Part C. |
| 4.5 | **From the airline** tab → **Import airline documents file** → a CSV `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no`, one line per tag (see `docs/testing-guide.md` A5) | All four live flights read **Overdue** on the sample data, because their cut-offs are less than 48 h away. After the import the flight reads received late (or short); Ops is told (Ops and Backend when short). On the sample data the bags already carry simulated tags, so use new tag numbers. |
| 4.6 | **Check-in** | The check-in desk: SV 1821 first, with the travelers who need Backend. |
| 4.7 | Transport tab, the bell | A pickup message for Al-Safwa Hotel. Verifying is what lets Transport send a truck there. |

### Stop 5 · Check-in Staff — at the traveler's residence

**Tab:** `checkin-staff/index.html` · **Sign in:** `CHK-001` / `1234` (Omar, every area)
**Menu:** Assignments · Exceptions · Handover

There is no check-in counter in this system. The staff member goes to the residence, checks the bags
in there, and hands them to Transport at the pickup point.

| # | Do | Expect |
| --- | --- | --- |
| 5.1 | **Assignments** → tap **SV 1821** | The home shows one card per flight, most urgent first (P1 SV 1821). The flight page lists its 3 customers, by residence or by route. Siti: *Boarding pass verified*, 2 bags, 2 tags ready. |
| 5.2 | Open Siti → **Start route** | **En Route** with an ETA; the traveler gets an in-app notice and an SMS — check her tab. |
| 5.3 | **Arrived — capture location** | **Arrived**, GPS recorded (simulated if the browser blocks location). |
| 5.4 | **1 · Confirm identity**: tick *Photo / ID matches the traveler*, then scan the **Nusuk ID card**: **Manual entry** → `2000000001` → Enter | "Nusuk ID matches." → **1 · ID confirmed**, "Verified by Backend ✓". There is no passport box. A traveler Backend has **not** verified shows **Call supervisor — stop** instead. |
| 5.5 | **2 · Give the boarding pass**: **Manual entry** → `BP-SV1821-001` → Enter, then give the pass to the traveler | "✓ BP-SV1821-001 given to Siti Rahmah". Until then the Bags card reads "Opens when the boarding pass is given." Another traveler's pass is refused. |
| 5.6 | **3 · Bags**: how many bags? `2` → **Check count** | "Count matches." One row per bag appears. |
| 5.7 | Bag by bag: **Manual entry** → the bag's airline tag → Enter, then its weight → Enter (`20`, then `21`). **Show code** `demo` on the row reveals the tag | One scan per bag. After the scan the cursor is in that bag's weight; after Enter the scanner is ready for the next bag. Each row reads "✓ Meets the airline’s limit (max 23 kg)". Type `25` to see the row turn red with **Repack required**, then correct it. A repeated tag is refused as **Duplicate**. There is no Save button. |
| 5.8 | **Finish** card | 2 bags, 2 tagged, 2 weighed, "All counts match ✓". While something is missing it says what, for example "Bag 2 has no weight". |
| 5.9 | **Complete check-in** | Bags **Tag Assigned → Checked-in**. Receipt `RCPT-ASG-…` plus SMS; the assignment becomes **Collected**. Siti's **Receipt** tab lists both tag numbers. |
| 5.10 | **Hand bags to Transport** | "2 bag(s) handed to Transport." Assignment **Handed to Transport**; Al-Safwa Hotel reads **Ready** on Transport's Dispatch screen. |
| 5.11 | When the truck is at the building (after stop 6): **Truck arrived**, scan its QR | The arrival time is recorded and Transport is told. Loading does not wait for it. |

### Stop 6 · Transport Manager — dispatch the collection truck

**Tab:** `transport/index.html` · **Sign in:** `TM-001` / `1234`
**Menu:** Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports

| # | Do | Expect |
| --- | --- | --- |
| 6.1 | **Dispatch** | Buildings waiting for a truck, grouped by area. **Al-Safwa Hotel** reads **Ready**, 2 of 2 bags handed over, with a suggested truck and driver. A verified building can be sent a truck even before check-in arrives. |
| 6.2 | Tick **Al-Safwa Hotel**, pick **Hamza Qureshi** + **TRK-001** → **Send truck to 1 building** | "Truck on its way to 1 building(s)." Trip created, driver + truck go **Busy**, the building leaves the list. One truck can take several buildings of the **same area**. |
| 6.3 | **Drivers** / **Trucks** | DRV-001 and TRK-001 are Busy, "On an active trip", with no *Set off duty* until the trip is rerouted. *Print QR* and *Change size* are on Trucks. |
| 6.4 | **Window board** | Read-only per-area rows — the same numbers and words the Dispatch screen shows. |

### Stop 7 · Transport Manager — run the collection trip

**Same tab, same sign-in.** Dispatching and driving are both yours now. Open **Collection trips**
from the menu.

| # | Do | Expect |
| --- | --- | --- |
| 7.1 | **Collection trips** → open the trip | One card per building: who handed over, how many bags. |
| 7.2 | Count the bags, type `2` in the (empty) box → **Confirm count & load** | "2 bag(s) loaded." Bags **Checked-in → Loaded to Collection Truck**. Typing `1` instead loads nothing, raises a **Count Mismatch** and blocks **that building only**; the right count then loads it. |
| 7.3 | **Depart for warehouse** | Trip **En Route**; the Warehouse Manager is notified. |
| 7.4 | **Arrived at warehouse** | "Arrived — trip complete." Driver + truck **Available** again. |

### Stop 8 · Warehouse Manager — receive and screen

**Tab:** `warehouse-staff/index.html` · **Sign in:** `WM-001` / `1234` (Faisal, WH-MAKKAH)
**Menu:** Monitor · Upcoming · Receiving · Screening · Loading · Holding · Prohibited items · Exceptions

**No bag tag is scanned here.** The truck is scanned once and the bags are counted.

| # | Do | Expect |
| --- | --- | --- |
| 8.1 | **Upcoming** → **Receive this truck** | The inbound collection truck is listed, most urgent flight first. |
| 8.2 | **Receiving** → **Start receiving** → scan `TRK-001` (or `RBL 1001`) | Accepted once; any other value is refused. |
| 8.3 | Read the list | Every bag on the truck: airline tag, traveler, flight, weight. |
| 8.4 | **Receive the bags** | "2 bag(s) received." Bags **Loaded to Collection Truck → Received at Warehouse**; the 2-hour clock starts. If a listed bag is no longer on the truck, a High **Count Mismatch** names it and the receipt is blocked. |
| 8.5 | **Monitor** | Per-flight stage counts and the 2 h warehouse timer — amber at 90 min, red at 120 min. |
| 8.6 | **Screening** → select both bags → *Mark screened* | "2 bag(s) screened." Bags **Received at Warehouse → Screened**. **Problem found** sets one bag aside instead (prohibited items). Cancelled-flight bags are left out. |
| 8.7 | — | Nothing to request: Transport is told when the load is received, and may send the airport truck before screening is done. |

### Stop 9 · Transport Manager — dispatch the airport run

Back to the Transport tab: **Dispatch** → **Airport runs** → driver **Idris Mwangi**, truck **TRK-002**
→ **Dispatch airport truck**. One airport truck at a warehouse at a time; the next can be sent once this one has left.

### Stop 10 · Warehouse Manager — load the airport truck

Back to the Warehouse tab.

| # | Do | Expect |
| --- | --- | --- |
| 10.1 | **Loading** → scan the **truck** (`TRK-002`) | Step 2 opens. Bags are not scanned. |
| 10.2 | Tick the 2 screened bags, count them on the truck, type `2` → **Load the 2 picked bags** | "2 bag(s) loaded (2 on board)." Bags **Screened → Loaded to Airport Truck**. A wrong count loads nothing, raises a **Count Mismatch** and opens a checklist to find the difference. |
| 10.3 | **Issue transport voucher (2)** → seal `SEAL-4471`, tick the driver's ID → **Issue voucher** → **Print voucher** | "Transport voucher TRV-… issued." The load is closed; Transport **and** the Airport Coordinator are told. |

### Stop 11 · Transport Manager — drive to the airport

Transport tab. Open **Airport trips** and open the trip.

| # | Do | Expect |
| --- | --- | --- |
| 11.1 | **Depart** (only with a valid transport voucher) | "TRV-… is on the road — 2 bag(s) in transit." Bags **Loaded to Airport Truck → In Transit to Airport**. The seal was typed by the warehouse; Transport types nothing. |
| 11.2 | Nothing more: the Airport Coordinator scans the truck when it arrives (12.1) | The trip turns **Arrived** and Transport gets a message. |

### Stop 12 · Airport Coordinator — offload, hand over, voucher

**Tab:** `airport-coordinator/index.html` · **Sign in:** `APC-001` / `1234` (JED)
**Departure menu:** Dashboard · Incoming trucks · Seal check · Offload · SGS signature · Exceptions · Handover

| # | Do | Expect |
| --- | --- | --- |
| 12.1 | **Incoming trucks** → **Truck arrived: scan TRK-002** | The trip turns **Arrived** and the Seal check opens. Before the scan: the run from Makkah with its transport voucher number, bag count and flight. The seal number is not shown before the check. |
| 12.2 | **Seal check** → read the seal off the door, type `SEAL-4471` → **Record the seal check** | "Seal SEAL-4471 matches — start the offload." A wrong or broken seal raises a High **Seal Broken** and tells Ops. The offload is **not** blocked, but the flight cannot close while that exception is open. |
| 12.3 | **Offload** → **Offload this truck** | The count box. The truck was scanned in 12.1; no bag is scanned. |
| 12.4 | Count the bags, type `2` → **Receive the bags at the airport** | "2 bag(s) received at the airport." **In Transit to Airport → Received at Airport**; driver and truck free. A wrong count receives nothing, raises a High **Count Mismatch** and opens the checklist. |
| 12.5 | **SGS signature** → **Open the voucher** | The truck's Transport voucher with its bags, by airline tag. Nothing to scan. |
| 12.6 | Officer `A. Officer` → sign in the box with the mouse or a finger → **Sign for 2 bag(s)** | "SGS signed for 2 bag(s)." Bags **Received at Airport → Handed to Airport Authority**. |
| 12.7 | **Print** on the same page | The voucher carries **Signed by SGS**: name, time, bags and the signature. |

### Stop 13 · Backend Team — close the line

Backend tab.

| # | Do | Expect |
| --- | --- | --- |
| 13.1 | **Manifest** → SV 1821 | "Airline feed connected"; 2 bags signed by SGS, 2 in the airline manifest. |
| 13.2 | **Confirm loaded** | Bags **Handed to Airport Authority → Loaded on Aircraft** — the 12th and final status. |

### Stop 14 · Verify the trail, and what closing needs

| # | Tab | Do | Expect |
| --- | --- | --- | --- |
| 14.1 | Traveler | Siti's **Track** | Both bags **Loaded on Aircraft**, stage *At the airport*. |
| 14.2 | Window Monitor | `window-monitor/index.html` as `MON-001` | One read-only wall board: the same flight counts as Ops, the areas, the exception totals. Full-screen button, 30 s refresh, and no action anywhere except **Raise to Ops**. |
| 14.3 | Ops | **Flights** → SV 1821 → **Bags & details** | The counts agree with the monitor exactly — both read the same model. |
| 14.4 | Ops | **Reports** → **Export bags CSV**, then exceptions and scans | CSVs download. The bag ledger carries the full 12-step history and every scan carries a method. |
| 14.5 | Ops | **Closure** | SV 1821 is **not** ready: Asif Karim's and Fatima Noor's 4 bags have not moved. That is right, a flight closes only when every bag is accounted for. To see one close, rack all 8 bags of SV 1944 (C22), then **Closure** → SV 1944 → **Checklist** → **Close flight**. Do it after C23 and C24. |
| 14.6 | Admin | **Audit** | The whole run: verifying, tags, check-in, every bag status, the voucher and the manifest. |

**That is the A-to-Z pass.** One traveler, 12 statuses, 9 roles. Each bag tag is scanned once, at the residence; after
that the truck is scanned and the bags are counted.

---

## Part C · Branch and failure cases

Run these after the main pass. Each is independent and most need a *different* traveler rather than a
fresh reset — the seed deliberately leaves one traveler set up for each case.

### Traveler

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C1 | Over the airline limit | `BE-001`, then `CHK-001`: Verify Rizwan Ahmed (PK 760), then at the door give the boarding pass and count `3` | PK allows 2 + 0: the third bag stays with the traveler and **Over Airline Limit** is raised. |
| C2 | Visit again | After "Traveler absent" (C14), as Fatima (`2000000003` / `A09876543`): **Track** → **Visit me again** | "We will visit you again." The collection goes back to **Assigned**. |

### Backend Team

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C3 | Data mismatch — name | **Data collection** → Dewi Lestari → **Fix the mismatch** (pick the right source + a reason) | Re-verifies. Verify is refused while the row is still mismatched. |
| C4 | Data mismatch — passport | Hassan Ali → **Fix the mismatch**, or **Reject & notify Ops** | Fix clears it; reject sends a note to Ops. |
| C5 | Missing from a source | `BE-001`: Khalid Rahman (`2000000013`) and Mariam Khan (`2000000008`) | Listed **missing**: Khalid from the airline's data, Mariam from the Hajj Mission list. Neither can be verified until that record exists. |
| C6 | Unmapped address | `BE-001` → Data collection: Noor Fatima → **Match & verify**, then **Link area** | "Verified — no bags yet. The address is not linked to a collection area." Linking the area arranges the collection and creates and tags 2 bags. |
| C7 | Boarding-pass fix | **Boarding pass** → Ahmad Yusuf → **Fix & re-verify** with a reason | Verified, flag cleared. |
| C8 | No airline tags | automated only: The sample airlines can all issue tags, so this cannot be shown by hand (`tests/unit/departureFlow.test.js`) | The bags wait at **Data Verified**, listed on Backend → Tags under **Waiting for an airline tag** with **Issue tag(s)**, and Ops is told once. There is no other tag to use instead. |
| C9 | Damaged tag | After C13: **Tags** → **Void & replace** | Old tag **Void**; a spare from the same batch if there is one, else a new tag from the airline. The request closes. |
| C10 | Nusuk outage fallback | **Admin → Integrations → Simulate outage** on Nusuk, then Backend → **Verify from flight data** with a reason | Only works while Nusuk is down and only for a traveler Nusuk never returned. Bags advance to Data Verified, Ops is notified. When Nusuk returns and disagrees, the traveler comes back as **recheck**. |
| C11 | Manifest gap | Set the console switch below, then **Manifest** | The gap is shown. Confirming by hand demands a reason; **Notify Ops** raises a High *Manifest Gap*. |
| C12 | No airline feed | **Manifest** → PK 760 | PIA reads *Not connected*; a manual confirmation with a reason is the only route. |

### Check-in Staff

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C13 | Damaged tag at the residence | Bag row ⋯ → **Report damaged tag** | A request lands in Backend → Tags. Continue at C9. |
| C14 | Traveler absent | `CHK-001`: Fatima Noor (`2000000003`): *Start route* → *Traveler not at residence* → **Mark absent** | **Traveler Absent** exception. **Visit again** for staff, and **Visit me again** on the traveler's Track, while collection is open; after that Ops is notified instead. |
| C15 | Not verified by Backend | As `CHK-001`, Asif Karim (`2000000002`), before Backend verifies them → **Start route** → **Arrived** | *Call supervisor* and a full stop. Check-in cannot continue; Ops is notified. |
| C16 | Extra bag | After the boarding pass, count one bag more than expected, within the airline's extra limit → **Check count** | An extra bag is created, "Waiting for a tag from Backend", and a tag request goes to Backend → **Issue tag(s)**. |
| C17 | Fewer bags | After the boarding pass, count fewer than expected | The missing bags are withdrawn and a **Count Mismatch** is raised (none when the expected number was only the airline's allowance). The tags of the bags not brought become **Unused**: the card says which to give back to Backend, the scanner refuses them, and Backend → Tags lists them under **Unused tags to give back** → **Mark returned**. |
| C18 | Repack | Type a weight over the airline maximum | The row turns red, "Repack required", and Finish reads "Bag N is over the weight limit: repack it" until it is re-weighed under the limit. |
| C19 | Bad scans | At the bag scanner at the door type `12345`, then a tag from another flight, then repeat a good one | **Invalid format** → **Wrong flight** → **Duplicate**. Each writes a ScanEvent and a deduped exception. |

### Transport

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C20 | Count mismatch on load | `TM-001` → **Collection trips** → trip → type a number other than what was handed over | **Count Mismatch** raised; nothing is loaded and **that building only** is blocked until the right count is typed. |
| C21 | Reroute | `TM-001` → **Dispatch** → **Reroute** an active trip with a new driver/truck + reason | "Trip rerouted." A replaced truck goes Off duty, a replaced driver goes back to Available; logged in the reroute log and in Reports. |

### Warehouse Manager

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C22 | Cancelled flight → holding | **Holding** → SV 1944's 8 seeded bags → select → **Move to holding** (a rack is required) | Bags **Held – Cancelled Flight** in the separate holding area. Only cancelled-flight bags may be held. |
| C23 | Return to traveler | **Holding** → **Return to traveler** with the ID check + signature | **Returned to Traveler**. |
| C24 | Rebook and re-enter the line | Ops → Flights → Cancelled → SV 1944 → **Rebook N held bag(s)** → SV 1821 → **Rebook selected**. Backend → Tags → **Rebooked bags — new tag needed** → **Issue new tag(s)**; then Warehouse → Holding → **Release back to the line** | The old tag is voided, the bag gets a new one and rejoins at the stage it was held from ("… is back on the line at “Received at Warehouse”."). |

### Airport Coordinator

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C25 | Broken seal | `APC-001` → Seal check: Type a different seal, or tick *The seal is broken, cut or missing* | High **Seal Broken** exception and Ops told. The offload goes on; the flight cannot close until Ops resolves it. |
| C26 | SGS refuses a bag | `APC-001`: On a fresh run, before signing: **SGS refuses it** → reason → sign for the rest | The refused bag stays with Check In, a High **Count Mismatch** names it and Ops is told. After a note, **SGS takes it now** and a second signature clears it. |

### Ops Manager, Window Monitor, System Admin

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C27 | Exception lifecycle | **Exceptions** → **Assign an owner** → **Add a note** → **Escalate** → **Resolve** → **Close** → **Reopen** | Severity climbs to a Critical ceiling. **Only Ops** can work an exception off; every other role can raise and read. |
| C28 | Cancel fan-out *(do this last — it changes a live flight)* | **Flights** → **Cancel flight** on a live flight, give a reason and type the flight code | No bag moves. Future collections go **Cancelled**; all seven operational roles and every affected traveler are notified in-app and by SMS; bags already in the line appear in the warehouse or airport holding queue. |
| C29 | Move a cut-off | **Flights** → ⋯ → **Edit cut-off** → **Save** | "Saved." The 12 h window is worked out again. If collection has already closed under the new time with visits still to do, the message says how many, and Check-in and Ops are told. |
| C30 | Permissions | Sign in as `MON-001` and hunt for a button; open `#/receiving` as `TM-001`; open `#/flights` as `WM-001`; try to sign in as `TS-001` | The Monitor can only **Raise to Ops**. Every out-of-role route redirects to that role's own home, and `TS-001` is refused with *Moved to Transport Manager*. |
| C31 | Legacy routes | Visit `#/appointments` (check-in), `#/storage` (warehouse), `#/cutoffs` (ops), `#/users` (admin) | All redirect to `#/`. Old data stays visible only where it is labelled **Legacy**. |
| C32 | Theme | Top-bar toggle, then the account menu's light / dark / system control | Persists per device, survives **Reset demo data**, and the login screen is already themed. Tag, receipt and manifest previews stay white in dark mode — they stand for printed paper. |

Console switch used by C11 and C26 — set it, then reload that app's tab:

```js
const s = JSON.parse(localStorage.rabel_v7);
s.simulated = { ...(s.simulated || {}), voucherDrops: { 'FLT-SV-1821': ['0651000024'] } };
// or: manifestDrops: { 'FLT-SV-1821': ['0651000024'] }
localStorage.rabel_v7 = JSON.stringify(s);
```

---

## Part D · Automated gates

Run these alongside the manual pass:

```bash
npm run check          # lint + typecheck + unit/e2e tests + import/asset check + seed validation
npm run test:browser   # Playwright: all 13 apps boot with zero console errors, route guards, ?seed=departure
```

When a manual step in Part B fails, `tests/e2e/departure-line.test.js` is the fastest triage — it
drives one bag through all 12 statuses and asserts the status order, that each step was set by a role
the permission rules allow, and that every scan carries its method.

---

## Part E · Sign-off

| Stop | Role | Covered |
| --- | --- | --- |
| 1 | System Admin | accounts · roles · integrations · airline policy · item types · audit |
| 2 | Ops Manager | flights · forecast · areas · exceptions |
| 3 | Traveler | login · profile edit · tracking |
| 4 | Backend Team | three-source match · verify and tag in one step · tags · boarding pass · airline documents |
| 5 | Check-in Staff | route · identity · boarding pass · count · tag and weight per bag · receipt · hand-off |
| 6, 7, 9, 11 | Transport Manager | dispatch · fleet · window board · load · depart · arrive · airport run · drive · reroute |
| 8, 10 | Warehouse Manager | receive · screen · load · transport voucher |
| 12 | Airport Coordinator | seal · offload · SGS signature |
| 13 | Backend Team | manifest reconciliation · confirm loaded |
| 14 | Monitor · Ops · Admin | wall board · reports · closure checklist · audit |
| C1–C32 | every role | exceptions, outages, permissions, legacy guards, theme |

Known gaps, by design (`docs/v7-departure-plan.md` §17): there is no airline approval workflow behind an extra bag,
and the airline / ground-handler module sits outside the departure flow.
