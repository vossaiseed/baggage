# Transport voucher for the airport truck

> **Status: all three phases are built** (questions 1–3 of §9 as recommended). Question 4 is answered: the owner sent the official form, in Arabic and English, and the voucher prints on it (`docs/printed-documents-plan.md`, Phase 1). §10–§12 say what was built differently.

**In one line:** when the airport truck is loaded, the Warehouse Manager issues one numbered voucher that says which truck, driver, seal
and bags are leaving. The truck cannot leave without it, and the airport checks the truck against it.

```
Screened → loaded and counted → ISSUE VOUCHER → driver takes the paper → truck departs → airport checks against it → closed
                                (closes the load)                        (refused without a valid voucher)
```

**One voucher.** This is the **Transport voucher** (`TRV-…`), issued by our warehouse for the truck. The separate SGS voucher was removed at the
owner's request: the SGS officer signs this one instead (`docs/sgs-signature-plan.md`).

---

## 1 · What happens today

| Found in the code | Effect |
| --- | --- |
| The Warehouse Manager taps **Close the load** and the truck is ready | There is no document: nothing for the driver to carry or show on the road |
| The seal number is typed later, by the Transport Manager, when the truck departs | A paper printed at the warehouse would have no seal number on it |
| A closed load cannot be opened again | A mistake seen one minute later cannot be corrected |
| The driver or truck can be changed after the load is closed | Any paper already printed would name the wrong driver or truck |
| A bag refused at screening is taken off a closed load | Any paper already printed would list a bag that is not on board |

The last three are why the voucher needs rules, not only a print button.

---

## 2 · The work, step by step

| Step | Who | What the person does | What the app does |
| --- | --- | --- | --- |
| 1 · Load | Warehouse Manager | As today: scans the truck once, ticks the bags, types the count | As today |
| 2 · Issue | Warehouse Manager | Taps **Issue transport voucher**, types the seal number, confirms the driver | Checks the load (§4), gives the voucher its number, closes the load |
| 3 · Print | Warehouse Manager | Prints it, signs it, gives it to the driver | Opens the print page; it can be printed again at any time |
| 4 · Depart | Transport Manager | Sees "Voucher TRV-000012, 20 bags, seal SEAL-4471", taps **Depart** | Refuses if there is no valid voucher. Bags become `In Transit to Airport` |
| 5 · Arrive | Airport Coordinator | Takes the paper, reads the seal off the door, counts the bags | Compares with the voucher, as it does with the load today |
| 6 · Finish | App | — | The voucher shows **Received 20 of 20**, or the difference |

**Issue transport voucher replaces "Close the load"**, so the work is not longer: one button, one seal number that moves from Transport to the warehouse.

### Example

| Time | What happens |
| --- | --- |
| 14:30 | 20 bags are loaded on TRK-002: 12 for SV 1821, 8 for GA 981 |
| 14:34 | The doors are closed and sealed. **Issue transport voucher** → `SEAL-4471` → **TRV-000012** |
| 14:36 | Two copies are printed. The driver signs both and keeps one |
| 14:40 | The Transport Manager taps **Depart** |
| 16:30 | At the airport: the seal matches, 20 bags are counted. TRV-000012 is **Received 20 of 20** |

---

## 3 · What is on the voucher

| Part | Content | Filled by |
| --- | --- | --- |
| Number | `TRV-000012`; a second one for the same truck run is `TRV-000012-2` | App |
| From and to | Warehouse, airport | App |
| Truck and driver | Truck, plate number, driver's name, phone and licence number | App |
| Seal | `SEAL-4471` | Warehouse Manager |
| Bags by flight | Flight, cut-off, number of bags, weight | App |
| Total | 20 bags, 396.5 kg (check-in weights; "2 bags not weighed" is written when it applies) | App |
| Bag list | Every airline tag number, by flight | App |
| Issued | Name of the Warehouse Manager, date and time (Riyadh) | App |
| Signatures | Warehouse · Driver · Airport: empty lines to sign by hand | On paper |

* **No traveler names.** A driver does not need them, and a paper can be lost.
* **It is a fixed copy.** What was printed is what is saved. A later change of a tag, a plate or a driver's phone does not rewrite an issued voucher.
* Page 1 is the voucher. A long bag list continues on the next pages, each with the voucher number and "page 2 of 3".

---

## 4 · The rules

| Attempt | Result |
| --- | --- |
| Issue with no bag on the truck | Refused |
| Issue while a wrong count is still open ("Find the difference") | Refused: finish the count first |
| Issue while a bag on the truck is set aside at screening | Refused, and the bag is named. Ops is told, as today |
| Issue without a seal number | Refused |
| Bags are left behind (not screened, or not loaded) | Asks first, as **Close the load** does today |
| **Depart** without a valid voucher | Refused: "The warehouse must issue the transport voucher first." |
| Issue twice (double tap, or two devices) | One voucher. The second attempt shows the first one |
| Any other role tries to issue or cancel | Refused |

### When something changes after it is issued

| Change | What happens to the voucher |
| --- | --- |
| **The Warehouse Manager sees a mistake**, truck still here | **Cancel voucher** with a reason. The load opens again; correct it and issue a new one |
| **Transport changes the driver**, truck still here | The voucher is cancelled by the app. The warehouse is told and issues a new one: one tap, the same seal |
| **Transport changes the truck**, truck still here | The same, but the bags move to another truck, so they are **counted again** and get a new seal |
| **A bag is refused** and taken off | Cancelled by the app. The load opens again, because the doors were opened: count, new seal, new voucher |
| **The truck or driver changes on the road** (breakdown) | The voucher stays valid and gets a note: "Changed on the road to TRK-003, 15:10, reason…". Transport is told that the paper must be corrected by hand |
| **The flight is cancelled** after it is issued | No change. The bags are still on the truck, and are held at the airport as today |

**A cancelled voucher is never deleted.** It stays in the list with its reason, and its number is never used again. A cancelled voucher that is
printed again has **CANCELLED** across the page.

---

## 5 · At the airport

* **Incoming** shows the voucher number, the bags and the flights for each truck.
* **Seal check** does **not** show the seal number from the voucher before the Coordinator has typed the one on the door. Today's rule stays: read it off the
  seal, do not copy it from the paperwork.
* **Offload** stays as it is: the truck is scanned once and the count is typed. The result closes the voucher.
* A wrong count or a broken seal raises the same exceptions as today, now with the voucher number in the text.

**There is no new scan.** The rule stays that a bag's tag is scanned once, by Check-in, and that the truck is scanned once at each hand-over. So the
voucher has a printed number and no barcode.

---

## 6 · Screens

| Where | What is added |
| --- | --- |
| **Warehouse → Loading** | **Issue transport voucher (20)** in place of *Close the load*. A closed truck shows the voucher number, **Print**, and ⋯ → **Cancel voucher** |
| **Warehouse → Transport vouchers** (opened from Loading, so the menu does not grow) | All vouchers of this warehouse: search by number, truck, seal or tag; print again; **Download CSV** |
| **Transport → Airport trip** | The voucher, **Print**, and **Depart** without a seal box. "Waiting for the warehouse to issue the voucher" when there is none |
| **Airport → Incoming, Offload** | The voucher number and its bags per flight |
| **Ops → Reports** | Vouchers issued, cancelled and received with a difference; CSV |

The voucher's state is always worked out from the truck run, so it can never disagree with it:
**Issued** → **On the road** → **Received** or **Received with a difference**; or **Cancelled**.

---

## 7 · How it is stored, and who may do what

* **On the truck run:** `trip.transport_voucher` (the fixed copy), with cancelled ones kept in `trip.cancelled_vouchers`. A new field in an existing table, so
  **no new SQL is needed**.
* **The number comes from the run:** run `TRIP-000012` gives `TRV-000012`. Two devices can never give the same number to two trucks, and there is no counter to go wrong.
* **Service:** a new `shared/services/transportVoucherService.js` is the only place that issues or cancels one. `departForAirport` asks it before the truck leaves; `rerouteTrip` and the
  refused-bag step tell it when something changed.
* **Trucks already closed on the day this goes live** have no voucher. They show **Issue transport voucher** too, so none of them is stuck.

| Role | Issue, cancel | See and print |
| --- | --- | --- |
| Warehouse Manager | Yes, own warehouse | Own warehouse |
| Transport Manager | No | All |
| Airport Coordinator | No | Trucks to their airport |
| Ops Manager | No | All |
| Everyone else | No | No |

---

## 8 · Build phases

| Phase | What is built | Done when |
| --- | --- | --- |
| **1 · Issue and block** | Service, the Loading button with the seal, print page, cancel and open again, automatic cancel when the driver, truck or bags change, **Depart** needs a voucher | No airport truck can leave without a voucher that matches its truck, driver, seal and bags |
| **2 · Airport** | The voucher on the airport screens, received or received with a difference, notes for changes on the road | A voucher can be followed from issue to the last bag counted |
| **3 · Records** | Transport vouchers page, search, CSV, Ops report | Anyone allowed can type a tag number and see which truck, driver and voucher carried it |

The automatic cancel is in Phase 1 on purpose: a printed paper that is wrong is worse than no paper.

**Tests:** every row of both tables in §4; that no other role can issue or cancel; that the printed bags, the saved copy and the bags on the truck are the same; two
devices issuing at once; that `scanScope.test.js` passes unchanged; and one browser run of the example in §2, on a desktop and a phone. Existing tests that type the seal in Transport
are changed to the new order. The testing guides and the role guide are updated.

---

## 9 · Decisions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | Who types the seal number? | **The Warehouse Manager, when issuing.** They are at the door when it is sealed, and the printed voucher is then complete. It means the Transport Manager no longer types it. The other choice: Transport keeps it, and the paper has an empty line for the seal |
| 2 | Must the driver confirm? | **A signature on the paper.** Drivers have no login. The app only asks the warehouse to tick "The driver's ID was checked" |
| 3 | How many copies? | **Two**: one for the driver, who gives it to the airport, and one for the warehouse |
| 4 | Must the voucher follow an official form, or be in Arabic too? | **Your answer is needed.** If the Transport Authority or your airport has a required form, send a sample. Without one, it is made in English with the content in §3 |

Question 4 should be answered before real use. It changes only the print page, so it does not hold up Phase 1.

---

## 10 · Phase 1 as built: what differs from the plan

| Point | What was built |
| --- | --- |
| **Take off the truck** | Added: ⋯ on each bag while the load is open. Without it, a wrong bag found after cancelling could not be removed |
| New seal | Also needed when the bags or the truck are not the same as on the cancelled voucher, because the doors must have been opened |
| Wrong count after a change | The voucher is refused and a Medium Count Mismatch is raised. The Warehouse Manager compares the list with the truck and counts again |
| The airport's message | "At the gate" no longer gives the seal number away. The Coordinator must read it off the door |
| **Depart** | Compares the voucher with the truck, driver and bags at that moment, whatever changed them |
| Cancelled vouchers | Shown on Loading, under the truck they belong to. The page with all vouchers is Phase 3 |

---

## 11 · Phase 2 as built: what differs from the plan

| Point | What was built |
| --- | --- |
| State | One more: **At the airport**, between *On the road* and *Received*. "Received with a difference" is written as **Received 18 of 20**, in red |
| Seal number | **Incoming trucks showed it** before the Coordinator typed the one on the door. It is now hidden there until the seal check, and **Print** appears on Offload after it, because the seal is on the paper |
| New seal on the road | Added. When another truck takes the bags, Transport can type the seal fitted to it. Left empty, the airport check does not match and a **Seal Broken** exception is raised |
| Notes for changes on the road | Read from the reroute log, so the printed copy is never changed. They are printed above the table when the voucher is printed again. The airport gets a message |
| Received trucks | **Offload** lists those of the last 24 hours with their voucher and result. The page with all vouchers is Phase 3 |
| Names | The airport menu item *Voucher* is now **SGS voucher**, so the two cannot be mixed up |

---

## 12 · Phase 3 as built: what differs from the plan

| Point | What was built |
| --- | --- |
| Where the page is | One page for four apps, opened with **All transport vouchers**: Warehouse → Loading, Transport → Airport trips, Airport → Incoming trucks, Ops → Reports. The menus did not grow |
| Search | Also finds the plate, the driver, a truck or seal that took over on the road, and the new number of a tag that was replaced. A tag search says where that bag is now |
| Filters | State and flight. The CSV holds what is shown; the one in Ops → Reports holds everything |
| Airport Coordinator | Sees no seal before the seal check: not on the page, not in the CSV, and a search for a seal finds nothing |
| Long lists | The newest 50 are shown. The search and the CSV cover all of them |
