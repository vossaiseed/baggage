# Transport voucher, departure update and flight manifest

> **Status: all four phases are built** (Transport voucher, Departure update, Flight manifest, Team sheets), with the recommended answers of §8. §10 to §13 say what was built differently.

**In one line:** the three papers Rabel fills in by hand today are printed by Check In from what the staff already record, in the same layout, so nobody types them.

## 1 · What the three references are, and how they are used

They are used as the **layout and the list of fields**. Their contents are not imported.

| Reference | Used today for | In Check In it becomes | Where |
| --- | --- | --- | --- |
| **Transport Voucher** (form) | One paper per truck, filled in by hand | The print page of the Transport voucher we already have (`TRV-…`) | Warehouse → Loading, and everywhere it prints today |
| **Departure flights update** (86 pages, 523 rows) | A daily list of flights, retyped in Excel | A live page per day, with print and CSV | Ops → Flights → **Departure update** |
| **Flight manifest** (ET 8441, 270 passengers) | Passenger, tag and weight list per flight | A printed manifest per flight | Backend → Manifest → **Print flight manifest** |

**Why this is better than copying the Excel files.** These mistakes are in the files supplied. They cannot happen when the paper is made from the data:

| In the files | In Check In |
| --- | --- |
| Collection time equals the departure time on 471 of the 516 rows that have both | Worked out from the flight's cut-off |
| 14 flights are listed twice on the same date, most with different details | One flight number + one date = one flight |
| 16 voucher numbers stand on more than one flight or date; 23 rows have none | The number comes from the truck's trip |
| Dates in three styles, some in 2025; `XY9536`, `XY-9536`, `ET  8611`, `T3-205` | One date and one flight number style, checked at import |
| Tags `277250` and `577924` are out of sequence with the rest, probably typing mistakes | The tag scanned at the door |
| ET 8441: 262 passengers in the update, 270 in the manifest | Both read the same passengers |

## 2 · How it fits together

```
Schedule (Ops) ─┐
Passengers, tags (airline) ─┤                        ┌─ Transport voucher   one per truck
Check-in at the door ───────┼─► one set of data ─────┼─ Departure update    one per day
Trucks, seal (Transport, Warehouse) ─┤               └─ Flight manifest     one per flight
SGS signature (Airport) ─┘
```

* The **voucher** stays a fixed copy, made when it is issued. The **update** and the **manifest** are worked out each time they are opened and never stored.
* No new scan, bag status or table. **No SQL to run.**

## 3 · Transport voucher (the main work)

One A4 page like the reference: Arabic and English, dark green bars with lime numbers, sections 01–05, company address at the foot.

| Section | Field | Comes from | Today |
| --- | --- | --- | --- |
| Top | Voucher No. | `TRV-…` | Have |
| 01 | Driver name, mobile | Driver record | Have |
| 01 | Truck No. | Plate number, with our truck id | Have |
| 01 | Truck size | Truck record ("80 bags") | **Copy it into the voucher** |
| 02 | Flight No., date | Flight | Have |
| 02 | Departure time | Airline's schedule | **Copy it into the voucher** |
| 02 | Origin | The airport on the flight (JED) | **Copy it into the voucher** |
| 02 | Destination | Not in Check In | **Add to the schedule file** |
| 03 | Loading from, offloading at | Warehouse, airport | Have |
| 03 | Loading time | When the load was closed | Have on the trip |
| 03 | Offloading time | When the airport finished counting | Have on the trip; blank until then |
| — | Total pcs | Bags on the truck | Have |
| 04 | Security seal No. | Typed by the warehouse | Have |
| 05 | Check-in Sup. | See question 2 | — |
| 05 | Transport Manager | Who sent the truck | Name printed, signed by hand |
| 05 | Airport Duty Mng. | The Airport Coordinator who counted the bags | Name printed after the offload, signed by hand |
| 05 | Receiver name, signature | The SGS officer's saved name and signature | Have; blank until signed |

**Rules**

* **Several flights on one truck.** The form has room for one. Section 02 becomes a short table, one line per flight with its pieces; the total, seal and signatures stay single. With one flight it looks exactly like the reference.
* **Airline tags** stay, on page 2 onward. The reference has none, but they show which bags the seal covers.
* **Kept as today:** no passenger names; CANCELLED across a cancelled one; road changes printed above section 01; the airport cannot print it before the seal check; a reprint shows the same copy.
* **The QR code** holds the voucher number only. It is never a scan step.
* **Vouchers issued before this change** print on the new form with a blank line where a value was not saved.
* **A departure time changed after issuing** does not cancel the voucher. The print adds the line "Departure is now …".

## 4 · Destination (needed by all three)

* The flight schedule file gets one **optional** column, `destination` (three letters, `NDJ`). Old files still work. Ops can also type it in the flight form, and the airline can send it in its portal.
* A small list (`shared/airports.js`) gives the city and country, in English and Arabic. It starts with the airports in the reference. A code not on the list is accepted and printed as it is.
* A changed destination updates the flight, not vouchers already issued.

## 5 · Departure update

Ops → Flights → **Departure update**: choose a day, see that day's flights by departure time, then **Print** (A4 landscape) or **Download CSV**.

| Column in the reference | In Check In |
| --- | --- |
| S. No, flight, date, departure time, destination, origin, country | From the flight and the airport list |
| Voucher No. | Every valid voucher of the flight, and the bags they cover: "3 vouchers · 512 of 531 bags" |
| Total pax | Passengers on the flight |
| Collection time and date | The collection hours (cut-off − 12 h to cut-off − 4 h); once done, the real first and last collection |
| Location 1, Location 2, hotel name | The buildings of the passengers, most passengers first, each with a map link from its address |
| Duty manager, remarks | Two short boxes Ops can fill in on the flight |
| — | **Added:** the state in the words of the Forecast (On time · At risk · Behind · Will miss cut-off), checked-in passengers and bags |

* A cancelled flight stays on the list, marked **Cancelled**.
* A missing value is shown as **missing**, with a count at the top ("2 flights have no destination"), so it is fixed before printing.
* Pages 1–4 (**team schedule**) and page 86 (**flight information sheet**) are two more prints of the same data. Group leader names are not in Check In, so those lines stay blank to write on. Staff names are printed when Ops has assigned them (`ops-assign-checkin-plan.md`), else blank.

## 6 · Flight manifest

Backend → Manifest, on each flight: **Print flight manifest** and **CSV**. Ops gets the same button on a flight.

| Column | Comes from | Today |
| --- | --- | --- |
| Sr no, name, document no. | Passenger (passport) | Have |
| Seat | Optional `seat` column in the airline documents file | **Add** |
| Gender | Optional `gender` column in the passenger list | **Add** |
| Tag 1, Tag 2, … | Tags scanned at the door; a third column appears when someone has three bags | Have |
| Pcs, weight | Bags checked in, weight at the door | Have |
| Totals: pax, no show, checked in, pcs, weight | Added up by the app | Have |

* **Draft or Final.** It prints **DRAFT** while collection is open and someone is still to be visited. After that it is **Final**.
* **No show** (orange, as in the reference) = marked absent, or not collected when collection closed. Someone checked in without bags is **not** a no show: 0 pcs, white row.
* **Empty is blank, not 0.** In the reference a passenger with one bag has tag 2 = `0`.
* **Bags that did not travel** (refused at screening, returned, missing) are listed under the totals.
* **Tags are printed in full, 10 digits.** The reference prints 6.
* It holds names and passport numbers, so only Backend and Ops can open it.
* The existing page compares the airline's manifest with the bags SGS signed for. That stays, renamed **Airline manifest check**.

## 7 · Build order

| Phase | What | Done when |
| --- | --- | --- |
| **1. Voucher** | Destination and airport list · new fields in the voucher copy · the new form | It matches the reference side by side; old, cancelled, two-flight and signed vouchers all print |
| **2. Departure update** | The page, print and CSV · duty manager and remarks | A day with two vouchers on one flight, a cancelled flight and a missing destination is right |
| **3. Manifest** | Seat and gender columns · Draft / Final · print and CSV | Totals equal the bags checked in, with a no show, one bag, three bags and no bags |
| **4. Team sheets** | Team schedule and flight information sheet | Both print for a day and a flight |

Each phase: unit tests, a browser test of the print, `npm run check`, and the testing guides and test files updated.

<details>
<summary>For the developer</summary>

* `shared/ui/transportVoucherPrint.js`: rewrite `voucherHtml` and its CSS; keep `#voucher-print`, `printVoucher` and its arguments, so the callers do not change. The browser test expects an `h1` "Transport voucher" and a table: update it.
* `transportVoucherService.makeVoucher`: add `truck.capacity_bags`, `transport_manager` and, per flight, `departure_at`, `origin`, `destination`. Offload time, Airport Coordinator and signature are read from the trip at print time, never copied.
* `flightService.importFlightSchedule` (also dry-run by `airlinePortalService.submitSchedule`), `PORTAL_COLUMNS` and the blank files: optional `destination`. `makeFlight`: `destination`, `duty_manager`, `remarks`. `route` stays for old rows.
* New read-only services: `departureUpdateService.js`, `flightManifestService.js`. Group buildings with `addressKey`; passengers' map links use the address text, because imported coordinates are only the area's centre.
* `upsertFromAirline`: `gender`. `importAirlineDocsFile`: `seat`; both optional, and an empty cell never erases a value.
* The print helper (off-screen root, `afterprint` cleanup) is shared by the three papers.
* An Arabic font is kept in `shared/vendor/`: no network at print time. Every time is Riyadh time. CSV goes through `toCsv`.
* New permissions: `departure_update:read` (Ops, Backend, Transport), `flight_manifest:read` (Ops, Backend).
* Do not commit the reference PDFs or use their rows as test data: they name real passengers.

</details>

## 8 · Questions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Whose name and logo go on the voucher: **Rabel International** (as on the form) or **Check In**? | Rabel International, as on the form. Please send the logo as SVG or a large PNG |
| 2 | Who signs as **Check-in Sup.**? Our voucher is made at the warehouse, where no check-in supervisor is present | Rename the box **Loading supervisor** / مشرف التحميل, with the Warehouse Manager's name |
| 3 | Do trucks also go **from the hotel straight to the airport terminal** with a voucher? The reference says "Direct to JMC Terminal"; Check In always goes through the warehouse | Keep the warehouse route. If the answer is yes, it changes the workflow and needs its own plan |
| 4 | Keep our `TRV-…` numbers, or continue the 5-digit pad numbers (03651)? | Keep `TRV-…`: a number belongs to one truck run and cannot be used twice |
| 5 | How many copies? The form names one, "Original (White): Rabel International file" | Two: the original, and one for the receiver |
| 6 | Can the airline send **seat** and **gender**? | Ask them. Without them the two columns are blank |
| 7 | Hajj committee officials (yellow rows, no document number): are they in the airline's passenger list? | Leave out for now. Today's import refuses a passenger with no passport number |

## 9 · Two things to check before real use

These are outside the three papers, but the reference files brought them up.

1. **The tag number format.** Check In reads a 10-digit tag as airline code (digits 1–3), serial (4–9), last digit. As I know the IATA standard, it is one leading digit, the airline code (2–4), then a six-digit serial (5–10). If real tags follow that, Check In would refuse them as "wrong issuer". **A photo of one real tag settles it.**
2. **The amount of data.** Each browser keeps a full copy of the data, and browsers usually allow about 5 MB. Measured on our sample data, a bag with its passenger, address and tag takes about 2 KB, so a flight like ET 8441 (531 bags) needs about 1 MB. The reference has about 25 flights a day. The demo is fine; a real day would not fit without changing how data is stored.

## 10 · Phase 1 as built

| Point | What was built |
| --- | --- |
| Destination | Kept in the flight's existing **Route** ("JED → CGK"), so the screens that show the route show it too. In the flight form, Ops types it in Route |
| Airport list | City and country in English. An airport that is not listed prints its three letters |
| Departure / arrival time | The line says **Departure time**: Check In has no arrival time |
| Tags | On the sheets after the form, with the cut-off, the weight and the driver's licence, which the form has no place for |
| Copies | Both print at once, each with its tag list. A cancelled voucher prints once |
| Logo | Cut out of the sample image, so it is a little soft on paper. Replace `shared/brand/rabel-international.png` with the original |

## 11 · Phase 2 as built

| Point | What was built |
| --- | --- |
| Day | The page opens on today, or on the next day that has flights |
| Location 1, Location 2 | One **Hotels** column with the passengers in each. On screen a hotel name opens Google Maps with its written address, and three hotels are shown per flight; the paper and the CSV name all of them |
| Collection | The collection hours. Once no visit is left, the real first and last collection, marked done |
| Missing values | Destination, departure time and an unconfirmed cut-off are named above the list. The destination can be added from the row |
| Who opens it | Ops only for now. Backend and Transport can be added when they need it |

## 12 · Phase 3 as built

| Point | What was built |
| --- | --- |
| Where | Backend → **Manifest**, on each flight; Ops → Flights → **Bags & details**. The page keeps its name: the old comparison is now the part **Airline manifest check** on each flight |
| Draft | Also while an **absent** passenger can still be visited, a collector is still at the door, the cut-off is not confirmed, or a rebooked bag has no new tag. The paper says which. From the cut-off it is Final, unless a new tag is still missing |
| Rebooked passengers | On the new flight's manifest as checked in. A bag rebooked without its passenger is listed under the totals. The departure update counts the same people |
| Bags not travelling | Refused at screening, returned, missing at the airport, not taken by SGS. They stay in the pieces checked in; **Pieces travelling** is the number without them |
| Seat | Optional column `seat` in the airline documents file, up to 4 letters and digits. It belongs to its flight: after a rebooking it is blank |
| Gender | Optional column `gender` in the passenger list: M, F or X |
| Cancelled flight | Has no manifest |

## 13 · Phase 4 as built

| Point | What was built |
| --- | --- |
| Where | Ops → Flights → **Departure update** → **Team schedule**: the schedule of a day, and the information sheets of its flights. One flight's sheet also from its ⋯ on Flights |
| Day | The day collection **opens**, not the flight date: a flight at 02:00 is collected the day before |
| Group | One per flight and building, numbered in the order collection opens. The number is worked out, not stored: print again after a change |
| Written by hand | Group leader, mobile; check-in supervisor; the signature; staff names where Ops assigned nobody |
| Loading instruction | The warehouse of the collection area. The sample's "Direct to JMC Terminal" is not used: Check In always goes through the warehouse (§8, question 3) |
| Left out | Cancelled flights, and passengers rebooked after their check-in: nothing is left to collect. An address that is not known is named above the list |
| Information sheet | Every hotel with its passengers instead of Location 1 and 2; the drivers whose truck carries the flight's bags (or was sent to its hotels), with mobile and truck, and empty lines up to three |
| Who opens it | Ops, with the permission of the departure update |
