# Seeded travelers — Departure v7 demo data

> This is the **sample data**, and it is **off by default**: the apps start with no travelers. To see these rows, follow
> [demo-testing-guide.md, A2](demo-testing-guide.md#a2--switch-on-and-load-the-sample-data). It switches the sample data on
> and data sharing off, for yourself only. Do not open `?seed=departure` without that: it empties the shared data for everyone.

Every row below is built by `shared/seed/departure.js` from the simulated external feeds in
`shared/integrations/simulatedData.js` (`NUSUK_RECORDS`, `AIRLINE_RECORDS`, `HAJJ_MISSION_RECORDS`, `BOARDING_PASS_OVERRIDES`)
plus the areas/staff in `shared/seed/baseAccounts.js`.

Regenerate and verify the same state in Node:

```bash
npm run seed:departure                                  # build + check every invariant
node scripts/seed-departure.mjs --now=<iso> --json=out.json   # dump it for inspection
```

The tables were checked against a build at **`now = 2026-11-28 06:00 UTC`** (seed version 7). Only the flight
cut-offs and flight dates move with `now` — ids, names, passports, addresses and statuses are fixed.

---

## 1 · Travelers — identity & verification

14 travelers, ids `TRV-<nusuk_id>`, all `source: 'Nusuk'`. `Group` is the Hajj Mission group number.

| Traveler ID | Nusuk ID | Name | Passport | Flight | Airline | Booking ref | Group | Match | Data verified | Boarding pass | BP verified |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TRV-2000000001 | 2000000001 | Siti Rahmah | C1234567 | SV 1821 | SV | SVK7Q1 | HM-101 | matched | no | BP-SV1821-001 | yes |
| TRV-2000000002 | 2000000002 | Asif Karim | AB7654321 | SV 1821 | SV | SVK7Q2 | HM-101 | matched | no | BP-SV1821-002 | yes |
| TRV-2000000003 | 2000000003 | Fatima Noor | A09876543 | SV 1821 | SV | SVK7Q3 | HM-102 | matched | no | BP-SV1821-003 | yes |
| TRV-2000000004 | 2000000004 | Ahmad Yusuf | BX0987654 | GA 981 | GA | GAM4R1 | HM-201 | matched | no | BP-GA981-0**O**1 | **flagged** (airline has BP-GA981-001) |
| TRV-2000000005 | 2000000005 | Dewi Lestari | C7654321 | GA 981 | GA | GAM4R2 | HM-201 | **mismatch (name)** — airline says "Dewi Lestari Putri" | no | BP-GA981-002 | yes |
| TRV-2000000006 | 2000000006 | Hassan Ali | AB1234567 | GA 981 | GA | GAM4R3 | HM-202 | **mismatch (passport)** — airline says AB1234576 | no | BP-GA981-003 | yes |
| TRV-2000000007 | 2000000007 | Rizwan Ahmed | A01234567 | PK 760 | PK | PKT9S1 | HM-301 | matched | no | BP-PK760-001 | yes |
| TRV-2000000008 | 2000000008 | Mariam Khan | PK4455667 | PK 760 | PK | PKT9S2 | — | **missing** (not on the Hajj Mission list) | no | BP-PK760-0**20** | **flagged** (airline has BP-PK760-002) |
| TRV-2000000009 | 2000000009 | Usman Tariq | PK8899001 | SV 1944 | SV | SVL2U1 | HM-401 | matched | **yes** | BP-SV1944-001 | yes |
| TRV-2000000010 | 2000000010 | Aisha Bibi | PK1122334 | SV 1944 | SV | SVL2U2 | HM-401 | matched | **yes** | BP-SV1944-002 | yes |
| TRV-2000000011 | 2000000011 | Ibrahim Malik | PK5566778 | SV 1944 | SV | SVL2U3 | HM-402 | matched | **yes** | BP-SV1944-003 | yes |
| TRV-2000000012 | 2000000012 | Zainab Hussain | PK3344556 | SV 1944 | SV | SVL2U4 | HM-402 | matched | **yes** | BP-SV1944-004 | yes |
| TRV-2000000013 | 2000000013 | Khalid Rahman | BD2233445 | GA 7005 | GA | — | HM-501 | **missing** (no airline record) | no | — | no |
| TRV-2000000014 | 2000000014 | Noor Fatima | BD5566778 | GA 7005 | GA | GAN6V2 | HM-501 | matched | no | BP-GA7005-002 | yes |

`Match` is `backendService.matchStatus()` — what the Backend **Data collection** queue shows. A traveler is matched only
when Nusuk, the airline and the Hajj Mission all hold a record and agree. The four SV 1944 travelers arrive already
`data_verified` because their bags are seeded mid-line.

## 2 · Residences / pickup addresses

One residence per traveler, ids `RES-000nn`, `source: 'Nusuk'`.

| Traveler | Residence ID | Building | Flat | Street | District | Collection area | Lat, Lng | Phone | Landmark |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Siti Rahmah | RES-00001 | Al-Safwa Hotel | 412 | Ibrahim Al-Khalil St | Aziziyah | Aziziyah | 21.4231, 39.8742 | +966500000001 | Next to the green mosque |
| Asif Karim | RES-00002 | Dar Al-Eiman Building 3 | 21 | Al-Awali Main Rd | Al-Awali | Al-Awali | 21.3862, 39.8411 | +966500000002 | Opposite the pharmacy |
| Fatima Noor | RES-00003 | Shisha Residence B | 7 | Shisha Rd | Shisha | Shisha | 21.4008, 39.8893 | +966500000003 | Blue gate |
| Ahmad Yusuf | RES-00004 | Aziziyah Towers | 1105 | Al-Aziziyah St | Aziziyah | Aziziyah | 21.4219, 39.8761 | +966500000004 | Tower B lobby |
| Dewi Lestari | RES-00005 | Al-Awali Pilgrim House | 3 | Al-Awali Side Rd | Al-Awali | Al-Awali | 21.3849, 39.8398 | +966500000005 | Yellow building |
| Hassan Ali | RES-00006 | Shisha Hotel | 215 | Shisha Rd | Shisha | Shisha | 21.3996, 39.8905 | +966500000006 | Behind the bakery |
| Rizwan Ahmed | RES-00007 | Aziziyah Plaza | 808 | Al-Aziziyah St | Aziziyah | Aziziyah | 21.4242, 39.8735 | +966500000007 | Plaza entrance |
| Mariam Khan | RES-00008 | Awali Residence | 12 | Al-Awali Main Rd | Al-Awali | Al-Awali | 21.3871, 39.8422 | +966500000008 | Near the bus stop |
| Usman Tariq | RES-00009 | Aziziyah Heights | 502 | Al-Aziziyah St | Aziziyah | Aziziyah | 21.4228, 39.8755 | +966500000009 | Side entrance |
| Aisha Bibi | RES-00010 | Awali Garden | 34 | Al-Awali Side Rd | Al-Awali | Al-Awali | 21.3858, 39.8405 | +966500000010 | Garden gate |
| Ibrahim Malik | RES-00011 | Shisha Court | 9 | Shisha Rd | Shisha | Shisha | 21.4003, 39.8899 | +966500000011 | Red door |
| Zainab Hussain | RES-00012 | Aziziyah Palace | 61 | Al-Aziziyah St | Aziziyah | Aziziyah | 21.4236, 39.8748 | +966500000012 | Palace hotel lobby |
| Khalid Rahman | RES-00013 | Awali Suites | 18 | Al-Awali Main Rd | Al-Awali | Al-Awali | 21.3867, 39.8417 | +966500000013 | Suites reception |
| Noor Fatima | RES-00014 | Kudai Apartments | 44 | Kudai Rd | Kudai | **unmapped** | 21.3601, 39.8102 | +966500000014 | Behind the fuel station |

Only `flat_no`, `landmark` and `contact_phone` are traveler-editable (logged in `change_log`).
Kudai has no collection area, so Noor Fatima is the **Unmapped address** case in Backend. Noor can still be verified, but
gets no visit and no bags until Backend picks an area and taps **Link area**; both then appear by themselves.

## 3 · Collections already open

4 of the 14 already have a residence visit (`ASG-0000nn`), though Backend has not verified them yet. Travelers do not book:
for the others, the visit opens and the bags are created when Backend taps **Match & verify**.

| Assignment | Traveler | Flight | Area | Check-in staff | Bags declared | Status | Demo note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ASG-000001 | Siti Rahmah | SV 1821 | Aziziyah | CHK-001 (Omar) | 2 | Assigned | — |
| ASG-000002 | Asif Karim | SV 1821 | Al-Awali | CHK-001 (Omar) | 2 | Assigned | — |
| ASG-000003 | Fatima Noor | SV 1821 | Shisha | CHK-001 (Omar) | 2 | Assigned | use for **Traveler absent** (`demo_absent` is only a note, nothing reads it) |
| ASG-000004 | Rizwan Ahmed | PK 760 | Aziziyah | CHK-001 (Omar) | 2 | Assigned | — |

No collection has a booked time: each is open until 4 h before its flight's cut-off, so SV 1821 has
only 2 h after a reset. `CHK-001` works every area.

## 4 · Bags (16)

| Bag ID | Airline tag | Traveler | Flight | Status | Weight |
| --- | --- | --- | --- | --- | --- |
| BAG-000001 | 0659900001 | Usman Tariq | SV 1944 | Received at Warehouse | 19 kg |
| BAG-000002 | 0659900002 | Usman Tariq | SV 1944 | Received at Warehouse | 20 kg |
| BAG-000003 | 0659900003 | Aisha Bibi | SV 1944 | Received at Warehouse | 19 kg |
| BAG-000004 | 0659900004 | Aisha Bibi | SV 1944 | Received at Warehouse | 20 kg |
| BAG-000005 | 0659900005 | Ibrahim Malik | SV 1944 | Received at Warehouse | 19 kg |
| BAG-000006 | 0659900006 | Ibrahim Malik | SV 1944 | Received at Warehouse | 20 kg |
| BAG-000007 | 0659900007 | Zainab Hussain | SV 1944 | Received at Warehouse | 19 kg |
| BAG-000008 | 0659900008 | Zainab Hussain | SV 1944 | Received at Warehouse | 20 kg |
| BAG-000009 / 000010 | — | Siti Rahmah | SV 1821 | Declared | — |
| BAG-000011 / 000012 | — | Asif Karim | SV 1821 | Declared | — |
| BAG-000013 / 000014 | — | Fatima Noor | SV 1821 | Declared | — |
| BAG-000015 / 000016 | — | Rizwan Ahmed | PK 760 | Declared | — |

All 16 carry `warehouse_id: WH-MAKKAH` and `airport_id: JED`, and sit in their traveler's collection area.
The eight SV 1944 bags were walked through `Data Verified → Tag Assigned → Checked-in → Loaded to
Collection Truck → Received at Warehouse` by `advanceBag` (note `Seed`) and have seeded airline tags
(batch `TIB-SEED`, issuer `065`, status `Scanned`) — they are the Warehouse **Holding** queue, because
their flight is cancelled. The eight `Declared` bags belong to the 4 open collections: **Match & verify** gives each
one its airline tag and moves it to `Tag Assigned`. The tag numbers are made at that moment, so they depend on the
order you verify in: read them on Backend → Tags & boarding pass → **Tags**.

## 5 · Flights the travelers sit on

| Flight | Status | Cut-off | Airline policy | Route | Travelers | Bags | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SV 1821 | Scheduled | now + 6 h | SV 2+2, 23 kg, BTIC 065 | JED → CGK | 3 | 6 | 3 of the 4 open collections |
| GA 981 | Scheduled | now + 14 h | GA 2+1, 20 kg, BTIC 126 | JED → CGK | 3 | 0 | holds both data mismatches |
| PK 760 | Scheduled | now + 20 h | PK 2+0, 23 kg, BTIC 214 | JED → LHE | 2 | 2 | no extra bags allowed; PK data feed "Not connected"; Mariam Khan is off the Hajj Mission list |
| SV 1944 | **Cancelled** | now + 10 h | SV | JED → DAC | 4 | 8 | "Airline cancelled the departure (operational)."; only seeded in-line bags |
| GA 7005 | New | now + 23 h | GA | JED → KNO | 2 | 0 | one traveler missing from the airline data, one unmapped address |

## 6 · Demo hooks baked into the traveler set

| Case | Traveler(s) | Where it shows |
| --- | --- | --- |
| Data mismatch — name | Dewi Lestari | Backend → Data collection (fix / reject) |
| Data mismatch — passport | Hassan Ali | Backend → Data collection |
| Missing from airline data | Khalid Rahman | Backend → Data collection (missing) |
| Missing from the Hajj Mission list | Mariam Khan | Backend → Data collection (missing) |
| Boarding pass number differs | Ahmad Yusuf, Mariam Khan | Backend → Tags & boarding pass → **Boarding pass** (fix). It does not stop check-in: at the door the airline's number is the right one |
| Not verified by Backend | Siti Rahmah, Asif Karim, Fatima Noor, Rizwan Ahmed, until you verify them | Check-in stops at the identity step and Ops is told |
| Unmapped address | Noor Fatima (Kudai) | Backend → Data collection, **Unmapped address** card |
| Traveler absent | Fatima Noor | Check-in → Mark absent, then **Visit again** |
| Cancelled flight | Usman Tariq, Aisha Bibi, Ibrahim Malik, Zainab Hussain | Warehouse → Holding; Ops → rebook |
| Over the bag limit | Rizwan Ahmed (PK 760: 2 bags, no extra) | Check-in → enter 3 bags: the third stays with the traveler |

No sample flight is without airline tags any more: all three airlines have a tag code, so **Match & verify** tags every
bag it creates, and the **Waiting for an airline tag** list on Backend → Tags stays empty.
