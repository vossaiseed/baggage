# Test data: airline policy, flight schedule, Nusuk, airline, Hajj Mission and airline documents files

`main/` is the big set: 8 airlines,
9 flights and 43 travelers across all three collection areas. Each traveler is there to test one thing.
The names, passports, Nusuk IDs, phone numbers and booking refs are all made up.

The files are built by [`generate.py`](generate.py). To add or change travelers, edit its `TRAVELERS` list and
run `python3 docs/test-data/generate.py`. Nusuk IDs start at `2100000001`, so they never collide with
`basic/` (`20000000xx`, the travelers of [`testing-guide.md`](../testing-guide.md)).

**The flight schedule files carry dates.** `generate.py` writes them three days after the day it runs (Riyadh), every
flight departing at 18:00 with its bag cut-off at 12:00. A schedule with a past date is refused, so **run
`python3 docs/test-data/generate.py` on the day you test** (it changes only the dates). The other files have no dates.

## What you need for a manual test

**One full run needs 6 files and 4 kinds of paper.** Every set below has both.

| # | File | Who imports it |
| --- | --- | --- |
| 1 | Airline policy | System Admin |
| 2 | Flight schedule | Ops (or the airline, through its portal) |
| 3 | Nusuk list | Backend |
| 4 | Airline passenger list | Backend (or the airline) |
| 5 | Hajj Mission list | Backend |
| 6 | Airline documents: boarding pass and tag numbers | Backend (or the airline) |

| Paper, in [`printouts/`](printouts/) | Scanned by |
| --- | --- |
| ID card (QR) · boarding pass (Code 128) · bag tags (ITF) — `<set>.pdf` | Check-in Staff at the door, in that order |
| Truck codes (QR) — `trucks.pdf`, the same for every set | Check-in, Warehouse, Airport |

No printer? Open the PDF on a second screen or a phone and scan it there, or type the numbers with **Manual entry**.
The app makes the rest itself: baggage receipt, Transport voucher, SGS voucher, CSV reports.

| To test | Set | Travelers |
| --- | --- | --- |
| **Start here**: the whole line once, then the small failure cases | `basic/` | 2 (+ 4 in `extra/`) |
| The airline portal | `airline-portal/` | 6 |
| Boarding passes and tags at the door | `airline-docs/` | 11 |
| Ops' flight schedule | `flight-schedule/` | 11 |
| The same flight on two dates | `repeat-flight/` | 4 |
| Prohibited items | `prohibited-items/` | 10 |
| Transport voucher and seal | `transport-voucher/` | 10 |
| Every data problem at once | `main/` | 43 |
| A bigger run with no data problems | `three-flights/` · `five-flights/` | 36 · 50 |
| Files that must be refused | `edge/` | — |

**On the day you test:** run `python3 docs/test-data/generate.py` (new flight dates). The paper carries no dates, so print it
once. Import **one set per run**, each time from empty.

## The basic set (`basic/`): 2 flights × 1 traveler

`01` to `06` are the six files, in import order, for `testing-guide.md` Part B: Siti Rahayu on SV 1821 and Dewi Lestari on
GA 981, 2 bags each. `extra/` has the files for the cases that need their own. Each case starts from empty with `01` and `02`,
unless it says otherwise.

| Case | Files in `extra/` | Expect |
| --- | --- | --- |
| A wrong line in the documents file (C2c) | `documents-wrong-boarding-pass.csv` instead of `06` | 3 accepted, line 2 refused: "Boarding pass BP0981001 is not Siti Rahayu's (the airline file gave BP1821001)." One of Siti's bags waits at Data Verified |
| Mismatch and missing (C3) | `mismatch-1-nusuk.csv`, `mismatch-2-airline.csv`, `mismatch-3-hajj-mission.csv` instead of `03`–`05` | Ahmad **mismatch · name**, Khalid **missing · not in Hajj Mission**, Siti and Dewi matched |
| An address in no collection area (Part D) | `no-area-1-nusuk.csv`, `-2-airline`, `-3-hajj-mission`, `-4-airline-documents` | Omar Farooq is **Verified**, "No bags yet — The address is not linked to a collection area." **Link area** makes his 2 bags and they are tagged at once |
| Nusuk is down (B13) | Admin → Integrations → Nusuk → **Simulate outage**; `nusuk-down-1-airline.csv`; after **End simulated outage**, `nusuk-down-2-nusuk-is-back.csv` | Zara Malik is **Flight data only**; **Verify from flight data** asks for a reason. The second file has the same passport as "Zahra Malik": still one traveler, **Re-check against Nusuk** |
| A damaged tag | after `06`: `damaged-tag-spare.csv` | 1 tag on file, no bag tagged. When Check-in reports Siti's tag damaged, Backend → Tags → **Void & replace** gives the bag `0651000009` |
| Cancel and rebook (O16) | with Siti's bags at the warehouse: `rebook-1-flight-schedule.csv` (Ops). Cancel SV 1821, move the bags to holding, rebook them to SV 1823, **then** `rebook-2-airline-documents.csv` (Backend) | "2 tag(s) accepted"; Tags → **Issue new tag(s)** gives the bags `0651000011` and `0651000012`. Imported before the rebooking, both lines are refused: Siti is not on SV 1823 yet |

Two limits of the app, not of the files: a traveler known only from the airline's list has no address, so no collector can be
sent (C5c, the passport check at the door, is covered by the automated tests only); and after a rebooking a **new** boarding
pass number is refused, because the airline's list still has the old one, so `rebook-2` leaves it empty.

## Printing the paper (`printouts/`)

`node docs/test-data/print-documents.mjs [set…]` builds the PDFs from the CSV files; run it again only after changing
travelers or tags. `--check` also reads every code back with the scanner library the apps use. Print at 100 %. Everything is
made up and every piece says TEST ONLY.

## Run order (start from empty: `/system-admin/index.html?seed=departure`)

| # | Who | Screen | File |
| --- | --- | --- | --- |
| 1 | Admin | Airlines → **Import policy file** | `main/01-airline-policy.csv` |
| 1b | Ops | Flights → **Import flight schedule** | `main/01b-flight-schedule.csv` |
| 2 | Backend | Data collection → **Import Nusuk file** | `main/02-nusuk.csv` |
| 3 | Backend | **Import airline file** | `main/03-airline.csv` |
| 4 | Backend | **Import Hajj Mission file** | `main/04-hajj-mission.csv` |
| 4b | Backend | **Verify all N matched** | — |
| 5 | Backend | Tags & boarding pass → **From the airline** → **Import airline documents file** | `main/05-airline-documents.csv` |

The schedule is what makes the flights: a Nusuk or airline file naming a flight that is not in it keeps those
pilgrims with no flight (**Flight not in the schedule**) until Ops uploads it. The airline documents file brings the
boarding passes and the tags, one line per tag; until it is in, verified bags wait at **Data Verified**. It can
come before or after **Verify**.

`main/travelers-expected.csv` lists every traveler and what the run should show for them.

### What each import returns (checked against the services on an empty store)

| File | Result |
| --- | --- |
| Policy | 8 added, 0 updated |
| Flight schedule | 9 new: SV 1821, SV 1944, GA 981, PK 760, MH 151, BG 3011, 6E 61, XY 401, TK 95 |
| Nusuk | 42 rows, 42 new. No flight outside the schedule, no unknown airline |
| Airline | 42 rows, 1 new (Zainab, airline only), 41 updated |
| Hajj Mission | 43 rows, 42 new, **1 unmatched** (Hamid Ansari names nobody) |
| Verify all | 37 verified → 69 bags at **Data Verified** (Abdul Karim's address is unmapped: no bags yet) |
| Airline documents | 71 tag(s) accepted, 0 refused, **69 bag(s) tagged** (all at Tag Assigned). Only the 37 matched travelers have lines, so SV 1821 (6 of 10 boarding passes, 12 of 22 tags) and PK 760 (5 of 6, 10 of 12) read **Some still missing**, and Ops and Backend get "Airline documents short"; the other 7 flights wait for the **printed pack** (*to come* or *overdue*) until Backend presses **Mark received** |

After the four data files: **37 matched**, 3 mismatch, 3 missing.

| Flight | Matched | Other |
| --- | --- | --- |
| SV 1821 | 6 | 5: mismatch name / passport / flight, missing mission, missing airline |
| SV 1944 | 2 | 0 |
| GA 981 | 4 | 0 |
| PK 760 | 5 | 1: Zainab, missing Nusuk |
| MH 151 | 4 | 0 |
| BG 3011 | 9 | 0 (1 of them has an unmapped address) |
| 6E 61 | 3 | 0 |
| XY 401 | 2 | 0 |
| TK 95 | 2 | 0 |

## Airlines: what each one tests

| Code | Airline | BTIC | Bags + extra | Max kg | Feed | Tests |
| --- | --- | --- | --- | --- | --- | --- |
| SV | Saudia | 065 | 2 + 2 | 23 | Connected | Main flight, all the data problems, two SV flights |
| GA | Garuda Indonesia | 126 | 2 + 1 | 20 | Connected | Low weight limit: weigh 21 kg to see "repack" |
| PK | Pakistan International | 214 | 2 + 1 | 23 | Connected | Airline-only traveler; name case and spacing differences |
| MH | Malaysia Airlines | 232 | 2 + 0 | 23 | Connected | No extra bags; a traveler with no building name |
| BG | Biman Bangladesh | 997 | 2 + 1 | 23 | Connected | Large group (8) at one building; unmapped district |
| 6E | IndiGo | 312 | 1 + 1 | 15 | **Not connected** | Manifest **Confirm loaded** cannot work; 1 bag, 15 kg |
| XY | flynas | 593 | 1 + 0 | 20 | Connected | Strictest allowance: an extra bag at the door is refused |
| TK | Turkish Airlines | 235 236 | 3 + 1 | 32 | Connected | Two issuer codes; the most generous allowance |

## Travelers: the cases worth looking at

| Case | Who | Expect |
| --- | --- | --- |
| Same address, one stop | Siti, Budi, Nur Aini (Burj Al Noor, SV 1821) | One arrival for all of them. Nur Aini's building is typed `burj al-noor`, and it still groups |
| Same building, same airline, other flight | Agus, Rina (Burj Al Noor, **SV 1944**) | Offered in the same window under their own flight, **not ticked** |
| Spelling is not guessed | Wulan (`Al-Safwah Hotel`) vs Hendra and Bambang (`Al Safwa Hotel`) | Two separate stops |
| Same building, other airline | Shisha Garden: MH ×3 and TK ×2. Al Marwa Inn: PK ×2 and XY ×2. Makkah Towers: GA ×1 and 6E ×3 | Never grouped across airlines |
| No building | Zulkifli (MH 151) | Single visit, never grouped |
| Large group | Al Hidaya Residence, BG 3011, 8 people | One stop with 8 travelers (up to 24 bags) |
| Unmapped district | Abdul Karim (`Misfalah`) | "Unmapped address" card on Backend |
| District typed differently | Muhammad Bilal (`al-awali`) | Still maps to Al-Awali |
| Flight typed differently | Bambang: Nusuk says `sv1821` | Lands on SV 1821, no second flight |
| Name: case and spaces | Aisha Bibi: airline says `AISHA  BIBI` | Matched |
| Mismatch: name | Ahmad Yusuf: airline says `Ahmed Yusof` | **mismatch · name**, then fix it in the drawer |
| Mismatch: passport | Fitri: airline says `A0123465` | **mismatch · passport** |
| Mismatch: flight | Joko: airline books SV 1944 | **mismatch · flight** |
| Missing from Hajj Mission | Lestari Wahyuni | **missing**; refused by Match & verify; not counted in Verify all |
| Missing from airline | Yanto Saputra | **Awaiting flight data** |
| Missing from Nusuk | Zainab Hussain (`PKZH01`) | **missing · not in Nusuk** |
| Mission row names nobody | Hamid Ansari | Counted as unmatched in the toast |
| CSV quoting | `"Abdul Rahman, Haji"`, landmark `lift B, "Tower 2"` | Name keeps its comma; landmark keeps its quotes |

## Edge-case files (`edge/`): import each one on its own

The policy and schedule files are all-or-nothing: a bad line saves nothing. The Nusuk, airline, mission and schedule
files are meant for a store that already has the main policy.

| File | Expect |
| --- | --- |
| `policy-bad-btic.csv` | line 2: Every BTIC issuer code is exactly 3 digits… |
| `policy-bad-code.csv` | line 2: an airline code is 2 letters or digits, e.g. SV. |
| `policy-bad-feed-status.csv` | line 2: The data feed is either Connected or Not connected. (`connected` in lowercase is refused) |
| `policy-bags-not-whole.csv` | line 2: Bags allowed must be a whole number from 0 to 9. |
| `policy-weight-too-high.csv` | line 2: Maximum bag weight must be between 1 and 50 kg. |
| `policy-duplicate-code.csv` | line 3: SV is listed twice. |
| `policy-good-then-bad.csv` | line 3 fails (EK BTIC `17`), so QR on line 2 is **not** saved either |
| `policy-missing-column.csv` | must have the columns: code, name, btic_codes (missing btic_codes) |
| `policy-header-only.csv` | header line but no rows |
| `policy-update-blank-cells.csv` | after the main policy: 0 added, 1 updated. SV becomes 1 bag; extra 2, 23 kg and Connected are kept |
| `nusuk-bad-id.csv` | line 2: a Nusuk ID is exactly 10 digits ("210000001") |
| `nusuk-blank-passport.csv` | line 2: "passport" is empty. |
| `nusuk-missing-column.csv` | must have the columns: nusuk_id, name, passport, flight (missing flight) |
| `nusuk-unknown-airline.csv` | (before any schedule) 2 rows, 2 new, `no_flight: 2`: EK is named as an airline with no policy, and "Not in the flight schedule yet: SV 1821" (Ops gets "Flight not in the schedule: SV 1821") |
| `airline-missing-column.csv` | must have the columns: … (missing flight) |
| `mission-header-only.csv` | header line but no rows |
| `mission-blank-name.csv` | line 2: "name" is empty. |
| `documents-missing-column.csv` | The airline documents file needs the columns: … (tag_no is missing) |
| `documents-header-only.csv` | The file has no rows. |
| `policy-semicolons.csv` | **accepted**: a good file as Excel saves it, with semicolons (2 added) |
| `schedule-unknown-airline.csv` | line 3: airline EK is not in the airline policy. SV 1821 on line 2 is **not** saved either (all or nothing) |
| `schedule-bad-time.csv` | line 2: "25:00" is not a baggage cut-off time. Write it as HH:MM (24 h, Riyadh time). |
| `schedule-past-date.csv` | line 2: SV 1821 on 2025-05-20 is in the past. |
| `schedule-duplicate.csv` | line 3: SV 1821 on <date> is on two lines. |
| `schedule-unknown-airport.csv` | line 2: airport XXX is not known. Use JED or MED. |
| `schedule-missing-column.csv` | The flight schedule needs the columns: flight, flight_date, departure_time, baggage_cutoff_time, airport (airport is optional). Missing: baggage_cutoff_time. |

## Small clean set (`three-flights/`): 3 flights × 12 travelers

For a quick full run with no data problems. Each flight has 4 travelers in each area (Aziziyah, Al-Awali,
Shisha): 2 in each of two buildings, so every area has two stops per flight. Import the four files in the same
order as above (policy, schedule, the three data files, verify, airline documents). `travelers.csv` lists the sign-in
details (Nusuk ID + passport) for each traveler.

| Flight | Airline | Aziziyah | Al-Awali | Shisha |
| --- | --- | --- | --- | --- |
| SV 1821 | Saudia (2 bags, 23 kg) | Burj Al Noor · Al Rawda Tower | Awali Pearl Residence · Awali Gardens | Shisha Garden Hotel · Shisha Crescent Hotel |
| GA 981 | Garuda (2 bags, 20 kg) | Dar Al Salam · Al Fajr Residence | Al Marwa Inn · Al Marwa Tower | Al Hidaya Residence · Al Hidaya Annex |
| PK 760 | PIA (2 bags, 23 kg) | Makkah Towers Residence · Zamzam Residency | Al Noor Suites · Awali Heights | Shisha Plaza Hotel · Shisha Palm Inn |

Expected: policy 3 added · schedule 3 new (SV 1821, GA 981, PK 760) · Nusuk 36 new · airline 36 rows, 0 new ·
Hajj Mission 36 new, 0 unmatched · **36 matched**. **Verify all 36 matched** gives 72 bags at Data Verified; the
airline documents file (72 lines) then tags all 72 (Tag Assigned): 8 bags per flight in each area, every flight
**Received**.

Nusuk IDs are `2200000001`–`2200000036` and passports `C1000001`–`C3000012`. Travelers 1–6 of each flight have
IDs `01`–`18`; the second-building travelers have `19`–`36`. Neither range overlaps the main set, but both sets
reuse names and buildings, so import one set per run (start from empty each time).

## Five airlines (`five-flights/`): 5 flights × 10 travelers

A clean set with one flight per airline and exactly 10 travelers on each, 50 in all. Every traveler is in all three
sources (Nusuk, airline, Hajj Mission) with the same name and passport, so all 50 match. Import the files in the
same order as above (policy, schedule, the three data files, verify, airline documents). `travelers.csv` lists the sign-in details (Nusuk ID + passport) and booking ref for each traveler.

| Flight | Airline (policy) | Mission group | Aziziyah (2 + 2) | Al-Awali (3) | Shisha (3) |
| --- | --- | --- | --- | --- | --- |
| SV 1821 | Saudia (2 + 2 bags, 23 kg, BTIC 065) | G-EG-31 | Burj Al Noor · Al Rawda Tower | Awali Pearl Residence | Shisha Garden Hotel |
| GA 981 | Garuda Indonesia (2 + 1, 20 kg, 126) | G-ID-32 | Dar Al Salam · Al Fajr Residence | Al Marwa Inn | Al Hidaya Residence |
| PK 760 | Pakistan International (2 + 1, 23 kg, 214) | G-PK-33 | Makkah Towers Residence · Zamzam Residency | Al Noor Suites | Shisha Plaza Hotel |
| MH 151 | Malaysia Airlines (2 + 0, 23 kg, 232) | G-MY-34 | Al Safa Tower · Al Kawthar Residence | Awali Gardens | Shisha Crescent Hotel |
| BG 3011 | Biman Bangladesh (2 + 1, 23 kg, 997) | G-BD-35 | Al Huda Residence · Al Iman Tower | Awali Heights | Shisha Palm Inn |

Each flight therefore has 4 truck stops: two buildings of 2 people in Aziziyah, one of 3 in Al-Awali, one of 3 in Shisha.

Expected (checked against the services on an empty store): policy **5 added** · schedule **5 new** (SV 1821, GA 981,
PK 760, MH 151, BG 3011) · Nusuk **50 rows, 50 new** · airline **50 rows, 0 new, 50 updated** ·
Hajj Mission **50 new, 0 unmatched** · **50 matched**. **Verify all 50 matched** gives 100 bags at Data Verified
(2 per traveler, every airline allows 2), 50 residences, none unmapped; the airline documents file (100 lines) tags
all **100 (Tag Assigned)**.

Nusuk IDs are `2300000001`–`2300000050` (10 per flight, in the order above), passports `E1000001`–`E1000010` (SV),
`F2…` (GA), `G3…` (PK), `H4…` (MH), `K5…` (BG), booking refs `SV5001`… and phones `+966500300001`…. None of them overlap
the other sets, but the buildings and flight codes are shared, so import one set per run (start from empty each time).

## Boarding pass and tag workflow (`airline-docs/`): 2 flights × 11 travelers

For testing the airline's pre-printed documents: the airline sends the boarding pass and tag numbers in its
**documents file**, Backend imports and checks it (**Tags & boarding pass → From the airline → Import airline documents
file**), Ops is told (Ops and Backend when something is still missing, and both are warned when nothing came 48 h before
the cut-off), and at the door the Check-in Staff scan the **Nusuk ID card** (or type its number with **Manual entry**),
**scan the boarding pass** and give it to the traveler, then **tag and weigh each bag**.
Every traveler is in all three sources and matches. `travelers.csv` lists each one's Nusuk ID, passport, boarding
pass and what they test.

| # | Traveler | Flight | Nusuk ID | Boarding pass | Tests |
| --- | --- | --- | --- | --- | --- |
| 1 | Layla Haddad | SV 1821 | `2400000001` | `BP1821601` | normal; type the Nusuk ID with **Manual entry** |
| 2 | Yusuf Karim | SV 1821 | `2400000002` | `BP1821602` | same building as Layla (Burj Al Noor): one stop, but his own ID and pass |
| 3 | Rania Fawzi | SV 1821 | `2400000003` | `BP1821603` | type Layla's ID `2400000001` → refused; then Layla's pass `BP1821601` → refused |
| 4 | Mona Saleh | SV 1821 | `2400000004` | `BP1821604` | her documents come in a second file (part 2): until then her bags wait at Data Verified. At the door type the pass as `BP 1821 604`: spaces are ignored |
| 5 | Tariq Aziz | SV 1821 | `2400000005` | *(none)* | the airline gave no boarding pass: the card says so and check-in is not held |
| 6 | Dewi Anggraini | GA 981 | `2400000006` | `BP0981606` | normal |
| 7 | Budi Hartono | GA 981 | `2400000007` | `BP0981607` | same building as Dewi (Dar Al Salam) |
| 8 | Siti Nurhaliza | GA 981 | `2400000008` | `BP0981608` | type `2400000099` three times → **High Data Mismatch**; then the right ID still works |
| 9 | Ahmad Fauzi | GA 981 | `2400000009` | `BP0981609` | normal |
| 10 | Nabil Qasim | SV 1821 | `2400000010` | `BP1821610` | count **1** bag: the second tag becomes **Unused**, is refused by the scanner, and is on Backend → Tags → **Unused tags to give back** |
| 11 | Huda Mansour | SV 1821 | `2400000011` | `BP1821611` | the airline sent a spare 3rd tag for her. Count **3** bags: Bag 3 waits until Backend → Tags → **Issue tag(s)**, which gives it that spare |

**The files.** `05-airline-documents-part1.csv` = everyone but Mona (21 lines: 2 tags each, Huda 3, and the
boarding pass on every line but Tariq's). `06-airline-documents-part2.csv` = Mona's 2 lines.
`07-airline-documents-refused.csv` = 11 lines, most of them wrong on purpose (below).

**Run it** (start from empty; run `generate.py` first if the schedule's date has passed):

1. Admin → Airlines → import `01-airline-policy.csv` → "2 added, 0 updated" (SV 2 + 2 bags, GA 2 + 1).
2. Ops → Flights → **Import flight schedule** → `01b-flight-schedule.csv` → "2 new" (SV 1821, GA 981, cut-off 12:00
   three days out).
3. Backend → Data collection → import `02-nusuk.csv` (11 rows, 11 new), `03-airline.csv` (11 rows, 0 new, 11 updated),
   `04-hajj-mission.csv` (11 new, 0 unmatched) → **11 matched**.
4. Ops → Flights → **Edit** the cut-offs: SV 1821 = **now + 60 h** (the documents are due in 12 h), GA 981 =
   **now + 30 h** (already past the 48 h mark).
5. Backend → **Verify all 11 matched** → 22 bags at **Data Verified** (2 each): no tag yet, Check In makes none.
6. Backend → Tags & boarding pass → **From the airline**:
   * GA 981 reads **Overdue** (4 boarding passes, 8 tags needed); within 15 s Ops and Backend get
     "No airline documents yet: GA 981 · …", once, and Ops "Call the airline: GA 981 · … documents 18 h overdue".
   * SV 1821 reads **Due in 12 h** (6 boarding passes: Tariq has none, 14 tags).
   * **Import airline documents file** → `05-airline-documents-part1.csv` → "21 tag(s) accepted. 20 bag(s) tagged."
     SV 1821 → **Some still missing** (5 of 6 boarding passes, 13 of 14 tags: Huda's spare counts, Mona's two do not),
     and Ops and Backend get "Airline documents short". GA 981 → **Printed pack overdue** (Ops' message says "after the 48 h deadline").
   * Import `06-airline-documents-part2.csv` → "2 tag(s) accepted. 2 bag(s) tagged." SV 1821 → **Printed pack to come**;
     all 22 bags at Tag Assigned. **Mark received** on both flights: GA 981 **Received late**, SV 1821 **Received on time**.
   * Import `07-airline-documents-refused.csv` → "3 tag(s) accepted, 1 already on file, 7 line(s) refused" and a
     box listing each refused line with why:

     | Line | Why |
     | --- | --- |
     | 3 | No traveler with booking ref SV6099 is on SV 1821 · … |
     | 4 | SV 1899 is not in the flight schedule. |
     | 5 | Boarding pass BP1821601 is not Yusuf Karim's (the airline file gave BP1821602). |
     | 6 | Tag 0654000102 is already on file for another bag. |
     | 7 | Issuer code 126 is not in SV's allowed list (065). |
     | 10 | Tariq Aziz may check in 4 bag(s) on SV (2 + 2 extra): this tag is one too many. |
     | 12 | Tag 0654001003 is on two lines of this file. |

     Line 2 (Layla's first tag again) counts as already on file; lines 8–9 (Tariq's 3rd and 4th tag) and 11
     (Nabil's 3rd) are accepted as spares.
7. Check-in Staff (`CHK-001`) → each traveler → **Start route** → **Arrived** → tick the photo box → Nusuk ID → scan
   the boarding pass → count 2 → for each bag scan the tag, type the weight, Enter → **Complete check-in**. Use the
   table above for the failure cases. The Bags card stays closed until the pass is given (except Tariq).

Expected: the results above were checked against the services on an empty store. Nusuk IDs
`2400000001`–`2400000011`, passports `L1000001`–`L1000005`, `L1000010`, `L1000011` (SV) and `M2000006`–`M2000009` (GA), booking refs `SV6001`…,
tags `0654000101`… (SV) and `1264000601`… (GA), phones `+966500400001`…. They do not overlap the other sets, but the
buildings and flight codes are shared, so import one set per run.

## Prohibited items at screening (`prohibited-items/`): 2 flights × 10 travelers

For testing **Warehouse → Screening → Problem found / Record prohibited item**, the item page (`#/screening/:id`),
**Refuse bag**, and the records on Warehouse → Prohibited items and Ops → Prohibited items. Every traveler matches in all
three sources and has 2 bags (SV allows 2 + 2, PK 2 + 1). `travelers.csv` lists who is who; **`cases.csv` is the script**:
one line per item, with the bag (1 or 2, in the order of the bags on the screen), what to record, where it goes, the
proof that place asks for, the witness, and how the bag ends. Signed in as `WM-001` (Faisal); the witness is
**Omar Saleh**, another member of staff.

| # | Traveler | Flight | Bag | Item | Where it goes | Tests |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Karim Nasser | SV 1821 | 1 | *(none)* | — | **Nothing found**: refused without a note; with one the bag is Screened |
| 2 | Salma Idris | SV 1821 | 1 | Power bank × 2 | Kept in store, shelf B-3 | Clear, then Prohibited items → **Give back** to Salma (ID checked) |
| 3 | Hamza Rauf | SV 1821 | 1 | Lighter × 1 | Destroyed | witness `Faisal` → refused ("someone else, not you"), then Omar Saleh |
| 4 | Amina Yusuf | SV 1821 | **2** | Zamzam water × 1 | Given to the traveler: Bilal Yusuf (son), ID checked | only bag 2 is set aside; bag 1 goes on |
| 5 | Farid Haddad | SV 1821 | 1 | Aerosol × 3 **and** Sharp object × 1 | store B-4 / Destroyed | Clear refused while the knife is still Found; 3 photos, a 4th refused |
| 6 | Imran Qureshi | PK 760 | 1 | Fuel × 1 (**dangerous**) | Handed to the authorities: Lt. Saad Harbi, MKK-2027-0415 | "Destroyed" refused; Ops gets a warning; the traveler is never told |
| 7 | Tahir Mahmood | PK 760 | 1 | Weapon × 1 (**dangerous**) | stays in the bag | **Refuse bag** (Weapon found, Cage 1); Return to traveler refused; **Hand to authorities** (MKK-2027-0416). Bag 2 flies |
| 8 | Nadia Aslam | PK 760 | 1 | Other × 1 | stays in the bag | "Other" with no description refused; **Refuse bag** (Cage 2), then **Return to traveler** (ID, signature) |
| 9 | Zubair Khan | PK 760 | **2** | Sharp object × 1 | — | **Mark as a mistake** ("It was a plastic comb"): the record stays; Nothing found + note |
| 10 | Saima Riaz | PK 760 | 1 | Power bank × 1 | Kept in store, shelf C-1 | in the scan dialog open **The tag cannot be scanned**, type `Saima`, **Use this bag** (logged MANUAL) |

**Run it** (start from empty):

1. Admin → Airlines → import `01-airline-policy.csv` → "2 added" (SV, PK).
2. Ops → Flights → **Import flight schedule** → `01b-flight-schedule.csv` → "2 new" (SV 1821, PK 760).
3. Backend → Data collection → import `02-nusuk.csv` (10 new), `03-airline.csv` (10 updated),
   `04-hajj-mission.csv` (10 new, 0 unmatched) → **Verify all 10 matched** → 20 bags at Data Verified; then
   **From the airline** → **Import airline documents file** → `05-airline-documents.csv` → "20 tag(s) accepted. 20 bag(s)
   tagged." → 20 bags at Tag Assigned.
4. Bring the bags to the warehouse the normal way: Check-in Staff check in all ten (2 bags each, any weight under 23 kg),
   Transport sends a truck to each building and runs it to the warehouse, Warehouse → **Receiving** scans the truck QR and
   receives the load → 20 bags Received at Warehouse.
5. Warehouse → **Screening**: work through `cases.csv` from top to bottom. The bags not named there are screened as
   usual (select them, **Screen**).

Expected (checked against the services on an empty store): 10 item records (`PRH-000001`…), 2 still in the store (Farid's
aerosol, Saima's power bank; Salma's was given back), 18 bags Screened, Tahir's bag 1 **Refused at Screening** (handed to the
authorities), Nadia's bag 1 **Returned to Traveler**. Ops gets a message per item and **no exception** is opened. Both
flights can still close. Nusuk IDs `2500000001`–`2500000010`, passports `R1000001`… (SV) and `Q2000006`… (PK), booking refs
`SV7001`…, phones `+966500500001`…. They do not overlap the other sets, but the buildings and flight codes are shared,
so import one set per run.

## Transport voucher for the airport truck (`transport-voucher/`): 2 flights × 10 travelers

For testing **Warehouse → Loading → Issue transport voucher**, cancelling and re-issuing it, a reroute before and after
the truck leaves, the Airport Coordinator's seal check, and the voucher records. Every traveler matches in all three
sources and has 2 bags: 12 on SV 1821, 8 on GA 981. The fleet is the one every empty start has (TRK-001…003,
DRV-001…003). `travelers.csv` says which airport run takes each traveler's bags; **`cases.csv` is the script**: 37 steps
in order, each with who does it, what to type and what they should see. Voucher numbers are `TRV-` + the trip's
number (it depends on how many collection trips ran before), `-2` for the second one on the same run.

| Run | Truck · driver | Bags | Tests |
| --- | --- | --- | --- |
| 1 | TRK-002 · Idris Mwangi | 8 → 7 (SV) | seal empty / ID not ticked refused; **Cancel voucher** (reason required); **Take off the truck** (Lina's bag 2); the old seal `SEAL-1001` refused, `SEAL-1002` works; the Coordinator sees no seal before the seal check |
| 2 | TRK-003 · Tariq Siddiqui → Hamza Qureshi, then TRK-001 | 5 (SV, with Lina's bag 2) | a **driver** changed before leaving cancels the voucher, Depart is refused, the **same** seal is accepted again; a **truck** changed on the road keeps the voucher, adds "Changed on the road…", and the new seal `SEAL-2002` matches at the airport |
| 3 | TRK-002 → TRK-003 · Idris Mwangi | 8 (GA) | a **truck** changed before leaving: scan the new truck first, count every bag again (7 → Medium Count Mismatch, 8 works), the old seal refused; a wrong seal at the airport (`SEAL-3009`) → High **Seal Broken**, the offload still works, the flight cannot close until Ops resolves it |

**Run it** (start from empty):

1. Admin → Airlines → import `01-airline-policy.csv` → "2 added" (SV, GA).
2. Ops → Flights → **Import flight schedule** → `01b-flight-schedule.csv` → "2 new" (SV 1821, GA 981).
3. Backend → Data collection → import `02-nusuk.csv` (10 new), `03-airline.csv` (10 updated),
   `04-hajj-mission.csv` (10 new, 0 unmatched) → **Verify all 10 matched** → 20 bags at Data Verified; then
   **From the airline** → **Import airline documents file** → `05-airline-documents.csv` → "20 tag(s) accepted. 20 bag(s)
   tagged." → 20 bags at Tag Assigned.
4. Bring the bags to the warehouse and screen them the normal way: Check-in checks in all ten, Transport runs the
   collection trucks, Warehouse → **Receiving**, then **Screening** → **Mark screened** → 20 bags Screened.
5. Work through `cases.csv` from step 1 to 37.

Expected (checked against the services on an empty store): 6 vouchers, 3 Cancelled and 3 Received (7 of 7, 5 of 5,
8 of 8); a search for Lina Barakat's bag 2 finds 3 of them; one Medium Count Mismatch and one High Seal Broken are open.
Nusuk IDs `2600000001`–`2600000010`, passports `T1000001`… (SV) and `U2000007`… (GA), booking refs `SV8001`…, phones
`+966500600001`…. They do not overlap the other sets, but the buildings and flight codes are shared, so import one set
per run.

## The airline's flight schedule (`flight-schedule/`): 5 departures × 11 travelers

For testing **Ops → Flights → Import flight schedule**: Ops takes the schedule from the airline and uploads it, and
only the schedule makes a flight. Dates A and B are 3 and 10 days from the day `generate.py` ran (run it on the day you
test); PK 760 is on A + 1 and MH 151 on A + 2. Every traveler matches in all three sources; the Nusuk and airline files
carry a `flight_date`, because SV 1821 flies on two dates. `travelers.csv` lists who is who; **`cases.csv` is the
script**: 19 steps in order, each with who does it, the file or what to type, and what they should see.

| # | Traveler | Flight | Tests |
| --- | --- | --- | --- |
| 1 | Khalid Al-Harbi | SV 1821 · date A | imported before the schedule: waits as **Flight not in the schedule**, then is linked |
| 2 | Noura Al-Qahtani | SV 1821 · date A | same building as Khalid |
| 3 | Faisal Al-Otaibi | SV 1821 · date A | — |
| 4 | Reem Al-Dosari | SV 1821 · date B | the same flight one week later: its own flight card |
| 5 | Majed Al-Shehri | SV 1821 · date B | Ops cancels date B; the second schedule leaves it cancelled; the airline's tags for it are refused |
| 6 | Wahyu Setiawan | GA 981 | the second schedule moves its cut-off from 12:00 to 10:00 |
| 7 | Indah Permatasari | GA 981 | same building as Wahyu |
| 8 | Bilal Chaudhry | PK 760 | night flight 01:30: the cut-off 20:00 is **the evening before** its date |
| 9 | Ayesha Siddiqa | PK 760 | night flight |
| 10 | Hafizah Rahman | MH 151 | not in the first schedule: Match & verify refused |
| 11 | Amirul Hakim | MH 151 | linked when the second schedule adds MH 151 |

| File | What it is |
| --- | --- |
| `02-flight-schedule.csv` | the first schedule: SV 1821 on A and B, GA 981, PK 760 (no MH 151) |
| `06-flight-schedule-update.csv` | the airline's revised schedule: GA 981 cut-off 10:00, MH 151 added, the cancelled SV 1821 date listed with new times |
| `07-schedule-refused-unknown-airline.csv` | a good line, then EK 2 (no policy): the whole file is refused |
| `08-schedule-refused-cutoff-passed.csv` | a new flight today with its cut-off at 00:01: refused |
| `09-schedule-refused-bad-date.csv` | `31/12/2027`: refused, a date is YYYY-MM-DD |
| `10-airline-documents.csv` | 2 tags per traveler (22 lines); the 4 for date B are refused once it is cancelled |

**Run it** (start from empty): follow `cases.csv` from step 1 to 19. The order matters: Backend imports the Nusuk
file **before** Ops' schedule (step 5) so the pilgrims are seen waiting.

Expected (checked against the services on an empty store):

| Step | Result |
| --- | --- |
| 2–4 | each refused, nothing saved: no flight exists afterwards |
| 5 | Nusuk: 11 rows, 11 new; "Not in the flight schedule yet:" names all 5 departures; every row **Flight not in the schedule**; Ops gets 5 "Flight not in the schedule" messages |
| 7 | "Flight schedule: 4 new, 0 updated. 9 waiting pilgrim(s) linked to their flight." PK 760's cut-off is 20:00 on A (the evening before its date) |
| 9–11 | 9 **To verify**, 2 still **Flight not in the schedule** (MH 151); Hafizah's Match & verify refused; Verify all → 9 verified, 18 bags at Data Verified |
| 12 | SV 1821 · B Cancelled, its 2 collections cancelled |
| 13 | "Flight schedule: 1 new, 1 updated, 2 unchanged, 1 closed or cancelled left alone. 2 waiting pilgrim(s) linked to their flight." |
| 16–17 | 2 more verified (22 bags); airline documents: 18 accepted, lines 8–11 refused ("SV 1821 · … is cancelled."), 18 bags at Tag Assigned |
| 18 | Check-in's flight cards: GA 981, SV 1821 · A, PK 760, MH 151 — never the cancelled date |
| 19 | the first file again: "0 new, 1 updated, 2 unchanged, 1 closed or cancelled left alone." GA 981 back to 12:00 |

Nusuk IDs `2700000001`–`2700000011`, passports `V1…` (SV), `W2…` (GA), `X3…` (PK), `Y4…` (MH), booking refs `SV9001`…,
tags `0657…`, phones `+966500700001`…. They do not overlap the other sets, but the buildings and flight codes are shared,
so import one set per run.

## The airline portal (`airline-portal/`): 2 airlines × 3 travelers

For testing the **airline portal** (`/airline-portal/`, `docs/airline-portal-plan.md` Phase 1): System Admin makes one
login per airline on **Airlines** (`AIR-SV` Saudia, `AIR-GA` Garuda; the first password is shown once, and the airline
chooses its own at its first sign-in); each airline sends its own flight schedule (it waits for Ops),
passenger list and documents file (both checked by Backend's own rules and imported at once). A line naming another
airline's flight is refused. The dates are 3 days from the day `generate.py` ran. **`cases.csv` is the script**: 40 steps
(1–7 are the logins, 38–40 changing, resetting and disabling them),
with the follow-up messages (Phase 2): the schedule notice, the 72 h reminder, and — after Ops moves SV 1821's cut-off
to 20 h from now — "Call the airline" and **At risk** on the Forecast.

**The quickest try: `airline-portal/three-files/`**, one file per upload card, every line good (Saudia, SV 1821, 3 passengers,
6 tags). First, System Admin imports `01-airline-policy.csv` and makes the SV login. Then, in this order:

| File | Airline → Uploads | Expect |
| --- | --- | --- |
| `1-flight-schedule.csv` | **Upload flight schedule** | **Waiting for Check In**. Ops → Flights → **Review** → **Accept and import**: SV 1821 appears. Do this before the next two |
| `2-passenger-list.csv` | **Upload passenger list** | "Passenger list imported: 3 new, 0 updated." Backend's bell, and 3 rows in Data collection |
| `3-boarding-passes-and-tags.csv` | **Upload boarding passes + tags** | "Documents: 6 tag(s) accepted." My flights: 3 of 3 boarding passes, 6 of 6 bag tags. The tags go on the bags when Backend has verified the travelers (`06-nusuk.csv`, `09-hajj-mission.csv`) |

| # | Traveler | Flight | Tests |
| --- | --- | --- | --- |
| 1 | Omar Al-Zahrani | SV 1821 | SV's documents come in two parts |
| 2 | Huda Mansour | SV 1821 | missing from the first documents file: **Some still missing**, listed by name |
| 3 | Saad Al-Ghamdi | SV 1821 | — |
| 4 | Dewi Lestari | GA 981 | — |
| 5 | Rizky Pratama | GA 981 | his line in SV's passenger list (and SV's documents) is refused: another airline |
| 6 | Putri Ayu | GA 981 | — |

| File | Sent by | What it is |
| --- | --- | --- |
| `02-sv-schedule.csv` | SV | SV 1821, 18:00 / cut-off 12:00: waits for Ops, then accepted |
| `03-sv-schedule-refused-other-airline.csv` | SV | a good line + a GA line: refused whole |
| `04-ga-schedule.csv` | GA | cut-off 15:00: Ops refuses it with a reason |
| `05-ga-schedule-fixed.csv` | GA | cut-off 10:00: accepted |
| `06-nusuk.csv`, `09-hajj-mission.csv` | Backend | all 6 travelers |
| `07-sv-passengers.csv` | SV | SV's 3 + Rizky's GA line (refused) |
| `08-ga-passengers.csv` | GA | GA's 3 |
| `10-sv-documents-part1.csv` | SV | Omar's and Saad's 4 tags + a GA line + an 8-digit tag: 4 accepted, 2 refused |
| `11-sv-documents-part2.csv` | SV | Huda's 2 tags: every number for SV 1821 is in (the printed pack is still to come) |
| `12-ga-documents.csv` | GA | GA's 6 tags |

Expected (checked against the services on an empty store): `AIR-SV` / `AIR-GA`, no second SV login; the SV
schedule Pending then "1 new"; GA's refused, then GA 981 at 10:00; passenger lists "0 new, 3 updated" (SV: line 5
refused); 6 verified, 12 bags at Data Verified; SV part 1: 4 accepted, lines 6 and 7 refused, Huda "0 of 2 tag(s); no
boarding pass", Backend's board "2 of 3 boarding passes, 4 of 6 tags, Some still missing"; part 2 → **Printed pack to come**,
and **Received on time** once Backend presses **Mark received**;
part 1 again: 0 accepted, 4 already; GA: 6 accepted. With SV's cut-off moved to now + 20 h after part 1: Ops and
SV get "Call the airline: SV 1821 · … documents 28 h overdue", the Forecast reads At risk "airline documents missing: 1
boarding pass(es), 2 tag(s), the printed pack", and after part 2 and the pack it is no longer At risk for the documents. All 12 bags at Tag Assigned with `0658…` (SV) or `1268…` (GA) tags.

**Logins from before this change** (`AIR-001`, `AIR-002`, PIN `1234`) keep working. To follow `cases.csv` from step 1, start with
**Reset demo data** (it empties the data for everyone on the shared database).

Nusuk IDs `2800000001`–`2800000006`, passports `S1…` (SV), `G2…` (GA), booking refs `SV8001`…, tags `0658…` / `1268…`.
