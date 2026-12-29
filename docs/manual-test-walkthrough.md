# Manual test walkthrough — Departure v7

> Uses the **sample data** (Siti and thirteen others already on file), which is switched off by default: §1 says how to
> switch it on for yourself only. To test the way the live app starts, from empty with files, use
> [`docs/testing-guide.md`](testing-guide.md).

One ordered pass through **every role**, in the order the system actually works: a traveler's bags go
from *Declared* to *Loaded on Aircraft*, and each role only does its own step. Follow §2–§14 in order
for the golden path, then §15 for the branch/negative cases and §16 for the automated gates.

> **Running the demo for the first time?** Use `docs/demo-testing-guide.md` instead — same ground,
> written as a guided A-to-Z walk with one numbered stop per role. This file is the terse matrix
> for regression passes.

The golden path is the manual twin of `tests/e2e/departure-line.test.js`, so if a step here fails,
that test tells you which service broke.

---

## 1 · Set-up and conventions

```bash
npm run dev     # → http://localhost:5173  (ES modules need a server; file:// will not work)
```

**Switch the sample data on, for yourself only.** It is off by default, and the app shares its data with every device
through Supabase. So turn sharing **off** as well, or the sample records reach everybody:

1. In `shared/config.js` set `demoData: true` **and** `publishableKey: ''`. Never commit this change.
2. Open a **private (incognito) window** and do the whole run in it.
3. Afterwards close the private window first, then put both values back (`git checkout shared/config.js`, if you had no
   other change in that file).

**Start from clean sample data.** In the private window, open any departure app with `?seed=departure` once:
`http://localhost:5173/pilgrim/index.html?seed=departure`. The data is rebuilt and the parameter is stripped from the
URL. (Same as *Admin → Integrations → Reset demo data* or *Ops → Reports → Reset demo data*.) After a reset every
console signs you out: sign in again. Without step 1 the same address **empties the shared data for everyone**.

| Thing | Value |
| --- | --- |
| Staff PIN (all roles) | `1234` |
| OTP / 2FA code | `123456` |
| Shared store key | `rabel_v7` in localStorage (theme lives separately in `rabel_theme`) |
| Sessions | one key per app (`rabel_session_backend-team`, `…_transport`, …) |

**Tabs.** Every app has its own session key, so all the tabs can stay signed in at once: that is the fastest way to test.
The tabs of one browser follow each other by themselves within a few seconds. A page waits while you are typing in it;
press **F5** if one looks behind.

| Tab | URL (`http://localhost:5173/…`) | Account |
| --- | --- | --- |
| Traveler | `pilgrim/index.html` | Nusuk ID + passport + OTP |
| Backend Team | `backend-team/index.html` | `BE-001` Khalid |
| Check-in Staff | `checkin-staff/index.html` | `CHK-001` Omar (every area) |
| Transport | `transport/index.html` | `TM-001` Rashid |
| Warehouse Manager | `warehouse-staff/index.html` | `WM-001` Faisal (WH-MAKKAH) |
| Airport Coordinator | `airport-coordinator/index.html` | `APC-001` (JED) |
| Window Monitor | `window-monitor/index.html` | `MON-001` Noor |
| Ops Manager | `operations-manager/index.html` | `OPS-001` Layla |
| System Admin | `system-admin/index.html` | `ADM-001` Zaid (+ 2FA) |

**Scanning without hardware.** Every scan screen uses the one shared scanner. Click **Manual entry**,
type the code, press **Enter** (it is logged with method `MANUAL`; a handheld wedge would be `HANDHELD`).
Each screen tells you what it wants — *Scan the Nusuk ID card*, *Scan the boarding pass*, *Scan airline tag (10 digits)*, *Scan truck QR*.

**Where the codes come from**

* **At the door, just ask the screen.** The ID card, the boarding pass and each bag row have
  **Show code (demo)**, which reveals the Nusuk ID, the boarding pass number or that bag's airline tag (on a real
  round they are printed on the card, pass or tag in your hand). Click it again to hide.
* **Airline tag** — 10 digits, given by the airline when Backend presses *Match & verify*. If Siti is the first traveler
  you verify after a reset, hers are **`0651000013`** and **`0651000024`**. Backend → Tags lists every one.
* **Truck QR** — printed from Transport → Trucks → *Print QR*. To type it: the truck id (`TRK-001`) *or* its plate (`RBL 1001`); anything else is refused.
* Fallback, any time you want the live truth, in the browser console:
  ```js
  JSON.parse(localStorage.rabel_v7).bags
    .filter(b => b.flight_id === 'FLT-SV-1821')
    .map(b => `${b.airline_tag_no} | ${b.status}`)
  ```

**The golden-path cast** (seeded, cut-offs are relative to the moment you seeded)

| | |
| --- | --- |
| Traveler | **Siti Rahmah** · Nusuk `2000000001` · passport `C1234567` · booking `SVK7Q1` |
| Flight | **SV 1821** (`FLT-SV-1821`) JED → CGK, cut-off ≈ 6 h from the reset |
| Residence | Al-Safwa Hotel, flat 412, Aziziyah → area `AREA-AZIZIYAH`, warehouse `WH-MAKKAH`, airport `JED` |
| Bags | 2, on file as Declared. Her collection is already arranged. Nobody books |
| Hands them off | `CHK-001` → `TM-001` → `WM-001` → `TM-001` → `APC-001` → `BE-001` |

The 13 statuses you are walking: Declared → Data Verified → Tag Assigned → Checked-in → Loaded to
Collection Truck → Received at Warehouse → Screened → Loaded to Airport Truck → In Transit to Airport →
Received at Airport → Handed to Airport Authority → SGS Voucher Accepted → Loaded on Aircraft.

---

## 2 · System Admin — before the day starts

Sign in `ADM-001` / `1234` → 2FA `123456`.

| # | Do | Expect |
| --- | --- | --- |
| 2.1 | **Accounts** | One **active** account per role (8). **Show disabled (n)** reveals `TS-001` and `TS-002`, "Moved to Transport Manager". No Group Ameer, no check-in counter staff. |
| 2.2 | **Roles** | Nine role cards generated from `ROLE_PRESETS` — Traveler, Backend, Check-in, Transport Manager, Warehouse Manager, Airport Coordinator, Window Monitor, Ops, Admin. Window Monitor is read-only; there is no Transport Staff card any more. |
| 2.3 | **Integrations** → *Test connection* on Nusuk / Airline feed / Hajj Mission / SGS / SMS | Each gives a real answer (Nusuk 14 travelers, Hajj Mission 13 on its list) in place of "Never tested." |
| 2.4 | **Airline policy** | SV 2+2 / 23 kg / BTIC `065`, GA 2+1 / 20 kg / `126`, PK 2+0 / 23 kg / `214`, feed *Not connected*. **Import policy file** and **Add airline** are here. |
| 2.5 | **Prohibited items** | The item types the warehouse can record. They can be added, hidden or marked dangerous, not renamed or deleted. |
| 2.6 | **Audit** | Entries from the seed; filters by role/action work. |

---

## 3 · Ops Manager — the day's picture

Sign in `OPS-001` / `1234`.

| # | Do | Expect |
| --- | --- | --- |
| 3.1 | **Flights** | Four tiles: Delayed 0 · On time 4 · Completed 0 · Cancelled 1. SV 1821 is P1 with 6 bags; SV 1944 is **Cancelled** (8 bags). Counts exclude pre-v7 "Legacy" bags. |
| 3.2 | **Forecast** | Tiles *Will miss cut-off · Behind · At risk · On time*, then the next 24 hours, earliest cut-off first; SV 1821 at the top, all On time. |
| 3.3 | **Areas** | Aziziyah / Al-Awali / Shisha, each On time with its collections to do, and a note that 1 traveler has no collection area (Noor Fatima, 15.11). |
| 3.4 | **Exceptions** | "Nothing open — every exception has been worked off." This is the only console that can resolve one. |

Leave this tab open: everything you break later should surface here.

---

## 4 · Traveler — track the bags

Open `pilgrim/index.html` and sign in as Siti: `2000000001` / `C1234567` → **Continue** → OTP `123456`.
**Travelers do not book.** Check In arranges the collection when Backend verifies the data.

| # | Do | Expect |
| --- | --- | --- |
| 4.1 | **Home** | Flight SV 1821, its cut-off, the baggage allowance, **Bag tracking** and **Baggage handover receipt**. No booking button. Tabs: Home · Track · Receipt · Support · Profile. |
| 4.2 | **Profile** → change flat no. / landmark / phone | Saves; name, passport, flight and building are read-only. |
| 4.3 | **Track** | Three stages: *Preparing · On the way · At the airport*, and two bags, each with its exact status (**Declared**). |

Keep this tab to watch the statuses advance.

---

## 5 · Backend Team — verify data, then tags

Sign in `BE-001` / `1234`. Nav: Dashboard · Data collection · Check-in · Tags & boarding pass · Manifest.

| # | Do | Expect |
| --- | --- | --- |
| 5.1 | **Data collection** (*Sync Nusuk*, *Sync Hajj Mission* and *Import airline file* are here) | 14 travelers, one card per flight, already filled by the seed. A traveler is **matched** only when Nusuk, the airline **and** the Hajj Mission agree. Switch between *By flight / By airline / By Nusuk source / By collection area*: the numbers agree. |
| 5.2 | Find **Siti Rahmah** → **Match & verify** | "Verified — collection arranged, 2 bag(s)." Her bags go **Declared → Data Verified → Tag Assigned** in one click: the airline's tags are requested, assigned and released. Nothing to import or release by hand. (**Verify all N matched** does everyone; leave it for later, so her tag numbers stay as in §1.) |
| 5.3 | **Tags & boarding pass** → **Tags** | One card per flight, listing every tagged bag; SV 1821 shows `0651000013` and `0651000024`. Search and flight filter work. There is no import and no Print: the airline prints the tags. |
| 5.4 | **Boarding pass** tab | Ahmad Yusuf and Mariam Khan are **Flagged** (their copy differs from the airline's). Leave them for §15. |
| 5.5 | **From the airline** tab → **Import airline documents file** → a CSV `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no`, one line per tag (see `docs/testing-guide.md` A5) | All four live flights read **Overdue** on the sample data, because their cut-offs are less than 48 h away. After the import the flight reads received late (or short); Ops is told (Ops and Backend when short). On the sample data the bags already carry simulated tags, so use new tag numbers. |
| 5.6 | **Check-in** | The check-in desk: SV 1821 first, with the travelers who need Backend. |
| 5.7 | Transport tab, the bell | A pickup message for Al-Safwa Hotel. Verifying is what lets Transport send a truck there. |

---

## 6 · Check-in Staff — at the residence

Sign in `CHK-001` / `1234` (Omar, every area). Nav: Assignments · Exceptions · Handover.

| # | Do | Expect |
| --- | --- | --- |
| 6.1 | **Assignments** → tap **SV 1821** | The home shows one card per flight, most urgent first (P1 SV 1821). The flight page lists its 3 customers, by residence or by route. Siti: *Boarding pass verified*, 2 bags, 2 tags ready. |
| 6.2 | Open Siti → **Start route** | Status **En Route**, ETA set; the traveler gets an in-app + SMS notice (check her tab). |
| 6.3 | **Arrived — capture location** | Status **Arrived**, GPS recorded (simulated if the browser blocks it). |
| 6.4 | **1 · Confirm identity**: tick *Photo / ID matches the traveler*, then scan the **Nusuk ID card**: **Manual entry** → `2000000001` → Enter | "Nusuk ID matches." → **1 · ID confirmed**, "Verified by Backend ✓". There is no passport box. A traveler Backend has **not** verified shows **Call supervisor — stop** instead. |
| 6.5 | **2 · Give the boarding pass**: **Manual entry** → `BP-SV1821-001` → Enter, then give the pass to the traveler | "✓ BP-SV1821-001 given to Siti Rahmah". Until then the Bags card reads "Opens when the boarding pass is given." Another traveler's pass is refused. |
| 6.6 | **3 · Bags**: how many bags? `2` → **Check count** | "Count matches." One row per bag appears. |
| 6.7 | Bag by bag: **Manual entry** → the bag's airline tag → Enter, then its weight → Enter (`20`, then `21`). **Show code** `demo` on the row reveals the tag | One scan per bag. After the scan the cursor is in that bag's weight; after Enter the scanner is ready for the next bag. Each row reads "✓ Meets the airline’s limit (max 23 kg)". Type `25` to see the row turn red with **Repack required**, then correct it. A repeated tag is refused as **Duplicate**. There is no Save button. |
| 6.8 | **Finish** card | 2 bags, 2 tagged, 2 weighed, "All counts match ✓". While something is missing it says what, for example "Bag 2 has no weight". |
| 6.9 | **Complete check-in** | Bags **Tag Assigned → Checked-in**; receipt `RCPT-ASG-…` + SMS. Assignment **Collected**. The traveler's *Receipt* tab shows the receipt with both tag numbers. |
| 6.10 | **Hand bags to Transport** | "2 bag(s) handed to Transport." Assignment **Handed to Transport**; Al-Safwa Hotel reads **Ready** on Transport's Dispatch screen. |
| 6.11 | When the truck is at the building (after §7): **Truck arrived**, scan its QR | The arrival time is recorded and Transport is told. Loading does not wait for it. |

---

## 7 · Transport Manager — dispatch the collection truck

Sign in `TM-001` / `1234`. Nav: Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports.

| # | Do | Expect |
| --- | --- | --- |
| 7.1 | **Dispatch** | Buildings waiting for a truck, grouped by area. **Al-Safwa Hotel** reads **Ready**, 2 of 2 bags handed over, with a suggested truck and driver. A verified building can be sent a truck even before check-in arrives. |
| 7.2 | Tick **Al-Safwa Hotel**, pick **Hamza Qureshi** + **TRK-001** → **Send truck to 1 building** | "Truck on its way to 1 building(s)." Trip created, driver + truck go **Busy**, the building leaves the list. One truck can take several buildings of the **same area**. |
| 7.3 | **Drivers** / **Trucks** | DRV-001 and TRK-001 are Busy, "On an active trip", with no *Set off duty* until the trip is rerouted. *Print QR* and *Change size* are on Trucks. |
| 7.4 | **Window board** | Read-only per-area rows — the same numbers and words the Dispatch screen shows. |

---

## 8 · Transport Manager — run the collection trip

Same tab, same sign-in: dispatching and driving are both the Manager's.

| # | Do | Expect |
| --- | --- | --- |
| 8.1 | **Collection trips** → open the trip | One card per building: who handed over, how many bags. |
| 8.2 | Count the bags, type `2` in the (empty) box → **Confirm count & load** | "2 bag(s) loaded." Bags **Checked-in → Loaded to Collection Truck**. Typing `1` instead loads nothing, raises a **Count Mismatch** and blocks **that building only**; the right count then loads it. |
| 8.3 | **Depart for warehouse** | Trip **En Route**; the Warehouse Manager is notified. |
| 8.4 | **Arrived at warehouse** | "Arrived — trip complete." Driver + truck **Available** again. |

---

## 9 · Warehouse Manager — receive and screen

Sign in `WM-001` / `1234`. Nav: Monitor · Upcoming · Receiving · Screening · Loading · Holding · Prohibited items · Exceptions.
**No bag tag is scanned here.** The truck is scanned once and the bags are counted.

| # | Do | Expect |
| --- | --- | --- |
| 9.1 | **Upcoming** | The inbound collection truck, most urgent flight first. |
| 9.2 | **Receiving** → **Start receiving** → scan `TRK-001` (or `RBL 1001`) | Accepted once; any other value is refused. |
| 9.3 | Read the list | Every bag on the truck: airline tag, traveler, flight, weight. |
| 9.4 | **Receive the bags** | "2 bag(s) received." Bags **Loaded to Collection Truck → Received at Warehouse**; the 2-hour clock starts. If a listed bag is no longer on the truck, a High **Count Mismatch** names it and the receipt is blocked. |
| 9.5 | **Monitor** | Per-flight stage counts and the 2 h warehouse timer (amber 90 min, red 120 min). |
| 9.6 | **Screening** → select both bags → *Mark screened* | "2 bag(s) screened." Bags **Received at Warehouse → Screened**. **Problem found** sets one bag aside instead (prohibited items). Cancelled-flight bags are left out. |
| 9.7 | — | Nothing to request: Transport is told when the load is received, and may send the airport truck before screening is done. |

---

## 10 · Transport Manager — dispatch the airport run

`TM-001` tab → **Dispatch** → *Airport runs*: driver **Idris Mwangi**, truck **TRK-002** → **Dispatch airport truck**.
One airport truck at a warehouse at a time; the next can be sent once this one has left.

## 11 · Warehouse Manager — load and issue the voucher

| # | Do | Expect |
| --- | --- | --- |
| 11.1 | **Loading** → scan the **truck** (`TRK-002`) | Step 2 opens. Bags are not scanned. |
| 11.2 | Tick the 2 screened bags, count them on the truck, type `2` → **Load the 2 picked bags** | "2 bag(s) loaded (2 on board)." Bags **Screened → Loaded to Airport Truck**. A wrong count loads nothing, raises a **Count Mismatch** and opens a checklist to find the difference. |
| 11.3 | **Issue transport voucher (2)** → seal `SEAL-4471`, tick the driver's ID → **Issue voucher** → **Print voucher** | "Transport voucher TRV-… issued." The load is closed; Transport **and** the Airport Coordinator are told. |

## 12 · Transport Manager — drive to the airport

`TM-001` tab → **Airport trips** → open the trip.

| # | Do | Expect |
| --- | --- | --- |
| 12.1 | **Depart** (only with a valid transport voucher) | "TRV-… is on the road — 2 bag(s) in transit." Bags **Loaded to Airport Truck → In Transit to Airport**. The seal was typed by the warehouse; Transport types nothing. |
| 12.2 | **Arrived at the airport** | "Arrived — the Coordinator has been told." The trip waits for the seal check. |

---

## 13 · Airport Coordinator — offload, hand over, voucher

Sign in `APC-001` / `1234`. Departure nav: Dashboard · Incoming trucks · Seal check · Offload · SGS handover · SGS voucher · Exceptions · Handover.

| # | Do | Expect |
| --- | --- | --- |
| 13.1 | **Incoming trucks** | The run from Makkah with its transport voucher number, bag count and flight. The seal number is not shown before the check. |
| 13.2 | **Seal check** → read the seal off the door, type `SEAL-4471` → **Record the seal check** | "Seal SEAL-4471 matches — start the offload." A wrong or broken seal raises a High **Seal Broken** and tells Ops. The offload is **not** blocked, but the flight cannot close while that exception is open. |
| 13.3 | **Offload** → scan the **truck** (`TRK-002`) | "TRK-002 confirmed". No bag is scanned. |
| 13.4 | Count the bags, type `2` → **Receive the bags at the airport** | "2 bag(s) received at the airport." **In Transit to Airport → Received at Airport**; driver and truck free. A wrong count receives nothing, raises a High **Count Mismatch** and opens the checklist. |
| 13.5 | **SGS handover** → *Start the handover* for SV 1821 | The manifest **is the airline-tag list** — both LPNs listed, nothing to scan. |
| 13.6 | Officer `A. Officer`, signature `sig-001` → **Hand over and request the voucher** | Bags **Received at Airport → Handed to Airport Authority**; SGS issues voucher `SGS-…`. |
| 13.7 | **SGS voucher** → *Accept the voucher* | Bags **Handed to Airport Authority → SGS Voucher Accepted**. |

## 14 · Backend — close the line, then the read-only views

| # | Role | Do | Expect |
| --- | --- | --- | --- |
| 14.1 | `BE-001` | **Manifest** → SV 1821 | "Airline feed connected"; 2 bags at SGS voucher accepted, 2 in the airline manifest. |
| 14.2 | `BE-001` | **Confirm loaded** | Bags **SGS Voucher Accepted → Loaded on Aircraft** — the 13th and last status. |
| 14.3 | Traveler | Siti's **Track** | Both bags **Loaded on Aircraft**, stage *At the airport*. |
| 14.4 | `MON-001` | `window-monitor/index.html` | One read-only wall board: same flight counts as Ops, areas, exception totals. Full-screen button, 30 s refresh, the only button is **Raise to Ops**. |
| 14.5 | `OPS-001` | **Flights** → SV 1821 → *Bags & details* | Counts agree with the monitor exactly. |
| 14.6 | `OPS-001` | **Reports** → *Export bags CSV* / *exceptions* / *scans* | CSV downloads; the bag ledger shows the full 13-step history and every scan carries a method. |
| 14.7 | `OPS-001` | **Closure** | SV 1821 is **not** ready: Asif Karim's and Fatima Noor's 4 bags have not moved. That is right, a flight closes only when every bag is accounted for. To see one close, rack all 8 bags of SV 1944 (15.14), then **Closure** → SV 1944 → *Checklist* → **Close flight**. Do it after 15.15 and 15.16. |
| 14.8 | `ADM-001` | **Audit** | The whole run: verifying, tags, check-in, every bag status, the voucher and the manifest. |

---

## 15 · Branch and negative tests

Each is independent; most need a fresh traveler rather than a reset.

| # | Case | Who / where | Steps | Expect |
| --- | --- | --- | --- | --- |
| 15.1 | **Traveler absent** | `CHK-001` | Fatima Noor (`2000000003`): *Start route* → *Traveler not at residence* → **Mark absent** | **Traveler Absent** exception. **Visit again** for staff, and **Visit me again** on the traveler's Track, while collection is open; after that Ops is notified instead. |
| 15.2 | **Not verified by Backend** | `CHK-001` | Asif Karim (`2000000002`), before Backend verifies them → *Start route* → *Arrived* | **Call supervisor — stop**, check-in cannot continue, Ops notified. |
| 15.3 | **Extra bag at the residence** | Check-in → Backend | After the boarding pass, count one bag more than expected (within the airline's extra limit) → *Check count* | Extra bag created, "Waiting for a tag from Backend", + tag request → *Backend → Tags → Extra-bag tag requests → Issue tag(s)*. |
| 15.4 | **Over the airline limit** | `BE-001`, then `CHK-001` | Verify Rizwan Ahmed (PK 760), then at the door give the boarding pass and count `3` | PK allows 2 + 0: the third bag stays with the traveler and **Over Airline Limit** is raised. |
| 15.5 | **Fewer bags presented** | Check-in | After the boarding pass, count fewer than expected | Missing bags withdrawn + **Count Mismatch** (none when the expected number was only the airline's allowance). The tags of the bags not brought become **Unused**: the card says which to give back to Backend, the scanner refuses them, and Backend → Tags lists them under **Unused tags to give back** → **Mark returned**. |
| 15.6 | **Repack** | Check-in | Type a weight over the airline max | The row turns red, "Repack required", and Finish reads "Bag N is over the weight limit: repack it" until it is re-weighed under the limit. |
| 15.7 | **Damaged tag** | Check-in → Backend | Bag row ⋯ → *Report damaged tag* → Backend → **Tags** → *Void & replace* | Old tag **Void**; a spare from the same batch if there is one, else a new tag from the airline. The request closes. |
| 15.8 | **Bad scans** | the bag scanner at the door | Type `12345`, then another flight's tag, then repeat a good one | **Invalid format** / **Wrong flight** / **Duplicate** — each a ScanEvent plus a deduped exception. |
| 15.9 | **Data mismatch** | `BE-001` → Data collection | Dewi Lestari (name differs), Hassan Ali (passport differs) → **Fix the mismatch** (choose the right source + reason) or *Reject & notify Ops* | Fix re-verifies; reject sends a note to Ops. Verify is refused while a row is mismatched. |
| 15.10 | **Missing from a source** | `BE-001` | Khalid Rahman (`2000000013`) and Mariam Khan (`2000000008`) | Listed **missing**: Khalid from the airline's data, Mariam from the Hajj Mission list. Neither can be verified until that record exists. |
| 15.11 | **Unmapped address** | `BE-001` → Data collection | Noor Fatima → **Match & verify**, then **Link area** | "Verified — no bags yet. The address is not linked to a collection area." Linking the area arranges the collection and creates and tags 2 bags. |
| 15.12 | **Boarding-pass fix** | `BE-001` → Boarding pass | Ahmad Yusuf (`BP-GA981-0O1`) → *Fix & re-verify* with reason | Verified; the flag clears. |
| 15.13 | **No airline tags** | automated only | The sample airlines can all issue tags, so this cannot be shown by hand (`tests/unit/departureFlow.test.js`) | The bags wait at **Data Verified**, listed on Backend → Tags under **Waiting for an airline tag** with **Issue tag(s)**, and Ops is told once. There is no other tag to use instead. |
| 15.14 | **Cancelled flight** | `WM-001` → Holding | SV 1944's 8 seeded bags are at the warehouse → select → **Move to holding** (rack required, e.g. `R-04`) | Bags **Held – Cancelled Flight** in the separate holding area. Only cancelled-flight bags may be held. |
| 15.15 | **Return to traveler** | `WM-001` → Holding | *Return to traveler* with ID check + signature | **Returned to Traveler**. |
| 15.16 | **Rebook** | `OPS-001` → Flights → Cancelled → SV 1944 → **Rebook N held bag(s)** → SV 1821 → **Rebook selected** | Backend → Tags → **Rebooked bags — new tag needed** → **Issue new tag(s)**; then Warehouse → Holding → **Release back to the line** | The old tag is voided, the bag gets a new one and rejoins at the stage it was held from ("… is back on the line at “Received at Warehouse”."). |
| 15.17 | **Cancel fan-out** | `OPS-001` → Flights → *Cancel flight* on a live flight (do this last) | Give a reason and type the flight code | No bag moves. Future collections **Cancelled**; all seven operational roles + every affected traveler notified (in-app + SMS); bags already in the line appear in the warehouse/airport holding queue. |
| 15.18 | **Broken seal** | `APC-001` → Seal check | Type a different seal, or tick *The seal is broken, cut or missing* | High **Seal Broken** exception and Ops told. The offload goes on; the flight cannot close until Ops resolves it. |
| 15.19 | **Voucher mismatch** | console + `APC-001` | On a fresh run, before *Hand over*: set the drop, then run the handover and accept | High **SGS Voucher Mismatch**; the card names the tag that is not on the voucher and offers **Re-check and accept**. **No** bag moves until every tag is on it. |
| 15.20 | **Manifest gap** | console + `BE-001` | Set `manifestDrops` the same way, then **Manifest** | Gap shown; confirming by hand demands a reason, or *Notify Ops* raises a High **Manifest Gap**. |
| 15.21 | **No airline feed** | `BE-001` → Manifest → PK 760 | PIA's feed is "Not connected" | Manual confirmation with a reason is the only way. |
| 15.22 | **Reroute** | `TM-001` → Dispatch | *Reroute* an active trip, new driver/truck + reason | "Trip rerouted." A replaced truck goes Off duty, a replaced driver goes back to Available; logged in reroute logs and Reports. |
| 15.23 | **Permissions** | any | Sign in as `MON-001` and hunt for a button; open `#/receiving` as `TM-001`; open `#/flights` as `WM-001`; try `TS-001` at the Transport sign-in | Monitor can only *Raise to Ops*; every out-of-role route redirects to that role's home; `TS-001` is refused with *Moved to Transport Manager*. |
| 15.24 | **Legacy routes** | any | Visit `#/appointments` (check-in), `#/storage` (warehouse), `#/cutoffs` (ops), `#/users` (admin) | All redirect to `#/`; old data stays visible only where it is labelled **Legacy**. |
| 15.25 | **Exception lifecycle** | `OPS-001` → Exceptions | *Assign* → *Add note* → *Escalate* → *Resolve* → *Close*, then *Reopen* | Severity climbs to a Critical ceiling; **only Ops** can work one off — every other role can raise and read. |
| 15.26 | **Theme** | any app | Top-bar toggle, then the account menu's three-way control (light / dark / system) | Persists per device in `rabel_theme`; survives *Reset demo data*; the login screen is already themed. Paper surfaces (tag/receipt/manifest previews, labels, QR boxes) stay white in dark mode. |

Console switch used by 15.19 / 15.20 (set it, then reload the app tab):

```js
const s = JSON.parse(localStorage.rabel_v7);
s.simulated = { ...(s.simulated || {}), voucherDrops: { 'FLT-SV-1821': ['0651000024'] } };
// or: manifestDrops: { 'FLT-SV-1821': ['0651000024'] }
localStorage.rabel_v7 = JSON.stringify(s);
```

---

## 16 · Automated gates to run alongside

```bash
npm run check        # lint + typecheck + unit/e2e tests + import/asset build check + seed validation
npm run test:browser # Playwright: all 13 apps boot with zero console errors, guards, the door, vouchers and more
```

A manual failure in §2–§14 almost always shows up in `tests/e2e/departure-line.test.js` (the status
order, who may set each status, scan methods) — run that first when triaging.

## 17 · Sign-off

| Pass | Role | Covered |
| --- | --- | --- |
| §2 | System Admin | accounts · roles · integrations · airline policy · item types · audit |
| §3 | Ops Manager | flights · forecast · areas · exceptions |
| §4 | Traveler | login (Nusuk / booking ref + OTP) · profile · tracking · receipt |
| §5 | Backend Team | three-source match · verify and tag in one step · tags · boarding pass · airline documents |
| §6 | Check-in Staff | route · identity · boarding pass · count · tag and weight per bag · receipt · hand-off |
| §7, §8, §10, §12 | Transport Manager | dispatch · fleet · window board · load · depart · arrive · airport run · drive |
| §9, §11 | Warehouse Manager | receive · screen · load · transport voucher · holding |
| §13 | Airport Coordinator | seal · offload · SGS handover · voucher |
| §14 | Window Monitor · Ops · Backend | wall board · reports · closure · manifest |
| §15 | every role | exceptions, legacy guards, permissions, theme |

Known gaps (by design, `docs/v7-departure-plan.md` §17): no airline approval workflow behind an
extra bag, and the airline / ground-handler module sits outside the departure flow.
