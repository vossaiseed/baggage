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
