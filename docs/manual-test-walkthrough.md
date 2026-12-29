# Manual test walkthrough — Departure v7

> **The Check In label (`RBL-D-…`) has been removed.** The airline's tag is now the only tag scanned or printed, so ignore the label steps below.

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

**Start from clean demo data.** Open any departure app with `?seed=departure` once:
`http://localhost:5173/pilgrim/index.html?seed=departure` — the store is rebuilt and the parameter is
stripped from the URL. (Same as *Admin → Integrations → Reset demo data* or *Ops → Reports → Reset demo data*.)
After a reset every console signs you out — sign in again.

| Thing | Value |
| --- | --- |
| Staff PIN (all roles) | `1234` |
| OTP / 2FA code | `123456` |
| Shared store key | `rabel_v7` in localStorage (theme lives separately in `rabel_theme`) |
| Sessions | one key per app (`rabel_session_backend-team`, `…_transport`, …) |

**Tabs.** Because every app has its own session key you can keep all nine tabs signed in at once —
that is the fastest way to test. There is **no cross-tab live refresh**: after acting in one role's
tab, press **F5** in the next role's tab before judging what you see.

| Tab | URL (`http://localhost:5173/…`) | Account |
| --- | --- | --- |
| Traveler | `pilgrim/index.html` | Nusuk ID + passport + OTP |
| Backend Team | `backend-team/index.html` | `BE-001` Khalid |
| Check-in Staff | `checkin-staff/index.html` | `CHK-001` Omar (Aziziyah) |
| Transport | `transport/index.html` | `TM-001` Rashid |
| Warehouse Manager | `warehouse-staff/index.html` | `WM-001` Faisal (WH-MAKKAH) |
| Airport Coordinator | `airport-coordinator/index.html` | `APC-001` Salman (JED) |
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
* **Check In internal label** `RBL-D-xxxxxx` — printed on screen everywhere you need it: the check-in bag
  rows, the warehouse receiving/loading tables, the airport offload table, the traveler's *Track* screen,
  and *Backend → Tags → Internal label sheet → Generate sheet*.
* **Airline tag (LPN)** — 10 digits from the imported CSV. For the golden path traveler (booking
  `SVK7Q1`) they are **`0650012345`** and **`0650012346`**.
* **Truck QR** — the truck id (`TRK-001`) *or* its plate (`RBL 1001`); anything else is refused.
* Fallback, any time you want the live truth, in the browser console:
  ```js
  JSON.parse(localStorage.rabel_v7).bags
    .filter(b => b.flight_id === 'FLT-SV-1821')
    .map(b => `${b.tag_no} | ${b.airline_tag_no} | ${b.status}`)
  ```

**The golden-path cast** (seeded, cut-offs are relative to the moment you seeded)

| | |
| --- | --- |
| Traveler | **Siti Rahmah** · Nusuk `2000000001` · passport `C1234567` · booking `SVK7Q1` |
| Flight | **SV 1821** (`FLT-SV-1821`) JED → CGK, cut-off ≈ 6 h from the reset |
| Residence | Al-Safwa Hotel, flat 412, Aziziyah → area `AREA-AZIZIYAH`, warehouse `WH-MAKKAH`, airport `JED` |
| Bags | 2, pre-booked by the seed |
| Hands them off | `CHK-001` → `TM-001` → `WM-001` → `TM-001` → `APC-001` → `BE-001` |

The 13 statuses you are walking: Declared → Data Verified → Tag Assigned → Checked-in → Loaded to
Collection Truck → Received at Warehouse → Screened → Loaded to Airport Truck → In Transit to Airport →
Received at Airport → Handed to Airport Authority → SGS Voucher Accepted → Loaded on Aircraft.

---

## 2 · System Admin — before the day starts

Sign in `ADM-001` / `1234` → 2FA `123456`.

| # | Do | Expect |
| --- | --- | --- |
| 2.1 | **Accounts** | All 14 demo staff; old driver logins show **Disabled — "Moved to Driver records"**. No Group Ameer, no check-in counter staff. |
| 2.2 | **Roles** | Nine role cards generated from `ROLE_PRESETS` — Traveler, Backend, Check-in, Transport Manager, Warehouse Manager, Airport Coordinator, Window Monitor, Ops, Admin. Window Monitor is read-only; there is no Transport Staff card any more. |
| 2.3 | **Integrations** → *Test connection* on Nusuk / Airline feed / SMS | Each reports a real answer (record counts) and stamps "last tested". |
| 2.4 | **Airline policy** | SV 2+2 / 23 kg / BTIC `065`, GA 2+1 / 20 kg / `126`, PK 2+0 / 23 kg / `214`. |
| 2.5 | **Audit** | Entries from the seed; filters by role/action work. |

---

## 3 · Ops Manager — the day's picture

Sign in `OPS-001` / `1234`.

| # | Do | Expect |
| --- | --- | --- |
| 3.1 | **Flights** | 5 flights. SV 1944 **Cancelled** (8 bags), GA 7005 flagged **No airline tag**. Counts exclude pre-v7 "Legacy" bags. |
| 3.2 | **Forecast** | Cut-offs inside 24 h, earliest first; SV 1821 at the top. Amber/red only once a stage is late. |
| 3.3 | **Areas** | Aziziyah / Al-Awali / Shisha, each with its staff and collections to do. |
| 3.4 | **Exceptions** | Queue (probably empty on a fresh seed) — this is the only console that can resolve one. |

Leave this tab open: everything you break later should surface here.

---

## 4 · Traveler — book a residence collection

Open `pilgrim/index.html`. Siti is already booked, so book the **second** traveler to exercise the flow:
click the demo chip **"Ahmad — to book, GA 981"** (`2000000004` / `BX0987654`) → **Continue** → OTP `123456`.

| # | Do | Expect |
| --- | --- | --- |
| 4.1 | Home | Flight GA 981, cut-off, residence, "Book bag collection". |
| 4.2 | **Profile** → change flat no. / landmark / phone | Saves; name, passport, flight, residence building are read-only. |
| 4.3 | **Book bag collection** → 2 bags → *Confirm booking* | No time to choose. Booking confirmed, SMS in the notification list, bags created as **Declared**. |
| 4.4 | Try 5 bags | Refused: GA allows at most 3 (2 + 1 extra). 3 bags would be accepted with the extra marked **Pending approval**. |
| 4.5 | **Track my bags** | Per-bag status chips (Declared) with the Check In label once it exists. |

Now sign out and sign in as Siti (`2000000001` / `C1234567`, OTP `123456`) — **Track** shows her two
Declared bags. Keep this tab to watch the statuses advance.

---

## 5 · Backend Team — verify data, then tags

Sign in `BE-001` / `1234`. Nav: Dashboard · Data collection · Tags · Boarding pass · Tag verification · Manifest.

| # | Do | Expect |
| --- | --- | --- |
| 5.1 | **Data collection** → *Sync Nusuk*, then *Use simulated airline feed* | 14 travelers; rows grouped matched / mismatch / missing. |
| 5.2 | Find **Siti Rahmah** → *Match & verify* | Her 2 bags go **Declared → Data Verified** and get internal labels `RBL-D-…`. (*Verify all matched* does the whole flight at once.) |
| 5.3 | **Tags** → SV 1821 → *Import tag list* → choose the sample **"SV 1821 — Saudia tags"** → *Validate & import* | 8 rows OK, **1 rejected** — line with `12345` ("not 10 digits"). Leading zeros are kept as text. |
| 5.4 | *Assign* | Tags bind to traveler + flight; Siti gets her booking-ref tags `0650012345` / `0650012346`. Chips: Assigned 8 → 2 Assigned to bags. |
| 5.5 | *Release to check-in* | Bags **Data Verified → Tag Assigned**. Siti's *Track* tab (F5) now shows Tag Assigned. |
| 5.6 | **Internal label sheet** → area *Aziziyah* → *Generate sheet* | One label card per bag with barcode + QR of the `RBL-D-…` label. Note Siti's two labels — you will type them later. |
| 5.7 | **Boarding pass** | Ahmad Yusuf and Mariam Khan are **Flagged** (their copy differs from the airline's). Leave them for §15. |
| 5.8 | **Tag verification** | SV 1821: imported / assigned / released / scanned counters, no problem scans yet. |

---

## 6 · Check-in Staff — at the residence

Sign in `CHK-001` / `1234` (Omar, Aziziyah). Nav: Assignments · Exceptions · Handover.

| # | Do | Expect |
| --- | --- | --- |
| 6.1 | **Assignments** | Grouped by flight, SV 1821 first (flight priority), stop order nearest-first. Siti's card shows *Boarding pass: Verified* and 2 bags. No counters, no appointments anywhere. |
| 6.2 | Open Siti → **Start route** | Status **En Route**, ETA set; the traveler gets an in-app + SMS notice (check her tab). |
| 6.3 | **Arrived — capture location** | Status **Arrived**, GPS recorded (simulated if the browser blocks it). |
| 6.4 | **1 · Confirm identity**: tick *Photo / ID matches the traveler*, then scan the **Nusuk ID card**: **Manual entry** → `2000000001` → Enter | "Nusuk ID matches." → **1 · ID confirmed**, "Verified by Backend ✓". There is no passport box. A traveler Backend has **not** verified shows **Call supervisor — stop** instead. |
| 6.5 | **2 · Give the boarding pass**: **Manual entry** → `BP-SV1821-001` → Enter, then give the pass to the traveler | "✓ BP-SV1821-001 given to Siti Rahmah". Until then the Bags card reads "Opens when the boarding pass is given." Another traveler's pass is refused. |
| 6.6 | **3 · Bags**: how many bags? `2` → **Check count** | "Count matches." One row per bag appears. |
| 6.7 | Bag by bag: **Manual entry** → the bag's airline tag → Enter, then its weight → Enter (`20`, then `21`). **Show code** `demo` on the row reveals the tag | One scan per bag. After the scan the cursor is in that bag's weight; after Enter the scanner is ready for the next bag. Each row reads "✓ Meets the airline’s limit (max 23 kg)". Type `25` to see the row turn red with **Repack required**, then correct it. A repeated tag is refused as **Duplicate**. There is no Save button. |
| 6.8 | **Finish** card | 2 bags, 2 tagged, 2 weighed, "All counts match ✓". While something is missing it says what, for example "Bag 2 has no weight". |
| 6.9 | **Complete check-in** | Bags **Tag Assigned → Checked-in**; receipt `RCPT-ASG-…` + SMS. Assignment **Collected**. Traveler's *Track*/*Receipt* tab (F5) shows the receipt with both tag numbers. |
| 6.10 | **Hand bags to Transport (pickup point)** | Assignment **Handed to Transport**; Aziziyah `pending_pickups` +2; the Transport Manager gets a notification. |

---

## 7 · Transport Manager — dispatch the collection truck

Sign in `TM-001` / `1234`. Nav: Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports.

| # | Do | Expect |
| --- | --- | --- |
| 7.1 | **Dispatch** | Aziziyah row: 2 pending pickups, flight priority, alert level. |
| 7.2 | Pick driver **Hamza Qureshi** + truck **TRK-001** → *Dispatch* | Trip created (`Collection`), driver + truck go **Busy**, and the trip shows up under **Collection trips**. A second dispatch for the same area is refused while this one is open. |
| 7.3 | **Drivers** / **Trucks** | DRV-001 and TRK-001 are Busy; try *Off duty* → refused until the trip is rerouted. |
| 7.4 | **Window board** | Read-only per-area rows — the same numbers the Dispatch screen shows. |

---

## 8 · Transport Manager — run the collection trip

Same tab, same sign-in: dispatching and driving are both the Manager's.

| # | Do | Expect |
| --- | --- | --- |
| 8.1 | **Collection trips** → open the trip | Area, truck, driver, expected bag count from the check-in hand-off log. |
| 8.2 | Presented `2` → **Confirm count & load** | Bags **Checked-in → Loaded to Collection Truck**; area pending pickups back to 0. Entering `1` or `3` instead raises a **Count Mismatch** exception and blocks the load. |
| 8.3 | **Depart for warehouse** | Trip **En Route**; the Warehouse Manager is notified. |
| 8.4 | **Arrived at warehouse** | Trip **Arrived**; driver + truck free again (**Available**). |

---

## 9 · Warehouse Manager — receive and screen

Sign in `WM-001` / `1234`. Nav: Monitor · Upcoming · Receiving · Screening · Loading · Holding · Exceptions.

| # | Do | Expect |
| --- | --- | --- |
| 9.1 | **Upcoming** | The inbound collection truck, most urgent flight first. |
| 9.2 | **Receiving** → *Receive this truck* → **Start receiving**: scan `TRK-001` (or `RBL 1001`) | Truck QR accepted once; wrong value refused. The screen switches to "Scan each Check In label". |
| 9.3 | Scan both `RBL-D-…` labels | Progress 2/2. A repeat is **Duplicate**; a label from another truck is refused and raises **Count Mismatch**. |
| 9.4 | **Receive the bags** | Count matches → bags **Loaded to Collection Truck → Received at Warehouse**, arrival stamped. (Short count = High **Count Mismatch** naming the missing labels, and the receipt is blocked.) |
| 9.5 | **Monitor** | Per-flight stage counts and the 2 h warehouse timer (amber 90 min, red 120 min). |
| 9.6 | **Screening** → select both bags → *Mark screened* | Bags **Received at Warehouse → Screened**. Cancelled-flight bags are excluded with a reason — screening is a bulk step, not a scan point. |
| 9.7 | *Transport* → Dispatch → Airport runs → **Dispatch airport truck** | Possible as soon as bags are received; there is no request from the warehouse |

---

## 10 · Transport Manager — dispatch the airport run

Back in the `TM-001` tab (F5) → **Dispatch** → *Airport runs*: driver **Idris Mwangi**, truck **TRK-002**
→ **Dispatch airport truck**. One open airport truck per warehouse.

## 11 · Warehouse Manager — load and close

| # | Do | Expect |
| --- | --- | --- |
| 11.1 | **Loading** (F5) → scan each `RBL-D-…` onto the airport truck | Bags **Screened → Loaded to Airport Truck**, listed on board. Un-screened or duplicate labels are refused. |
| 11.2 | **Close the load** | Trip **Loaded**; Transport **and** the Airport Coordinator are told what is coming. |

## 12 · Transport Manager — drive to the airport

`TM-001` tab (F5) → **Airport trips** → open the trip.

| # | Do | Expect |
| --- | --- | --- |
| 12.1 | Seal number `SEAL-4471` → **Seal & depart** | Bags **Loaded to Airport Truck → In Transit to Airport** (idempotent — pressing again changes nothing). |
| 12.2 | **Arrived at the airport** | Trip at the gate, waiting for the Coordinator's seal check. |

---

## 13 · Airport Coordinator — offload, hand over, voucher

Sign in `APC-001` / `1234`. Departure nav: Incoming trucks · Seal check · Offload · SGS handover · Voucher.

| # | Do | Expect |
| --- | --- | --- |
| 13.1 | **Incoming trucks** | The run from WH-MAKKAH with its bag count and flight. |
| 13.2 | **Seal check** → seal `SEAL-4471`, *intact* → **Record the seal check** | Passes. A wrong number or "broken" raises **Seal Broken** and **blocks** the offload until Ops releases it. |
| 13.3 | **Offload** → scan both `RBL-D-…` labels | One scan per bag; duplicates refused. |
| 13.4 | **Receive the bags at the airport** | Count match → bags **In Transit to Airport → Received at Airport**. |
| 13.5 | **SGS handover** → *Start the handover* for SV 1821 | The manifest **is the airline-tag list** — both LPNs listed, nothing to scan. |
| 13.6 | Officer `A. Officer`, signature `sig-001` → **Hand over and request the voucher** | Bags **Received at Airport → Handed to Airport Authority**; SGS issues voucher `SGS-…`. |
| 13.7 | **Voucher** → *Accept the voucher* | Bags **Handed to Airport Authority → SGS Voucher Accepted**. |

## 14 · Backend — close the line, then the read-only views

| # | Role | Do | Expect |
| --- | --- | --- | --- |
| 14.1 | `BE-001` | **Manifest** → SV 1821 | Airline feed Connected, manifest count = bags at SGS Voucher Accepted, gap 0. |
| 14.2 | `BE-001` | **Confirm loaded** | Bags **SGS Voucher Accepted → Loaded on Aircraft** — the 13th and last status. |
| 14.3 | Traveler | Siti's tab, F5 | Both bags **Loaded on Aircraft**; the journey timeline shows every step. |
| 14.4 | `MON-001` | `window-monitor/index.html` | One read-only wall board: same flight counts as Ops, areas, exception totals. Full-screen button, 30 s refresh, no action anywhere. |
| 14.5 | `OPS-001` | **Flights** → SV 1821 → *Bags & details* | Counts agree with the monitor exactly. |
| 14.6 | `OPS-001` | **Reports** → *Export bags CSV* / *exceptions* / *scans* | CSV downloads; the bag ledger shows the full 13-step history and every scan carries a method. |
| 14.7 | `OPS-001` | **Closure** → SV 1821 → *Checklist* | Every bag accounted for and no High/Critical exception open → **Close flight** succeeds. Lower severities appear as warnings only. |
| 14.8 | `ADM-001` | **Audit** | The whole run: `traveler.verify`, `tag.release`, `checkin.complete`, `bag.advance` ×13, `manifest.confirm`, … |

---

## 15 · Branch and negative tests

Each is independent; most need a fresh traveler rather than a reset.

| # | Case | Who / where | Steps | Expect |
| --- | --- | --- | --- | --- |
| 15.1 | **Traveler absent** | `CHK-001` | Fatima Noor (`2000000003`) is seeded absent: *Start route* → *Traveler not at residence* | **Traveler Absent** exception + **Visit again** offered while collection is open; if no slot is left, Ops is notified instead. |
| 15.2 | **Not verified by Backend** | `CHK-001` | Open a traveler Backend has not verified → *Start route* → *Arrived* | **Call supervisor — stop**, check-in cannot continue, Ops notified. |
| 15.3 | **Extra bag at the residence** | Check-in → Backend | After the boarding pass, count one bag more than expected (within the airline's extra limit) → *Check count* | Extra bag created, "Waiting for a tag from Backend", + tag request → *Backend → Tags → Extra-bag tag requests → Issue tag(s)*. |
| 15.4 | **Over the airline limit** | Traveler `PKT9S2` / `PK4455667` (Mariam, PK 760) | Book 3 bags | Refused — PK allows 2 + 0. At the residence the surplus stays with the traveler as **Over Airline Limit**. |
| 15.5 | **Fewer bags presented** | Check-in | After the boarding pass, count fewer than expected | Missing bags withdrawn + **Count Mismatch** (none when the expected number was only the airline's allowance). The tags of the bags not brought become **Unused**: the card says which to give back to Backend, the scanner refuses them, and Backend → Tags lists them under **Unused tags to give back** → **Mark returned**. |
| 15.6 | **Repack** | Check-in | Type a weight over the airline max | The row turns red, "Repack required", and Finish reads "Bag N is over the weight limit: repack it" until it is re-weighed under the limit. |
| 15.7 | **Damaged tag** | Check-in → Backend | Bag row → *Damaged tag* → Backend → **Tags** → *Void & replace* | Old LPN **Void**, a spare from the **same batch** (`0650012351`/`52`) assigned and released; no reprint. The request closes. |
| 15.8 | **Bad scans** | any scan screen | Type `12345`, then a tag from another flight, then repeat a good one | **Invalid format** / **Wrong flight** / **Duplicate** — each a ScanEvent plus a deduped exception. |
| 15.9 | **Data mismatch** | `BE-001` → Data collection | Dewi Lestari (name differs), Hassan Ali (passport differs) → *Fix* (choose the right source + reason) or *Reject & notify Ops* | Fix re-verifies; reject sends a note to Ops. Verify is refused while a row is mismatched. |
| 15.10 | **Missing from airline data** | `BE-001` | Khalid Rahman (`2000000013`) | Listed **missing** — cannot be verified until the airline record exists. |
| 15.11 | **Unmapped address** | `BE-001` → Data collection | Noor Fatima (Kudai) → *Link area* | Residence linked to a collection area; her booking then works. |
| 15.12 | **Boarding-pass fix** | `BE-001` → Boarding pass | Ahmad Yusuf (`BP-GA981-0O1`) → *Fix & re-verify* with reason | Verified; the flag clears. |
| 15.13 | **Flight with no airline tags** | `BE-001` → Tags → GA 7005 | After verifying a GA 7005 traveler: *Issue internal tags only* | Bags → **Tag Assigned** on the Check In label only, "No airline tag" badge, Ops notified. |
| 15.14 | **Cancelled flight** | `WM-001` → Holding | SV 1944's 8 seeded bags are at the warehouse → select → *Hold the selected bags* (rack required) | Bags **Held – Cancelled Flight** in the separate holding area. Only cancelled-flight bags may be held. |
| 15.15 | **Return to traveler** | `WM-001` → Holding | *Return to traveler* with ID check + signature | **Returned to Traveler**. |
| 15.16 | **Rebook** | `OPS-001` → Flights → SV 1944 → *Rebook selected* → SV 1821 | Then Backend issues a **new** tag; warehouse *Release back to the line* | Bag re-enters at **Tag Assigned** with a new tag and rejoins at the stage it was held from. |
| 15.17 | **Cancel fan-out** | `OPS-001` → Flights → *Cancel flight* on a live flight (do this last) | — | No bag moves. Future collections **Cancelled**; all seven operational roles + every affected traveler notified (in-app + SMS); bags already in the line appear in the warehouse/airport holding queue. |
| 15.18 | **Broken seal** | `APC-001` → Seal check | Mark the seal broken | **Seal Broken** exception, offload blocked; Ops resolves it before you can continue. |
| 15.19 | **Voucher mismatch** | console + `APC-001` | Before *Hand over*: set the drop, then run the handover and accept | Voucher **Mismatch**, **SGS Voucher Mismatch** exception, only matching bags advance. |
| 15.20 | **Manifest gap** | console + `BE-001` | Set `manifestDrops` the same way, then **Manifest** | Gap shown; *Confirm loaded (manual)* demands a reason, or *Notify Ops* raises a High **Manifest Gap**. |
| 15.21 | **No airline feed** | `BE-001` → Manifest → PK 760 | PIA's feed is "Not connected" | Manual confirmation with a reason is the only way. |
| 15.22 | **Reroute** | `TM-001` → Dispatch | *Reroute* an active trip, new driver/truck + reason | Swapped; a replaced truck goes Off duty, a replaced driver goes back to Available; logged in reroute logs and Reports. |
| 15.23 | **Permissions** | any | Sign in as `MON-001` and hunt for a button; open `#/receiving` as `TM-001`; open `#/flights` as `WM-001`; try `TS-001` at the Transport sign-in | Monitor can only *Raise to Ops*; every out-of-role route redirects to that role's home; `TS-001` is refused with *Moved to Transport Manager*. |
| 15.24 | **Legacy routes** | any | Visit `#/appointments` (check-in), `#/storage` (warehouse), `#/cutoffs` (ops), `#/users` (admin) | All redirect to `#/`; old data stays visible only where it is labelled **Legacy**. |
| 15.25 | **Exception lifecycle** | `OPS-001` → Exceptions | *Assign* → *Add note* → *Escalate* → *Resolve* → *Close*, then *Reopen* | Severity climbs to a Critical ceiling; **only Ops** can work one off — every other role can raise and read. |
| 15.26 | **Theme** | any app | Top-bar toggle, then the account menu's three-way control (light / dark / system) | Persists per device in `rabel_theme`; survives *Reset demo data*; the login screen is already themed. Paper surfaces (tag/receipt/manifest previews, labels, QR boxes) stay white in dark mode. |

Console switch used by 15.19 / 15.20 (set it, then reload the app tab):

```js
const s = JSON.parse(localStorage.rabel_v7);
s.simulated = { ...(s.simulated || {}), voucherDrops: { 'FLT-SV-1821': ['0650012346'] } };
// or: manifestDrops: { 'FLT-SV-1821': ['0650012346'] }
localStorage.rabel_v7 = JSON.stringify(s);
```

---

## 16 · Automated gates to run alongside

```bash
npm run check        # lint + typecheck + 293 unit/e2e tests + import/asset build check + seed validation
npm run test:browser # 20 Playwright checks: all 13 apps boot with zero console errors, guards, ?seed=departure
```

A manual failure in §2–§14 almost always shows up in `tests/e2e/departure-line.test.js` (the status
order, who may set each status, scan methods) — run that first when triaging.

## 17 · Sign-off

| Pass | Role | Covered |
| --- | --- | --- |
| §2 | System Admin | accounts · roles · integrations · airline policy · audit |
| §3 | Ops Manager | flights · forecast · areas · exceptions |
| §4 | Traveler | login (Nusuk / booking ref + OTP) · profile · booking · tracking · receipt |
| §5 | Backend Team | Nusuk + airline sync · verify · tag import/assign/release · label sheet · boarding pass |
| §6 | Check-in Staff | route · identity · boarding pass · count · tag and weight per bag · receipt · hand-off |
| §7, §8, §10, §12 | Transport Manager | dispatch · fleet · window board · load · depart · arrive · airport run · seal · drive |
| §9, §11 | Warehouse Manager | receive · screen · request · load · close · holding |
| §13 | Airport Coordinator | seal · offload · SGS handover · voucher |
| §14 | Window Monitor · Ops · Backend | wall board · reports · closure · manifest |
| §15 | every role | exceptions, legacy guards, permissions, theme |

Known gaps (by design, `docs/v7-departure-plan.md` §17): no pull-for-inspection exception for screening,
no airline approval workflow behind an extra bag, and the airline / ground-handler module sits outside
the departure flow.
