# Test data: airline policy, Nusuk, airline and Hajj Mission files

A bigger data set than the two-traveler files in [`testing-guide.md`](../testing-guide.md) A5. It has 8 airlines,
9 flights and 43 travelers across all three collection areas. Each traveler is there to test one thing.
The names, passports, Nusuk IDs, phone numbers and booking refs are all made up.

The files are built by [`generate.py`](generate.py). To add or change travelers, edit its `TRAVELERS` list and
run `python3 docs/test-data/generate.py`. Nusuk IDs start at `2100000001`, so they never collide with the
seeded demo (`20000000xx`).

## Run order (start from empty: `/system-admin/index.html?seed=departure`)

| # | Who | Screen | File |
| --- | --- | --- | --- |
| 1 | Admin | Airline policy → **Import policy file** | `main/01-airline-policy.csv` |
| 2 | Backend | Data collection → **Import Nusuk file** | `main/02-nusuk.csv` |
| 3 | Backend | **Import airline file** | `main/03-airline.csv` |
| 4 | Backend | **Import Hajj Mission file** | `main/04-hajj-mission.csv` |

`main/travelers-expected.csv` lists every traveler and what the run should show for them.

### What each import returns (checked against the services on an empty store)

| File | Result |
| --- | --- |
| Policy | 8 added, 0 updated |
| Nusuk | 42 rows, 42 new. Creates 9 flights: SV 1821, SV 1944, GA 981, PK 760, MH 151, BG 3011, 6E 61, XY 401, TK 95. No unknown airline |
| Airline | 42 rows, 1 new (Zainab, airline only), 41 updated |
| Hajj Mission | 43 rows, 42 new, **1 unmatched** (Hamid Ansari names nobody) |

After all four: **37 matched**, 3 mismatch, 3 missing.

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

The policy files are all-or-nothing: a bad line saves nothing. The Nusuk, airline and mission files are meant
for a store that already has the main policy.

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
| `nusuk-unknown-airline.csv` | 2 rows, 2 new; SV 1821 is created, EK is named as the airline skipped; `no_flight: 1` |
| `airline-missing-column.csv` | must have the columns: … (missing flight) |
| `mission-header-only.csv` | header line but no rows |
| `mission-blank-name.csv` | line 2: "name" is empty. |

## Small clean set (`three-flights/`): 3 flights × 12 travelers

For a quick full run with no data problems. Each flight has 4 travelers in each area (Aziziyah, Al-Awali,
Shisha): 2 in each of two buildings, so every area has two stops per flight. Import the four files in the same
order as above. `travelers.csv` lists the sign-in details (Nusuk ID + passport) for each traveler.

| Flight | Airline | Aziziyah | Al-Awali | Shisha |
| --- | --- | --- | --- | --- |
| SV 1821 | Saudia (2 bags, 23 kg) | Burj Al Noor · Al Rawda Tower | Awali Pearl Residence · Awali Gardens | Shisha Garden Hotel · Shisha Crescent Hotel |
| GA 981 | Garuda (2 bags, 20 kg) | Dar Al Salam · Al Fajr Residence | Al Marwa Inn · Al Marwa Tower | Al Hidaya Residence · Al Hidaya Annex |
| PK 760 | PIA (2 bags, 23 kg) | Makkah Towers Residence · Zamzam Residency | Al Noor Suites · Awali Heights | Shisha Plaza Hotel · Shisha Palm Inn |

Expected: policy 3 added · Nusuk 36 new, flights SV 1821, GA 981, PK 760 created · airline 36 rows, 0 new ·
Hajj Mission 36 new, 0 unmatched · **36 matched**. **Verify all 36 matched** gives 72 bags at Tag Assigned:
8 bags per flight in each area.

Nusuk IDs are `2200000001`–`2200000036` and passports `C1000001`–`C3000012`. Travelers 1–6 of each flight have
IDs `01`–`18`; the second-building travelers have `19`–`36`. Neither range overlaps the main set, but both sets
reuse names and buildings, so import one set per run (start from empty each time).

## Five airlines (`five-flights/`): 5 flights × 10 travelers

A clean set with one flight per airline and exactly 10 travelers on each, 50 in all. Every traveler is in all three
sources (Nusuk, airline, Hajj Mission) with the same name and passport, so all 50 match. Import the four files in the
same order as above. `travelers.csv` lists the sign-in details (Nusuk ID + passport) and booking ref for each traveler.

| Flight | Airline (policy) | Mission group | Aziziyah (2 + 2) | Al-Awali (3) | Shisha (3) |
| --- | --- | --- | --- | --- | --- |
| SV 1821 | Saudia (2 + 2 bags, 23 kg, BTIC 065) | G-EG-31 | Burj Al Noor · Al Rawda Tower | Awali Pearl Residence | Shisha Garden Hotel |
| GA 981 | Garuda Indonesia (2 + 1, 20 kg, 126) | G-ID-32 | Dar Al Salam · Al Fajr Residence | Al Marwa Inn | Al Hidaya Residence |
| PK 760 | Pakistan International (2 + 1, 23 kg, 214) | G-PK-33 | Makkah Towers Residence · Zamzam Residency | Al Noor Suites | Shisha Plaza Hotel |
| MH 151 | Malaysia Airlines (2 + 0, 23 kg, 232) | G-MY-34 | Al Safa Tower · Al Kawthar Residence | Awali Gardens | Shisha Crescent Hotel |
| BG 3011 | Biman Bangladesh (2 + 1, 23 kg, 997) | G-BD-35 | Al Huda Residence · Al Iman Tower | Awali Heights | Shisha Palm Inn |

Each flight therefore has 4 truck stops: two buildings of 2 people in Aziziyah, one of 3 in Al-Awali, one of 3 in Shisha.

Expected (checked against the services on an empty store): policy **5 added** · Nusuk **50 rows, 50 new**, flights
SV 1821, GA 981, PK 760, MH 151, BG 3011 created (cut-off provisional, 48 h ahead) · airline **50 rows, 0 new, 50 updated** ·
Hajj Mission **50 new, 0 unmatched** · **50 matched**. **Verify all 50 matched** gives **100 bags at Tag Assigned**
(2 per traveler, every airline allows 2), 50 residences, none unmapped.

Nusuk IDs are `2300000001`–`2300000050` (10 per flight, in the order above), passports `E1000001`–`E1000010` (SV),
`F2…` (GA), `G3…` (PK), `H4…` (MH), `K5…` (BG), booking refs `SV5001`… and phones `+966500300001`…. None of them overlap
the other sets, but the buildings and flight codes are shared, so import one set per run (start from empty each time).

## Boarding pass and tag workflow (`airline-docs/`): 2 flights × 11 travelers

For testing the airline's pre-printed documents: Backend records the boarding passes and tags the airline hands over
(**Tags & boarding pass → From the airline**), Ops and System Admin are told, and at the door the Check-in Staff scan
the **Nusuk ID card** (or type its number with **Manual entry**), **scan the boarding pass** and give it to the traveler, then
**tag and weigh each bag**.
Every traveler is in all three sources and matches. `travelers.csv` lists each one's Nusuk ID, passport, boarding
pass and what they test.

| # | Traveler | Flight | Nusuk ID | Boarding pass | Tests |
| --- | --- | --- | --- | --- | --- |
| 1 | Layla Haddad | SV 1821 | `2400000001` | `BP1821601` | normal; type the Nusuk ID with **Manual entry** |
| 2 | Yusuf Karim | SV 1821 | `2400000002` | `BP1821602` | same building as Layla (Burj Al Noor): one stop, but his own ID and pass |
| 3 | Rania Fawzi | SV 1821 | `2400000003` | `BP1821603` | type Layla's ID `2400000001` → refused; then Layla's pass `BP1821601` → refused |
| 4 | Mona Saleh | SV 1821 | `2400000004` | `BP1821604` | type the pass as `BP 1821 604`: spaces are ignored |
| 5 | Tariq Aziz | SV 1821 | `2400000005` | *(none)* | the airline gave no boarding pass: the card says so and check-in is not held |
| 6 | Dewi Anggraini | GA 981 | `2400000006` | `BP0981606` | normal |
| 7 | Budi Hartono | GA 981 | `2400000007` | `BP0981607` | same building as Dewi (Dar Al Salam) |
| 8 | Siti Nurhaliza | GA 981 | `2400000008` | `BP0981608` | type `2400000099` three times → **High Data Mismatch**; then the right ID still works |
| 9 | Ahmad Fauzi | GA 981 | `2400000009` | `BP0981609` | normal |
| 10 | Nabil Qasim | SV 1821 | `2400000010` | `BP1821610` | count **1** bag: the second tag becomes **Unused**, is refused by the scanner, and is on Backend → Tags → **Unused tags to give back** |
| 11 | Huda Mansour | SV 1821 | `2400000011` | `BP1821611` | count **3** bags: Bag 3 waits until Backend → Tags → **Issue tag(s)** |

**Run it** (start from empty):

1. Admin → Airline policy → import `01-airline-policy.csv` → "2 added, 0 updated" (SV 2 + 2 bags, GA 2 + 1).
2. Backend → Data collection → import `02-nusuk.csv` (11 rows, 11 new; SV 1821 and GA 981 created), `03-airline.csv`
   (11 rows, 0 new, 11 updated), `04-hajj-mission.csv` (11 new, 0 unmatched) → **11 matched**.
3. Ops → Flights → **Edit** the cut-offs: SV 1821 = **now + 60 h** (the documents are due in 12 h), GA 981 =
   **now + 30 h** (already past the 48 h mark).
4. Backend → **Verify all 11 matched** → 22 bags at Tag Assigned (2 each).
5. Backend → Tags & boarding pass → **From the airline**:
   * GA 981 reads **Overdue** (4 boarding passes, 8 tags needed); within 15 s Ops and System Admin get
     "No airline documents yet: GA 981 · …", once.
   * SV 1821 reads **Due in 12 h** (6 boarding passes: Tariq has none, 14 tags). **Record received** → `5` boarding passes and `14` tags
     → **Some still missing**, and Ops gets "Airline documents short". **Update counts** → `6` and `14` →
     **Received on time**.
   * GA 981 → `4` and `8` → **Received late** (the message says "after the 48 h deadline").
6. Check-in Staff (`CHK-001`) → each traveler → **Start route** → **Arrived** → tick the photo box → Nusuk ID → scan
   the boarding pass → count 2 → for each bag scan the tag, type the weight, Enter → **Complete check-in**. Use the
   table above for the failure cases. The Bags card stays closed until the pass is given (except Tariq).

Expected: the results above were checked against the services on an empty store. Nusuk IDs
`2400000001`–`2400000011`, passports `L1000001`–`L1000005`, `L1000010`, `L1000011` (SV) and `M2000006`–`M2000009` (GA), booking refs `SV6001`…,
phones `+966500400001`…. They do not overlap the other sets, but the buildings and flight codes are shared, so import
one set per run.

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

1. Admin → Airline policy → import `01-airline-policy.csv` → "2 added" (SV, PK).
2. Backend → Data collection → import `02-nusuk.csv` (10 new; SV 1821 and PK 760 created), `03-airline.csv` (10 updated),
   `04-hajj-mission.csv` (10 new, 0 unmatched) → **Verify all 10 matched** → 20 bags at Tag Assigned.
3. Bring the bags to the warehouse the normal way: Check-in Staff check in all ten (2 bags each, any weight under 23 kg),
   Transport sends a truck to each building and runs it to the warehouse, Warehouse → **Receiving** scans the truck QR and
   receives the load → 20 bags Received at Warehouse.
4. Warehouse → **Screening**: work through `cases.csv` from top to bottom. The bags not named there are screened as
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

1. Admin → Airline policy → import `01-airline-policy.csv` → "2 added" (SV, GA).
2. Backend → Data collection → import `02-nusuk.csv` (10 new; SV 1821 and GA 981 created), `03-airline.csv` (10 updated),
   `04-hajj-mission.csv` (10 new, 0 unmatched) → **Verify all 10 matched** → 20 bags at Tag Assigned.
3. Bring the bags to the warehouse and screen them the normal way: Check-in checks in all ten, Transport runs the
   collection trucks, Warehouse → **Receiving**, then **Screening** → **Mark screened** → 20 bags Screened.
4. Work through `cases.csv` from step 1 to 37.

Expected (checked against the services on an empty store): 6 vouchers, 3 Cancelled and 3 Received (7 of 7, 5 of 5,
8 of 8); a search for Lina Barakat's bag 2 finds 3 of them; one Medium Count Mismatch and one High Seal Broken are open.
Nusuk IDs `2600000001`–`2600000010`, passports `T1000001`… (SV) and `U2000007`… (GA), booking refs `SV8001`…, phones
`+966500600001`…. They do not overlap the other sets, but the buildings and flight codes are shared, so import one set
per run.
