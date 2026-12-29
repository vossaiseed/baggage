# Demo testing guide — A to Z, role by role

> **The Check In label (`RBL-D-…`) has been removed.** The airline's tag is now the only tag scanned or printed, so ignore the label steps below.

> **Out of date for stops 1–5** (it assumes seeded sample data). Use [`docs/testing-guide.md`](testing-guide.md), the current guide.

A single guided run of the Check In departure demo. You follow **one traveler's two bags** from the
moment she books a collection to the moment they are loaded on the aircraft, and each role does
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

### A2 · Load clean demo data

Open this once, in any browser:

```
http://localhost:5173/pilgrim/index.html?seed=departure
```

The store is rebuilt and `?seed=departure` is stripped from the URL. Every console signs you out when
the data is reset — that is expected, you sign in in the next step.

> The same reset lives on **Admin → Integrations → Reset demo data** and **Ops → Reports → Reset demo data**.

### A3 · Open one tab per role and sign them all in

Every app keeps its **own** session key, so all nine tabs can be signed in at the same time. That is
the fastest way to run this guide — you switch tabs instead of signing in and out.

| Tab | URL (`http://localhost:5173/…`) | Sign in as |
| --- | --- | --- |
| Traveler | `pilgrim/index.html` | Nusuk ID + passport + OTP |
| Backend Team | `backend-team/index.html` | `BE-001` Khalid |
| Check-in Staff | `checkin-staff/index.html` | `CHK-001` Omar (Aziziyah) |
| Transport | `transport/index.html` | `TM-001` Rashid |
| Warehouse Manager | `warehouse-staff/index.html` | `WM-001` Faisal (WH-MAKKAH) |
| Airport Coordinator | `airport-coordinator/index.html` | `APC-001` Salman (JED) |
| Window Monitor | `window-monitor/index.html` | `MON-001` Noor |
| Ops Manager | `operations-manager/index.html` | `OPS-001` Layla |
| System Admin | `system-admin/index.html` | `ADM-001` Zaid (then 2FA) |

| Credential | Value |
| --- | --- |
| Staff PIN — every role | `1234` |
| Traveler OTP and Admin 2FA | `123456` |

**The one rule that prevents all confusion:** there is **no live refresh between tabs**. After you act
in one role's tab, press **F5** in the next role's tab before judging what you see.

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
| Airline tag (LPN) | `0650012345` | Imported from the airline CSV at stop 4. Siti's two are **`0650012345`** and **`0650012346`**. |
| Check In label | `RBL-D-000017` | Removed: no longer issued, scanned or printed. |
| Nusuk ID · boarding pass | `2000000001` · `BP-SV1821-001` | Printed on the card and on the airline's pass. At the door, **Show code** `demo` reveals each one, and each bag's airline tag. |
| Truck QR | `TRK-001` or `RBL 1001` | The truck id or its plate. Anything else is refused. |
| Seal number | `SEAL-4471` | You invent it at stop 10 and type the same one at stop 12. |

Any time you want the live truth, in the browser console:

```js
JSON.parse(localStorage.rabel_v7).bags
  .filter(b => b.flight_id === 'FLT-SV-1821')
  .map(b => `${b.tag_no} | ${b.airline_tag_no} | ${b.status}`)
```

### A6 · Who you are following

| | |
| --- | --- |
| **Traveler** | Siti Rahmah · Nusuk `2000000001` · passport `C1234567` · booking `SVK7Q1` |
| **Flight** | SV 1821 (`FLT-SV-1821`) JED → CGK · cut-off ≈ 6 h after you seeded |
| **Residence** | Al-Safwa Hotel, flat 412, Aziziyah → area Aziziyah, warehouse WH-MAKKAH, airport JED |
| **Bags** | 2, already pre-booked by the seed |
| **Her chain of custody** | `CHK-001` → `TM-001` → `WM-001` → `TM-001` → `APC-001` → `BE-001` |

### A7 · The 14 stops at a glance

Several roles appear more than once — that is the real workflow, not a mistake in the guide. The
Transport Manager dispatches a truck, drives it, dispatches the next one and drives that one too
(four stops); a warehouse receives before it loads, so the Warehouse Manager comes back.

| Stop | Role | Account | What happens | Bag status after |
| --- | --- | --- | --- | --- |
| 1 | System Admin | `ADM-001` | Check the day's settings | — |
| 2 | Ops Manager | `OPS-001` | Read the day's picture | — |
| 3 | Traveler | Siti / Ahmad | Book a residence collection | **Declared** |
| 4 | Backend Team | `BE-001` | Verify data, import + release tags | **Data Verified** → **Tag Assigned** |
| 5 | Check-in Staff | `CHK-001` | Check in and tag at the residence | **Checked-in** |
| 6 | Transport Manager | `TM-001` | Dispatch the collection truck | — |
| 7 | Transport Manager | `TM-001` | Load and drive to the warehouse | **Loaded to Collection Truck** |
| 8 | Warehouse Manager | `WM-001` | Receive and screen | **Received at Warehouse** → **Screened** |
| 9 | Transport Manager | `TM-001` | Dispatch the airport truck | — |
| 10 | Warehouse Manager | `WM-001` | Load the airport truck and close it | **Loaded to Airport Truck** |
| 11 | Transport Manager | `TM-001` | Seal, drive, arrive | **In Transit to Airport** |
| 12 | Airport Coordinator | `APC-001` | Seal check, offload, SGS handover, voucher | **Received at Airport** → **Handed to Airport Authority** → **SGS Voucher Accepted** |
| 13 | Backend Team | `BE-001` | Reconcile the manifest, confirm loaded | **Loaded on Aircraft** |
| 14 | Monitor · Ops · Admin · Traveler | — | Verify the trail and close the flight | — |

The 13 statuses move **forward only, one step at a time**. No screen anywhere can skip one.

---

## Part B · The run

### Stop 1 · System Admin — check the day's settings

**Tab:** `system-admin/index.html` · **Sign in:** `ADM-001` / `1234` → 2FA `123456`
**Menu:** Accounts · Roles · Integrations · Airline policy · Audit

| # | Do | Expect |
| --- | --- | --- |
| 1.1 | **Accounts** | 14 demo staff. Old driver logins are **Disabled — "Moved to Driver records"**. No Group Ameer and no check-in counter staff anywhere. |
| 1.2 | **Roles** | Ten role cards, generated from the role presets so they cannot drift from the code. Window Monitor is marked read-only. |
| 1.3 | **Integrations** → **Test connection** on Nusuk, Airline feed and SMS | Each returns a real answer (record counts) and stamps "last tested". |
| 1.4 | **Airline policy** | SV 2+2 / 23 kg / BTIC `065` · GA 2+1 / 20 kg / `126` · PK 2+0 / 23 kg / `214`. |
| 1.5 | **Audit** | Seed entries present; the role and action filters work. |

### Stop 2 · Ops Manager — read the day's picture

**Tab:** `operations-manager/index.html` · **Sign in:** `OPS-001` / `1234`
**Menu:** Flights · Forecast · Exceptions · Areas · Staff · Reports · Closure

| # | Do | Expect |
| --- | --- | --- |
| 2.1 | **Flights** | 5 flights. SV 1944 is **Cancelled** with 8 bags; GA 7005 is flagged **No airline tag**. Counts exclude pre-v7 "Legacy" bags. |
| 2.2 | **Forecast** | Only cut-offs inside the next 24 h, earliest first — SV 1821 at the top. No amber or red yet; colour appears only once a stage runs late. |
| 2.3 | **Areas** | Aziziyah, Al-Awali, Shisha. Each card shows its staff, collections to do and bags waiting for pickup. |
| 2.4 | **Exceptions** | Empty on fresh data. This is the **only** console that can resolve one. |

Leave this tab open. Everything you break later should surface here.

### Stop 3 · Traveler — book a residence collection

**Tab:** `pilgrim/index.html`

Siti is already booked by the seed, so book a **second** traveler to exercise the booking flow.
On the login screen click the demo chip **"Ahmad — to book, GA 981"** (`2000000004` / `BX0987654`) →
**Continue** → OTP `123456`.

| # | Do | Expect |
| --- | --- | --- |
| 3.1 | **Home** | Flight GA 981, its cut-off, the residence, and **Book bag collection**. |
| 3.2 | Edit flat no. / landmark / phone → **Save changes** | Saves and is logged. Name, passport, flight and building are read-only — those come from Nusuk. |
| 3.3 | **Book bag collection** → 2 bags → **Confirm booking** | No time to choose. Booking confirmed, an SMS appears in notifications, and 2 bags are created as **Declared**. |
| 3.4 | Try booking 5 bags | Refused — GA allows 2 + 1 extra. At 3 bags the extra is accepted and marked **Pending approval**. |
| 3.5 | **Track my bags** | One chip per bag (Declared), with the Check In label once it exists. |

Now **log out** and sign in as Siti — `2000000001` / `C1234567`, OTP `123456` — and open **Track**.
Her two bags are **Declared**. Keep this tab; you will refresh it to watch every status land.

### Stop 4 · Backend Team — verify the data, then the tags

**Tab:** `backend-team/index.html` · **Sign in:** `BE-001` / `1234`
**Menu:** Dashboard · Data collection · Tags · Boarding pass · Tag verification · Manifest

| # | Do | Expect |
| --- | --- | --- |
| 4.1 | **Data collection** → **Sync Nusuk**, then **Use simulated airline feed** | 14 travelers, grouped by what each row needs. Switch the view between By flight / By airline / By Nusuk source / By collection area — the numbers never disagree. |
| 4.2 | Find **Siti Rahmah** → **Match & verify** | Her 2 bags go **Declared → Data Verified** and get Check In labels `RBL-D-…`. (**Verify all matched** does the whole queue at once.) |
| 4.3 | **Tags** → SV 1821 → **Import tag list** → sample file **"SV 1821 — Saudia tags"** → **Validate & import** | 8 rows import, **1 is rejected** — the `12345` line, "not 10 digits". Leading zeros are kept as text, never as a number. |
| 4.4 | **Assign** | Tags bind to traveler + flight. Siti gets `0650012345` and `0650012346` from her booking ref. Chips move to Assigned. |
| 4.5 | **Release to check-in** | Bags **Data Verified → Tag Assigned**. Refresh Siti's Track tab — it now says Tag Assigned. |
| 4.6 | **Internal label sheet** → area Aziziyah → **Generate sheet** | One label card per bag with the barcode and QR of its `RBL-D-…` label. |
| 4.7 | **Boarding pass** | Ahmad Yusuf and Mariam Khan are **Flagged** — their copy differs from the airline's. Leave them for Part C. |
| 4.8 | **Tag verification** | SV 1821 counters: imported / assigned / released / scanned. No problem scans yet. |

### Stop 5 · Check-in Staff — at the traveler's residence

**Tab:** `checkin-staff/index.html` · **Sign in:** `CHK-001` / `1234` (Omar, Aziziyah)
**Menu:** Assignments · Exceptions · Handover

There is no check-in counter in this system. The staff member goes to the residence, checks the bags
in there, and hands them to Transport at the pickup point.

| # | Do | Expect |
| --- | --- | --- |
| 5.1 | **Assignments** | Grouped by flight, SV 1821 first (flight priority), stops in nearest-first order. Siti's card shows *Boarding pass: Verified* and 2 bags. |
| 5.2 | Open Siti → **Start route** | **En Route** with an ETA; the traveler gets an in-app notice and an SMS — check her tab. |
| 5.3 | **Arrived — capture location** | **Arrived**, GPS recorded (simulated if the browser blocks location). |
| 5.4 | **1 · Confirm identity**: tick *Photo / ID matches the traveler*, then scan the **Nusuk ID card**: **Manual entry** → `2000000001` → Enter | "Nusuk ID matches." → **1 · ID confirmed**, "Verified by Backend ✓". There is no passport box. A traveler Backend has **not** verified shows **Call supervisor — stop** instead. |
| 5.5 | **2 · Give the boarding pass**: **Manual entry** → `BP-SV1821-001` → Enter, then give the pass to the traveler | "✓ BP-SV1821-001 given to Siti Rahmah". Until then the Bags card reads "Opens when the boarding pass is given." Another traveler's pass is refused. |
| 5.6 | **3 · Bags**: how many bags? `2` → **Check count** | "Count matches." One row per bag appears. |
| 5.7 | Bag by bag: **Manual entry** → the bag's airline tag → Enter, then its weight → Enter (`20`, then `21`). **Show code** `demo` on the row reveals the tag | One scan per bag. After the scan the cursor is in that bag's weight; after Enter the scanner is ready for the next bag. Each row reads "✓ Meets the airline’s limit (max 23 kg)". Type `25` to see the row turn red with **Repack required**, then correct it. A repeated tag is refused as **Duplicate**. There is no Save button. |
| 5.8 | **Finish** card | 2 bags, 2 tagged, 2 weighed, "All counts match ✓". While something is missing it says what, for example "Bag 2 has no weight". |
| 5.9 | **Complete check-in** | Bags **Tag Assigned → Checked-in**. Receipt `RCPT-ASG-…` plus SMS; the assignment becomes **Collected**. Refresh Siti's tab — the digital receipt lists both tag numbers. |
| 5.10 | **Hand bags to Transport** | Assignment **Handed to Transport**, Aziziyah's pending pickups +2, and the Transport Manager is notified. |

### Stop 6 · Transport Manager — dispatch the collection truck

**Tab:** `transport/index.html` · **Sign in:** `TM-001` / `1234`
**Menu:** Dispatch · Collection trips · Airport trips · Drivers · Trucks · Window board · Reports

| # | Do | Expect |
| --- | --- | --- |
| 6.1 | **Dispatch** | The Aziziyah row shows 2 pending pickups, the flight priority and the alert level. |
| 6.2 | Driver **Hamza Qureshi** + truck **TRK-001** → **Dispatch** | A Collection trip is created, driver and truck go **Busy**, and the trip appears under **Collection trips**. A second dispatch for the same area is refused while this one is open. |
| 6.3 | **Drivers** / **Trucks** | DRV-001 and TRK-001 read Busy. Try **Off duty** — refused until the trip is rerouted off them. |
| 6.4 | **Window board** | Read-only per-area rows carrying exactly the numbers the Dispatch screen showed. |

### Stop 7 · Transport Manager — run the collection trip

**Same tab, same sign-in.** Dispatching and driving are both yours now. Open **Collection trips**
(or press **Open** on the trip row you just created on Dispatch).

| # | Do | Expect |
| --- | --- | --- |
| 7.1 | Open the trip | Area, truck, driver, and the bag count taken from check-in's hand-off log. |
| 7.2 | Presented `2` → **Confirm count & load** | Bags **Checked-in → Loaded to Collection Truck**; Aziziyah's pending pickups return to 0. Typing `1` or `3` instead raises a **Count Mismatch** and blocks the load. |
| 7.3 | **Depart for warehouse** | Trip **En Route**; the Warehouse Manager is notified. |
| 7.4 | **Arrived at warehouse** | Trip **Arrived**; the driver and truck are **Available** again. |

### Stop 8 · Warehouse Manager — receive and screen

**Tab:** `warehouse-staff/index.html` · **Sign in:** `WM-001` / `1234` (Faisal, WH-MAKKAH)
**Menu:** Monitor · Upcoming · Receiving · Screening · Loading · Holding · Exceptions

| # | Do | Expect |
| --- | --- | --- |
| 8.1 | **Upcoming** → **Receive this truck** | The inbound collection truck is listed, most urgent flight first. |
| 8.2 | **Receiving** → **Start receiving** → scan `TRK-001` (or `RBL 1001`) | The truck QR is accepted once; any other value is refused. The screen switches to asking for each Check In label. |
| 8.3 | Scan both `RBL-D-…` labels | Progress 2 / 2. A repeat is **Duplicate**; a label belonging to another truck is refused and raises **Count Mismatch**. |
| 8.4 | **Receive the bags** | Count matches → bags **Loaded to Collection Truck → Received at Warehouse**, arrival time stamped. A short count instead raises a High **Count Mismatch** naming the missing labels and blocks the receipt. |
| 8.5 | **Monitor** | Per-flight stage counts and the 2 h warehouse timer — amber at 90 min, red at 120 min. |
| 8.6 | **Screening** → select both bags → **Mark screened** | Bags **Received at Warehouse → Screened**. Screening is a bulk step, not a scan point — bags are scanned in and scanned out again. Cancelled-flight bags are excluded with a reason. |
| 8.7 | **Transport** → Dispatch → Airport runs | The airport truck can be dispatched as soon as the load is received (no request from the warehouse) |

### Stop 9 · Transport Manager — dispatch the airport run

Back to the Transport tab, **F5**.

**Dispatch** → **Airport runs** → driver **Idris Mwangi**, truck **TRK-002**
→ **Dispatch airport truck**.

Expect one open airport truck per warehouse — a second request for WH-MAKKAH is refused while this
one is open.

### Stop 10 · Warehouse Manager — load the airport truck

Back to the Warehouse tab, **F5**.

| # | Do | Expect |
| --- | --- | --- |
| 10.1 | **Loading** → scan each `RBL-D-…` label onto the airport truck | Bags **Screened → Loaded to Airport Truck** and appear on the board. An un-screened or duplicate label is refused. |
| 10.2 | **Issue transport voucher (2)** → seal `SEAL-4471`, tick the driver's ID → **Issue voucher** | Trip **Loaded**. Transport **and** the Airport Coordinator are both told what is coming. |

### Stop 11 · Transport Manager — drive to the airport

Transport tab, **F5**. Open **Airport trips** and open the trip.

| # | Do | Expect |
| --- | --- | --- |
| 11.1 | **Depart** (the warehouse must have issued the voucher) | Bags **Loaded to Airport Truck → In Transit to Airport**. Pressing it again changes nothing — this step is idempotent on purpose. |
| 11.2 | **Arrived at the airport** | The truck is at the gate, waiting for the Coordinator's seal check. |

### Stop 12 · Airport Coordinator — offload, hand over, voucher

**Tab:** `airport-coordinator/index.html` · **Sign in:** `APC-001` / `1234` (Salman, JED)
**Departure menu:** Incoming trucks · Seal check · Offload · SGS handover · Voucher

| # | Do | Expect |
| --- | --- | --- |
| 12.1 | **Incoming trucks** | The run from WH-MAKKAH with its bag count and flight. |
| 12.2 | **Seal check** → seal `SEAL-4471`, mark it intact → **Record the seal check** | Passes. A wrong number or a broken seal raises **Seal Broken** and blocks the offload until Ops releases it. |
| 12.3 | **Offload** → **Offload this truck** → scan both `RBL-D-…` labels | One scan per bag; duplicates refused. |
| 12.4 | **Receive the bags at the airport** | Count matches → bags **In Transit to Airport → Received at Airport**. |
| 12.5 | **SGS handover** → start the handover for SV 1821 | The manifest **is** the airline-tag list: both LPNs are listed and there is nothing to scan. Only a bag you press **Dispute** on has to be scanned again. |
| 12.6 | Officer `A. Officer`, signature `sig-001` → **Hand over and request the voucher** | Bags **Received at Airport → Handed to Airport Authority**; SGS issues voucher `SGS-…`. |
| 12.7 | **Voucher** → **Accept the voucher** | Bags **Handed to Airport Authority → SGS Voucher Accepted**. |

### Stop 13 · Backend Team — close the line

Backend tab, **F5**.

| # | Do | Expect |
| --- | --- | --- |
| 13.1 | **Manifest** → SV 1821 | Saudia's feed reads Connected; the manifest count equals the bags at SGS Voucher Accepted; gap 0. |
| 13.2 | **Confirm loaded** | Bags **SGS Voucher Accepted → Loaded on Aircraft** — the 13th and final status. |

### Stop 14 · Verify the trail and close the flight

| # | Tab | Do | Expect |
| --- | --- | --- | --- |
| 14.1 | Traveler | Siti's tab, **F5** | Both bags **Loaded on Aircraft**; the journey timeline shows every step with its time. |
| 14.2 | Window Monitor | `window-monitor/index.html` as `MON-001` | One read-only wall board: the same flight counts as Ops, the areas, the exception totals. Full-screen button, 30 s refresh, and no action anywhere except **Raise to Ops**. |
| 14.3 | Ops | **Flights** → SV 1821 → **Bags & details** | The counts agree with the monitor exactly — both read the same model. |
| 14.4 | Ops | **Reports** → **Export bags CSV**, then exceptions and scans | CSVs download. The bag ledger carries the full 13-step history and every scan carries a method. |
| 14.5 | Ops | **Closure** → SV 1821 → **Checklist** → **Close flight** | Every bag accounted for and no High or Critical exception open → the flight closes. Lower severities appear as warnings only. |
| 14.6 | Admin | **Audit** | The whole run, in order: `traveler.verify`, `tag.release`, `checkin.complete`, `bag.advance` ×13, `manifest.confirm`. |

**That is the A-to-Z pass.** One traveler, 13 statuses, 9 roles, every hand-off scanned once.

---

## Part C · Branch and failure cases

Run these after the main pass. Each is independent and most need a *different* traveler rather than a
fresh reset — the seed deliberately leaves one traveler set up for each case.

### Traveler

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C1 | Over the airline limit | Sign in as Mariam — chip *"Mariam — PK 760 (no extra bags)"* (`PKT9S2` / `PK4455667`) — and book 3 bags | Refused. PK allows 2 + 0. |
| C2 | Visit again | After "Traveler Absent": **Track** → **Visit me again** | The collection goes back to **Assigned**. |

### Backend Team

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C3 | Data mismatch — name | **Data collection** → Dewi Lestari → **Fix the mismatch** (pick the right source + a reason) | Re-verifies. Verify is refused while the row is still mismatched. |
| C4 | Data mismatch — passport | Hassan Ali → **Fix the mismatch**, or **Reject & notify Ops** | Fix clears it; reject sends a note to Ops. |
| C5 | Missing from airline data | Khalid Rahman (`2000000013`) | Listed as missing. Cannot be verified until an airline record exists. |
| C6 | Unmapped address | Noor Fatima (Kudai) → **Link area** | Her residence is linked to a collection area; her booking then works. |
| C7 | Boarding-pass fix | **Boarding pass** → Ahmad Yusuf → **Fix & re-verify** with a reason | Verified, flag cleared. |
| C8 | Flight with no airline tags | **Tags** → GA 7005 → verify a traveler, then ⋯ → **Issue internal tags only** | Bags reach **Tag Assigned** on the Check In label alone, carry a *No airline tag* badge, and Ops is notified. |
| C9 | Damaged tag | After C13: **Tags** → **Void & replace** | The old LPN goes **Void**; a spare from the *same batch* (`0650012351` / `52`) is assigned and released. No reprint, and the request closes. |
| C10 | Nusuk outage fallback | **Admin → Integrations → Simulate outage** on Nusuk, then Backend → **Verify from flight data** with a reason | Only works while Nusuk is down and only for a traveler Nusuk never returned. Bags advance to Data Verified, Ops is notified. When Nusuk returns and disagrees, the traveler comes back as **recheck**. |
| C11 | Manifest gap | Set the console switch below, then **Manifest** | The gap is shown. **Confirm loaded (manual)** demands a reason; **Notify Ops** raises a High *Manifest Gap*. |
| C12 | No airline feed | **Manifest** → PK 760 | PIA reads *Not connected*; a manual confirmation with a reason is the only route. |

### Check-in Staff

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C13 | Damaged tag at the residence | Bag row ⋯ → **Report damaged tag** | A request lands in Backend → Tags. Continue at C9. |
| C14 | Traveler absent | Sign in `CHK-001` / `1234` → Fatima Noor (seeded absent) → **Start route** → **Traveler not at residence** | **Traveler Absent** exception plus **Visit again** while collection is open — or Ops is notified if no slot is left. |
| C15 | Not verified by Backend | As `CHK-001`, open a traveler Backend has not verified → **Start route** → **Arrived** | *Call supervisor* and a full stop. Check-in cannot continue; Ops is notified. |
| C16 | Extra bag | After the boarding pass, count one bag more than expected, within the airline's extra limit → **Check count** | An extra bag is created, "Waiting for a tag from Backend", and a tag request goes to Backend → **Issue tag(s)**. |
| C17 | Fewer bags | After the boarding pass, count fewer than expected | The missing bags are withdrawn and a **Count Mismatch** is raised (none when the expected number was only the airline's allowance). The tags of the bags not brought become **Unused**: the card says which to give back to Backend, the scanner refuses them, and Backend → Tags lists them under **Unused tags to give back** → **Mark returned**. |
| C18 | Repack | Type a weight over the airline maximum | The row turns red, "Repack required", and Finish reads "Bag N is over the weight limit: repack it" until it is re-weighed under the limit. |
| C19 | Bad scans | On any scan screen type `12345`, then a tag from another flight, then repeat a good one | **Invalid format** → **Wrong flight** → **Duplicate**. Each writes a ScanEvent and a deduped exception. |

### Transport

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C20 | Count mismatch on load | `TM-001` → **Collection trips** → trip → presented count ≠ the hand-off log | **Count Mismatch** raised and the load blocked. |
| C21 | Reroute | `TM-001` → **Dispatch** → **Reroute** an active trip with a new driver/truck + reason | Swapped; a replaced truck goes Off duty, a replaced driver goes back to Available; logged in the reroute log and in Reports. |

### Warehouse Manager

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C22 | Cancelled flight → holding | **Holding** → SV 1944's 8 seeded bags → select → **Move to holding** (a rack is required) | Bags **Held – Cancelled Flight** in the separate holding area. Only cancelled-flight bags may be held. |
| C23 | Return to traveler | **Holding** → **Return to traveler** with the ID check + signature | **Returned to Traveler**. |
| C24 | Rebook and re-enter the line | Ops → Flights → SV 1944 → **Rebook selected** to SV 1821, Backend issues a **new** tag, then Warehouse → **Release back to the line** | The bag re-enters at **Tag Assigned** with a new tag and rejoins at the stage it was held from. |

### Airport Coordinator

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C25 | Broken seal | **Seal check** → mark the seal broken | **Seal Broken** exception; the offload is blocked until Ops resolves it. |
| C26 | Voucher mismatch | Set the console switch below *before* the handover, then hand over and accept | Voucher **Mismatch**, an **SGS Voucher Mismatch** exception, and only the matching bags advance. |

### Ops Manager, Window Monitor, System Admin

| # | Case | Steps | Expect |
| --- | --- | --- | --- |
| C27 | Exception lifecycle | **Exceptions** → **Assign an owner** → **Add a note** → **Escalate** → **Resolve** → **Close** → **Reopen** | Severity climbs to a Critical ceiling. **Only Ops** can work an exception off; every other role can raise and read. |
| C28 | Cancel fan-out *(do this last — it changes a live flight)* | **Flights** → **Cancel flight** on a live flight | No bag moves. Future collections go **Cancelled**; all seven operational roles and every affected traveler are notified in-app and by SMS; bags already in the line appear in the warehouse or airport holding queue. |
| C29 | Move a cut-off | **Flights** → edit a cut-off → **Save** | The 12 h window is re-derived and any collection now outside it is reported. |
| C30 | Permissions | Sign in as `MON-001` and hunt for a button; open `#/receiving` as `TM-001`; open `#/flights` as `WM-001`; try to sign in as `TS-001` | The Monitor can only **Raise to Ops**. Every out-of-role route redirects to that role's own home, and `TS-001` is refused with *Moved to Transport Manager*. |
| C31 | Legacy routes | Visit `#/appointments` (check-in), `#/storage` (warehouse), `#/cutoffs` (ops), `#/users` (admin) | All redirect to `#/`. Old data stays visible only where it is labelled **Legacy**. |
| C32 | Theme | Top-bar toggle, then the account menu's light / dark / system control | Persists per device, survives **Reset demo data**, and the login screen is already themed. Tag, receipt and manifest previews stay white in dark mode — they stand for printed paper. |

Console switch used by C11 and C26 — set it, then reload that app's tab:

```js
const s = JSON.parse(localStorage.rabel_v7);
s.simulated = { ...(s.simulated || {}), voucherDrops: { 'FLT-SV-1821': ['0650012346'] } };
// or: manifestDrops: { 'FLT-SV-1821': ['0650012346'] }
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
drives one bag through all 13 statuses and asserts the status order, that each step was set by a role
the permission rules allow, and that every scan carries its method.

---

## Part E · Sign-off

| Stop | Role | Covered |
| --- | --- | --- |
| 1 | System Admin | accounts · roles · integrations · airline policy · audit |
| 2 | Ops Manager | flights · forecast · areas · exceptions |
| 3 | Traveler | login · profile edit · booking · limits · tracking |
| 4 | Backend Team | Nusuk + airline sync · verify · tag import / assign / release · label sheet · boarding pass |
| 5 | Check-in Staff | route · identity · boarding pass · count · tag and weight per bag · receipt · hand-off |
| 6, 7, 9, 11 | Transport Manager | dispatch · fleet · window board · load · depart · arrive · airport run · seal · drive · reroute |
| 8, 10 | Warehouse Manager | receive · screen · request · load · close |
| 12 | Airport Coordinator | seal · offload · SGS handover · voucher |
| 13 | Backend Team | manifest reconciliation · confirm loaded |
| 14 | Monitor · Ops · Admin | wall board · reports · closure · audit |
| C1–C32 | every role | exceptions, outages, permissions, legacy guards, theme |

Known gaps, by design (`docs/v7-departure-plan.md` §17): there is no pull-for-inspection exception for
screening, no airline approval workflow behind an extra bag, and the airline / ground-handler module
sits outside the departure flow.
