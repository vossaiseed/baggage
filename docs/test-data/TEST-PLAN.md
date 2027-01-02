# Manual test plan: 5 airlines, 50 travelers, 100 bags

The normal route from start to end. All the data is correct, so nothing should be refused and no exception should appear.
If you see an error or an exception, write it down: it is a finding.

| # | Airline | Flight | Cut-off | Area | Buildings (5 travelers each) | Folder and paper |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Saudia | SV 1821 | 10:00 | Aziziyah | Burj Al Noor · Al Rawda Tower | `1-saudia` |
| 2 | Garuda Indonesia | GA 981 | 12:00 | Al-Awali | Dar Al Salam · Awali Garden Hotel | `2-garuda` |
| 3 | Pakistan International Airlines | PK 760 | 14:00 | Shisha | Shisha Garden Hotel · Al Madinah Residence | `3-pia` |
| 4 | Turkish Airlines | TK 93 | 16:00 | Aziziyah | Safa Palace · Marwa Towers | `4-turkish` |
| 5 | EgyptAir | MS 662 | 17:00 | Al-Awali | Nile Residence · Al Fajr Hotel | `5-egyptair` |

Every airline has 10 travelers with 2 bags each. Every number is in [traveler-list.md](traveler-list.md).

## Before you start

1. Run `python3 docs/test-data/generate.py`. The five flights are set to **five days from today**.
2. Start the website: `npm run dev`, then open http://localhost:5173.
3. Empty the old data: System Admin → **Integrations** → **Reset demo data**. **This empties the data for everybody who uses the app.**
4. Print the PDFs in `docs/test-data/printouts/` at 100 %, or open them on a second screen. You can also type a number: tap **Manual entry** once on the scanner.

Finish the test before the flight day. To start again, repeat steps 1 and 3.

| Role | Open | Sign in |
| --- | --- | --- |
| System Admin | `/system-admin/` | `ADM-001` · `1234` · code `123456` |
| Airline | `/airline-portal/` | `AIR-SV`, `AIR-GA`, `AIR-PK`, `AIR-TK`, `AIR-MS` · the password you choose in Part 1 |
| Ops Manager | `/operations-manager/` | `OPS-001` · `1234` |
| Backend Team | `/backend-team/` | `BE-001` · `1234` |
| Transport Manager | `/transport/` | `TM-001` · `1234` |
| Check-in Staff | `/checkin-staff/` | `CHK-001` · `1234` |
| Warehouse Manager | `/warehouse-staff/` | `WM-001` · `1234` |
| Airport Coordinator | `/airport-coordinator/` | `APC-001` · `1234` |
| Window Monitor | `/window-monitor/` | `MON-001` · `1234` |
| Traveler | `/pilgrim/` | Nusuk ID + passport · code `123456` |

Keep one browser tab per role. The airline portal holds one airline at a time: sign out before the next airline.

---

## Part 1 · Airlines, logins and flights

All files are in `docs/test-data/five-airlines/`.

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 1.1 | Admin | **Airlines** → **Import policy file** → `admin-airline-policy.csv` | Airline policy: 5 added, 0 updated. |
| 1.2 | Admin | **Create login** on each of the 5 airlines. **Write down each first password**: it is shown once | Login AIR-SV created. (then GA, PK, TK, MS) |
| 1.3 | Airline | Sign in with the first password and choose your own (8 or more characters, no spaces) | Password changed. |
| 1.4 | Airline | **Uploads** → **Upload flight schedule** → `1-flight-schedule.csv` from that airline's folder. Sign out | Flight schedule sent (1 line(s)). Check In will accept or refuse it. |
| | | *Repeat 1.3 and 1.4 for all 5 airlines* | |
| 1.5 | Ops | **Flights** → Schedules from airlines → **Review** → **Accept and import**, 5 times | Schedule from SV accepted: 1 new, 0 updated. |

**Check:** Ops → Flights shows **On time 5 · Delayed 0**.

## Part 2 · The airlines send their files

Only after Ops has accepted the schedules (1.5). Do these four steps for each airline, with the files from its own folder.

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 2.1 | Airline | **Uploads** → **Upload passenger list** → `2-passenger-list.csv` | Passenger list imported: 10 new, 0 updated. |
| 2.2 | Airline | **Upload boarding passes + tags** → `3-boarding-passes-and-tags.csv` | Documents: 20 tag(s) accepted. |
| 2.3 | Airline | **My flights** | Boarding passes 10 of 10 · tags 20 of 20 · Printed pack to come |
| 2.4 | Airline | Open the flight → **Mark pack sent** | Printed pack marked as sent. Check In has been told. |

**Check:** each airline sees only its own flight.

## Part 3 · Backend checks and verifies

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 3.1 | Backend | **Data collection** → **Import Nusuk file (optional)** → `backend-1-nusuk.csv`. Import it here: it brings the addresses | Nusuk: 50 rows (0 new). The airlines already named them |
| 3.2 | Backend | **Import Hajj Mission file** → `backend-2-hajj-mission.csv` | Hajj Mission: 50 rows, 50 new. |
| 3.3 | Backend | **Verify all 50 matched** | 50 traveler(s) verified. |
| 3.4 | Backend | **Tags & boarding pass** → **From the airline** → **Mark received**, 5 times | Printed pack received. The airline has been told. |
| 3.5 | Backend | **Boarding pass** tab → **Verify 50 with airline data** | 50 verified, 0 flagged for the check-in supervisor. |
| 3.6 | Backend | **Tags** tab | 100 tagged bag(s) on 5 flights |

**Check:** Transport → Dispatch lists 10 buildings. Check-in home lists 5 flights, P1 SV 1821 to P5 MS 662.

---

## Part 4 · Move the bags, one airline at a time

Do steps 4.1 to 4.25 for **Saudia** first, then again for Garuda, PIA, Turkish and EgyptAir.

### Send the truck

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 4.1 | Transport | **Dispatch** → tick the airline's 2 buildings → keep the truck and driver the app chose → **Send truck to 2 buildings**. **Write down the truck code** | Truck on its way to 2 building(s). |

### Check in at the residence

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 4.2 | Check-in | Tap the flight → first building → **Start route for 5** → confirm | On the way to 5 travelers. |
| 4.3 | Check-in | Open a traveler → **Arrived — capture location** → confirm for all 5 | Arrived: 5 travelers confirmed. |
| 4.4 | Check-in | Tick **Photo / ID matches the traveler** → scan the **ID card** | Identity confirmed. |
| 4.5 | Check-in | Scan the **boarding pass** | ✓ BP1821001 given to Omar Al-Zahrani |
| 4.6 | Check-in | How many bags? `2` → **Check count** | One row per bag |
| 4.7 | Check-in | Scan **bag tag 1** → weight `18` → Enter. The same for **bag tag 2** | Tag and weight on both rows |
| 4.8 | Check-in | **Complete check-in** | Checked in — digital receipt sent. |
| 4.9 | Check-in | **Next traveler here** → repeat 4.4 to 4.8 for the other 4 | 5 receipts |
| 4.10 | Check-in | **Hand bags to Transport** → keep all 5 ticked → confirm | 10 bags of 5 travelers handed to Transport. |
| 4.11 | Check-in | **Truck arrived: scan TRK-…** → scan that truck's code (`trucks.pdf`) | TRK-… confirmed at the building. Transport has been told. |
| | | *Repeat 4.2 to 4.11 at the second building* | The flight shows 10 done |

### Truck to the warehouse

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 4.12 | Transport | **Collection trips** → open the trip → type `10` → **Confirm count & load**, once per building | 10 bag(s) loaded. (twice) |
| 4.13 | Transport | **Depart for warehouse**, then **Arrived at warehouse** | Departed for the warehouse. · Arrived — trip complete. |
| 4.14 | Warehouse | **Receiving** → open the truck → scan the truck code → **Receive the bags** | 20 bag(s) received. |

### Warehouse to the airport

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 4.15 | Transport | **Dispatch** → Airport runs → keep the truck and driver → **Dispatch airport truck**. **Write down the truck code** | Airport truck dispatched to the warehouse. |
| 4.16 | Warehouse | **Screening** → **Start screening 20 bag(s)** → **Select all 20** → **Mark screened** | 20 bag(s) screened. |
| 4.17 | Warehouse | **Loading** → scan the truck code → pick all 20 bags of the flight → count `20` → **Load the picked bags** | 20 bag(s) loaded (20 on board). |
| 4.18 | Warehouse | **Issue transport voucher** → type the seal number (table below) → tick the driver's ID → **Issue voucher** → print | Transport voucher TRV-… issued. |
| 4.19 | Transport | **Airport trips** → open the trip → **Depart** | TRV-… is on the road — 20 bag(s) in transit. |

Seal numbers: Saudia `SEAL-101` · Garuda `SEAL-102` · PIA `SEAL-103` · Turkish `SEAL-104` · EgyptAir `SEAL-105`

### At the airport

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 4.20 | Airport | **Incoming trucks** → **Truck arrived: scan …** → scan the truck code (the trip turns **Arrived**). Then **Seal check** → type the same seal number → **Record the seal check** | Seal SEAL-101 matches — start the offload. |
| 4.21 | Airport | **Offload** → **Offload this truck** → count `20` → **Receive the bags at the airport** | 20 bag(s) received at the airport. |
| 4.22 | Airport | **SGS signature** → officer's name → sign in the box → **Sign for 20 bag(s)** | SGS signed for 20 bag(s). |
| 4.22b | Backend | **Manifest** → the flight → **Print flight manifest** | Final · 10 passengers with seat and gender, 20 pieces, no "No show". |
| 4.23 | Backend | **Manifest** → the flight → **Confirm loaded** | 20 bag(s) → Loaded on Aircraft. |

### Close the flight

| Step | Who | Do this | You should see |
| --- | --- | --- | --- |
| 4.24 | Ops | **Flights** → "… is ready to close" → **Open Closure** | On the aircraft 20 · Not accounted for 0 |
| 4.25 | Ops | **Close flight** → **Close flight** → confirm | SV 1821 closed. |

Open the flight from the **Flights** page: the list in the Closure menu shows a flight only after its cut-off.

---

## Part 5 · Final check

| Step | Who | Look at | You should see |
| --- | --- | --- | --- |
| 5.1 | Ops | **Flights** | Delayed 0 · On time 0 · **Completed 5** · Cancelled 0 |
| 5.2 | Ops | **Exceptions** | None |
| 5.3 | Transport | **Trucks** | All 3 trucks Available |
| 5.4 | Window Monitor | The board | 0 flights to watch, 0 bags still to move |
| 5.5 | Traveler | Sign in with `2810000001` and `SV1000001` → **Track**, then **Receipt** | Both bags **Loaded on Aircraft**; a receipt with both tags |

## Tick list

| Part | Saudia | Garuda | PIA | Turkish | EgyptAir |
| --- | --- | --- | --- | --- | --- |
| 1 · Login, schedule accepted | ☐ | ☐ | ☐ | ☐ | ☐ |
| 2 · Passengers, tags, pack sent | ☐ | ☐ | ☐ | ☐ | ☐ |
| 3 · Verified, pack received | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 · Building 1: 10 bags handed over | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 · Building 2: 10 bags handed over | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 · 20 bags received at the warehouse | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 · 20 screened and loaded, voucher issued | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 · 20 received at the airport, SGS signed | ☐ | ☐ | ☐ | ☐ | ☐ |
| 4 · 20 on the aircraft, flight closed | ☐ | ☐ | ☐ | ☐ | ☐ |

If a step shows something else, write down the step number, the airline, and the exact message.
