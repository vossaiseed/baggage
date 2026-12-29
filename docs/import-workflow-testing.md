# Testing the changed workflow — imports first, flights made by the upload

> **Superseded by [`docs/testing-guide.md`](testing-guide.md)**, the current guide (adds the late-bag path, failure cases and the two-device database checks). Kept for history.

What changed on `main` (merged into `feat/address-stops` on 2026-12-14) is **how a day starts**. Nobody
types a flight any more: you upload files, and the files make the flights. This guide is the step-by-step
local run of exactly that change, from an empty store to a bag on the aircraft.

| | Before | Now |
| --- | --- | --- |
| Airlines | Admin → **Add airline**, one form at a time | Admin → **Import policy file** (CSV), many at once |
| Flights | Ops → **New flight**, typed by hand before any upload | **Created by the Nusuk / airline upload** that names them, cut-off provisional 48 h ahead |
| Backend → Tags | per-flight Import ▸ Assign ▸ Release ladder | **list of every tagged bag**, one card per flight, with search and a flight filter. No import, no Print |
| Check-in home | one card per stop | **one card per flight**, most urgent first → its customers → the stop |

> `docs/demo-testing-guide.md` is the same line on the **sample data** (Siti's bags already on file); its Part C holds the
> branch and failure cases, which apply here too.

---

## Part A · Before you start

### A1 · Serve the suite

```bash
npm run dev     # → http://localhost:5173
```

ES modules need a real HTTP server; opening `index.html` from disk will not work.

### A2 · Start from empty

Open once, in the browser you will test in:

```
http://localhost:5173/system-admin/index.html?seed=departure
```

Every console is signed out and the data is emptied — that is what "reset" means now. You should be left
with exactly this, and nothing else:

| Row | Count |
| --- | --- |
| Staff accounts | one active per role (8); two old Transport Staff accounts are Disabled |
| Collection areas | 3 — Aziziyah, Al-Awali, Shisha |
| Drivers / trucks | 3 / 3 |
| **Airlines, flights, travelers, bags** | **0** |

On the shared database this empties the data **for everyone**. Ask first if someone else is testing.

### A3 · Tabs and sign-ins

One tab per role — each app keeps its own session, so they can all be signed in at once.

| Tab | URL (`http://localhost:5173/…`) | Sign in as |
| --- | --- | --- |
| System Admin | `system-admin/index.html` | `ADM-001` Zaid → 2FA `123456` |
| Backend Team | `backend-team/index.html` | `BE-001` Khalid |
| Ops Manager | `operations-manager/index.html` | `OPS-001` Layla |
| Traveler | `pilgrim/index.html` | Nusuk ID + passport → OTP `123456` |
| Check-in Staff | `checkin-staff/index.html` | `CHK-001` Omar (every area) |
| Transport | `transport/index.html` | `TM-001` Rashid |
| Warehouse | `warehouse-staff/index.html` | `WM-001` Faisal (WH-MAKKAH) |
| Airport | `airport-coordinator/index.html` | `APC-001` (JED) |

Staff PIN `1234` everywhere. The tabs of one browser follow each other by themselves within a few seconds; press **F5** if
one looks behind.

### A4 · The two ordering rules that will save you a reset

1. **Set the real cut-off before verifying.** A flight born from an upload gets a provisional cut-off 48 h out. Verifying
   opens the collections, and they close 4 h before the cut-off, so the real time should be there first.
2. **Verify once the three files agree.** *Match & verify* arranges the collection, creates the bags (as many as the
   airline allows) and tags them. Nobody books. A bag added later, for example an extra bag at the door, is offered back
   as **Tag N bag(s) added since verifying** (Part F).

---

## Part B · The four files

Paste-ready. Every import drawer takes a pasted CSV or a chosen `.csv` file, and offers
**Download a blank file** with just the header.

**1 · Airline policy** — Admin → Airline policy → *Import policy file*

```csv
code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status
SV,Saudia,065,2,2,23,Connected
GA,Garuda Indonesia,126,2,1,20,Connected
```

`code`, `name`, `btic_codes` are required; a blank optional cell keeps the current value. A BTIC issuer
code is **exactly 3 digits** — keep the leading zero (`065`, not `65`); separate several with a space.
`data_feed_status` is literally `Connected` or `Not connected`, and **`Connected` is what lets Backend
reconcile the manifest at the end of the run** — use it.

**2 · Nusuk** — Backend → Data collection → *Import Nusuk file*

```csv
nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark
2000000001,Siti Rahayu,A1234567,SV 1821,Burj Al Noor,402,King Fahd Rd,Aziziyah,+966500000001,next to the pharmacy
2000000002,Dewi Lestari,B2345678,GA 981,Dar Al Salam,11,Al Hijrah Rd,Aziziyah,+966500000002,opposite the clinic
```

First four columns required; `nusuk_id` is exactly 10 digits. **`district` is what links the address to a
collection area** (`Aziziyah`, `Al-Awali` or `Shisha`). `CHK-001` works every area, so one Check-in tab sees the
whole run.

**3 · Airline** — Backend → Data collection → *Import airline file*

```csv
booking_ref,passport,name,flight,boarding_pass_no
SV7K2M,A1234567,Siti Rahayu,SV 1821,BP1821001
GA9P4R,B2345678,Dewi Lestari,GA 981,BP0981001
```

**4 · Hajj Mission** — Backend → Data collection → *Import Hajj Mission file*

```csv
passport,name,group_no
A1234567,Siti Rahayu,G-12
B2345678,Dewi Lestari,G-12
```

Name and passport must agree across all three files, or the traveler is a mismatch instead of `matched`.
The mission roster carries no flight, so it is never compared on one.

---

## Part C · The changed run, step by step

### 1 · Admin imports the airline policy — *new*

**Admin → Airline policy → Import policy file** → paste file 1 → **Import**.

* Toast: `Airline policy: 2 added, 0 updated.`
* The table lists SV and GA with issuer code `065` / `126`, allowance 2 + 2 / 2 + 1, 23 / 20 kg.
* `XX — no airline policy` warning card: gone (no travelers yet).

Do this **first**. An airline code must be in this table before a flight of that airline can be created —
that is the one dependency the new flow has.

### 2 · Backend imports Nusuk — *the upload makes the flights*

**Backend → Data collection → Import Nusuk file** → paste file 2 → **Import**.

* Toast: `Nusuk: 2 rows (2 new). Flight SV 1821, GA 981 created — cut-off 48 h ahead, Ops can change it.`
* The **Flight** filter now offers `SV 1821` and `GA 981` — created by this upload, not typed by anyone.
* Both rows show stage **Awaiting flight data** (Nusuk has them, the airline file does not yet).
* No "Unmapped address" card: `district: Aziziyah` matched the area.

Check the side effects, they are the point of the change:

* **Ops tab → Flights** — two cards, status **New**, cut-off about 48 h out, and the bell carries
  *"Created from an imported file. The cut-off … is provisional — set the real one."*
* The **Forecast** lists them under *Cut-off to confirm* until Ops sets the real time.

Flight codes are normalised, so `sv1821`, `SV1821` and `SV 1821` are the same flight — try one lowercase
row and watch it land on the existing flight rather than making a second one.

### 3 · Ops sets the real cut-off — *the follow-up the provisional one asks for*

**Ops → Flights → ⋯ on the card → Edit cut-off.** Give `SV 1821` a cut-off ~10 h ahead and `GA 981`
~14 h ahead (SV sooner, so it ranks P1 later), add a route like `JED → CGK`, **Save**.

* Toast: `Saved.`
* The window moves with it: with a cut-off 10 h ahead, collection is open at once.

> The field is labelled **Riyadh time**, and that is the zone the cards, the countdowns and every other
> time in the suite use — so what you type is what the card shows back, whatever your device is set to.
> (It reads and writes minutes, so saving an untouched cut-off drops the seconds. That is the field.)

### 4 · Backend imports the airline file, then the Hajj Mission file

Same screen; *Import airline file* is in the ⋯/secondary group beside the primary button.

* Airline toast: `Airline data: 2 rows (0 new).` — 0 new is right, these are the same two people.
* Mission toast: `Hajj Mission: 2 rows, 2 new.`
* Both rows are now **matched**, and the row's ⋯ → **Traveler details** shows Nusuk / airline / Hajj
  Mission side by side with every field agreeing.

Import them in a different order and nothing breaks — the file that arrives last is the one that completes
the match. A flight named only by the airline file is created by that upload too.

### 5 · *(removed: travelers no longer book)*

Verifying arranges the collection. Go to step 6.

### 6 · Backend verifies — one click tags the bags

Back in Backend → Data collection, the bulk bar now offers **Verify all 2 matched** → confirm
**Verify all 2**.

* Both rows read **Verified**, each with a collection and 2 bags (the airline's allowance). One at a time, the toast is
  `Verified — collection arranged, 2 bag(s).`
* Bags go `Declared → Data Verified → Tag Assigned` in one step: the airline's tag is requested from the airline feed,
  assigned and released with nothing to do by hand.
* From an empty store the numbers are deterministic — SV's first pair is **`0651000013` / `0651000024`**
  (issuer `065` + serial + check digit), GA's is **`1261000011` / `1261000022`**.
* **Transport tab** — the bell carries *"Pickup verified — Burj Al Noor"*, and Dispatch lists both
  buildings as stops with readiness **Verified**. Verifying is what makes a building dispatchable.

### 7 · Backend → Tags — *the restored page*

**Backend → Tags & boarding pass → Tags.** Assert what this page is now:

* "4 tagged bag(s)", one card per flight, each bag with its airline tag, traveler, flight and status.
* A **flight filter** and a **search box**: pick `SV 1821` and only its 2 bags remain.
* A **Damaged tag — void & replace** section.
* The other two tabs are **Boarding pass** and **From the airline** (record what the airline delivered: the counts are typed).
* What must **not** be there: *Import tag list*, *Release to check-in*, *Generate sheet*, **Print**, or a separate Tag
  verification page. A "Problem scans" section appears only once there are bad scans.

### 8 · Check-in Staff — *the flight-first home*

**Check-in tab → Assignments.**

* **Flight cards, not stops**: `P1 SV 1821` and `P2 GA 981`, each with cut-off + countdown, customers / to collect /
  done / bags. P1 is the earliest cut-off.
* Tap `SV 1821` → **that flight's customers**, still-to-collect first, ordered by residence (or by route: there is a
  switch), each with address, bags, boarding pass, tags ready, Maps and phone.
* Tap the customer → the collection page. Its **back link returns to the flight**, not to the home.

Then run the door, in order: **Start route** → **Arrived — capture location** →
1. **Confirm identity**: tick the photo box, then scan the Nusuk ID card (**Manual entry** → `2000000001` → Enter).
2. **Give the boarding pass**: **Manual entry** → `BP1821001` → Enter. The Bags card opens only now.
3. **Bags**: type `2` in the (empty) count → **Check count**. Then bag by bag: the airline tag → Enter, its weight
   `20` → Enter. Each row reads *✓ Meets the airline’s limit (max 23 kg)*. There is no Save button.

To scan with no scanner: **Manual entry**, type the code, Enter. **Show code** `demo` reveals the Nusuk ID, the boarding
pass number and each bag's airline tag. Each bag is scanned **once**. The *Finish* card must read "All counts match ✓"
before **Complete check-in** (bags → `Checked-in`, receipt + SMS) → **Hand bags to Transport**. If the traveler brings
fewer bags, the card names the left-over tag to give back to Backend (Backend → Tags → **Unused tags to give back**).

---

## Part D · The tail is unchanged — run it to prove the import-built flight is a normal flight

Verified end to end on a flight created by an upload: 2 bags reached **Loaded on Aircraft**, the flight
closed **Completed**. No bag tag is scanned after the residence: the truck is scanned and
the bags are counted. Condensed, one line per screen:

| # | Role | Screen · do | Expect |
| --- | --- | --- | --- |
| 9 | Transport | Dispatch → tick both buildings, `DRV-001`, `TRK-001` → **Send truck to 2 buildings** | "Truck on its way to 2 building(s)." Driver + truck `Busy` |
| 10 | Transport | Collection trips → the trip → **Confirm count & load** per building (type 2 in the empty box) → **Depart for warehouse** → **Arrived at warehouse** | Bags `Loaded to Collection Truck`; trip `Arrived`; a wrong count blocks that stop only |
| 11 | Warehouse | Receiving → **Start receiving**, scan truck QR `TRK-001` (or plate `RBL 1001`) → the whole load is listed, **no per-bag scan** → **Receive the bags** | Bags `Received at Warehouse`, the 2 h timer starts (amber 90 min, red 120) |
| 12 | Warehouse | Screening → select both → **Mark screened** (Transport may already have sent the airport truck; there is no request) | Bags `Screened` |
| 13 | Transport | Dispatch → Airport runs → **Dispatch airport truck** (`DRV-002`, `TRK-002`) | Airport trip open for WH-MAKKAH |
| 14 | Warehouse | Loading → scan the truck `TRK-002` → tick the 4 bags, type `4` → **Load the 4 picked bags** → **Issue transport voucher (4)**: seal `SEAL-4471`, driver's ID ticked → **Issue voucher** | Bags `Loaded to Airport Truck`; Transport **and** the Coordinator told what is coming |
| 15 | Transport | Airport trips → the trip → **Depart** → **Arrived at the airport** | Bags `In Transit to Airport`; refused without a valid transport voucher |
| 16 | Airport | Seal check: `SEAL-4471` → **Record the seal check** → **Offload** → scan the truck `TRK-002`, type `4` → **Receive the bags at the airport** | Bags `Received at Airport`; a broken seal raises an exception and stops the flight closing, not the offload |
| 17 | Airport | SGS handover → **Start the handover** per flight → **Hand over and request the voucher** (officer + signature) → SGS voucher → **Accept the voucher** | `Handed to Airport Authority` → `SGS Voucher Accepted` |
| 18 | Backend | Manifest → **Confirm loaded** | Bags `Loaded on Aircraft` (the manifest needs the airline's feed `Connected` — file 1 set that) |
| 19 | Ops | Closure → **Checklist** → **Close flight** | Flight `Completed`; every bag accounted for, no High/Critical exception open |

Branch and failure cases (absent traveler, count mismatch, broken seal, damaged tag, cancelled flight,
voucher mismatch) are in `docs/demo-testing-guide.md` Part C.

---

## Part E · Edge cases of the change itself

Each one verified against the services:

| Case | Do | Expect |
| --- | --- | --- |
| **Airline not listed yet** | Import Nusuk naming `SV 1821` **before** the policy file | `Nusuk: 1 rows (1 new). No flight made for airline SV: add it in Admin → Airline policy.` Traveler created, no flight, `no_flight: 1` |
| **…then fix it** | Import the policy file afterwards | `Airline policy: 1 added, 0 updated. Flight SV 1821 created for pilgrims already uploaded.` — the pilgrims are linked, **no re-upload needed** |
| **Unknown airline in a mixed file** | A row naming `EK 100` with no EK policy | The known flights are still created; the toast names EK as the one it skipped |
| **Flight code spelling** | Rows with `sv1821`, `SV1821`, `SV 1821` | One flight, `SV 1821` |
| **Cut-off moved too close** | Verify, then Ops sets a cut-off less than 4 h ahead | `Saved. N collection(s) are still to do, but the new collection window has already closed.` Check-in and Ops are told |
| **Bad BTIC code** | `GA,Garuda,65` | `Airline policy file, line 3: Every BTIC issuer code is exactly 3 digits…` and **nothing is saved** |
| **Code listed twice** | Two `SV` rows | `Airline policy file, line 3: SV is listed twice.` — nothing saved |
| **Header short of a required column** | Drop `btic_codes` | `The airline policy file must have the columns: code, name, btic_codes (missing btic_codes).` |
| **Header only** | No data rows | `The airline policy file has a header line but no rows.` |
| **Re-import a listed airline** | Same code, `bags_allowed,1`, other cells blank | `0 added, 1 updated` — blank cells keep their old values |
| **Not the Admin's screen** | Call the import as `BE-001` | Refused — only `airline_policy:manage` may import it |

---

## Part F · Two bugs this guide turned up, and how to check the fixes

Both were found while writing Part C and are fixed on this branch.

**1 · Bags added after the verdict were stranded.** Verifying set `data_verified`, which moved the row
to stage `verified` and took its *Match & verify* action away; bags added afterwards sat at `Declared`
with no way back in, so check-in could not start and the only fix was a reset.

*Check it:* the way in today is an extra bag at the door. In step 8 count **3** bags instead of 2. The row on Backend →
Data collection stays **Verified**, says how many bags are to tag, and the bulk bar offers **Tag 1 bag(s) added since
verifying**. That (or **Issue tag(s)** on Backend → Tags) takes the bag to `Tag Assigned`. A withdrawn bag never counts, and
a row whose sources stopped agreeing asks for the data first.

**2 · The cut-off field shifted the time twice.** It was filled from `toISOString()` (UTC) into a
`datetime-local` the browser then read back in the device's own zone — at UTC+3, saving an untouched
cut-off moved it 3 h earlier. The field (and the exception "Due" field) now read and write **Riyadh
time**, the zone everything else displays.

*Check it:* Ops → Flights → ⋯ → **Edit cut-off**. The field must show the same clock time as the card's
"cut-off …" line. Press **Save** without editing: the cut-off must not move (bar the seconds a
minute-precision field cannot hold). Type a time and it lands exactly where the card then shows it.

---

## Part G · Automated gates

```bash
npm run check          # lint + typecheck + unit/e2e tests + build-check + seed:departure
npm run test:browser   # Playwright: 13 apps boot clean, route guards, and the pins below
```

The change is pinned by tests — read them as the spec if a step here ever disagrees:

* `tests/unit/adminService.test.js` → *airline policy from a CSV file* (add/update, all-or-nothing validation, permission)
* `tests/unit/flightService.test.js` → *flights made from imported files* (created with a provisional cut-off, pilgrims linked, policy-arrives-late recovery)
* `tests/e2e/apps.spec.js` → *the Tags page and the flight-first Check-in home* (owner-pinned; a merge once swapped them out unnoticed) and *System Admin imports the airline policy from a CSV file*
* `tests/unit/collectionData.test.js` → *bags booked after the data was verified* and `tests/e2e/apps.spec.js` → *bags booked after the data was verified are still offered to the desk* (Part F.1)
* `tests/unit/format.test.js` → *datetime-local fields speak the same zone the screens display*, and the browser check *the flight cut-off field reads and writes Riyadh time, whatever the device is set to* — which runs with the device on `America/New_York` (Part F.2)
