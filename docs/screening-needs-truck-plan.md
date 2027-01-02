# No screening until the airport truck is at the warehouse

> **Status: plan, nothing built.** The four questions in §8 are for the owner.

**In one line:** the Warehouse Manager scans the airport truck when it arrives; until then, screening is off.

## 1 · Today

* Screening works with no truck. The page even says "No airport truck has been sent yet. You can start screening".
* Check In does not know when the airport truck reaches the warehouse. "Dispatched" only means that Transport sent it,
  yet the page then says the truck "is at the screening area".
* The Warehouse Manager does scan this truck, but only later, on **Loading**, after screening.

## 2 · The rule

**Screening is open only while an airport truck at this warehouse has been scanned and its load is still open.**

* **The proof is the scan, not the dispatch.** The existing scan moves from Loading to the moment the truck arrives.
  It is still one scan per truck: Loading then starts at "pick the bags, count them, load".
* A wrong truck is refused and recorded, as now. The plate can be typed when the label cannot be read.
* After the scan the trip reads **Arrived at warehouse** for Transport and the Warehouse (the stored status stays
  `Dispatched`, as with "Arrived at building"). Transport gets a message.

## 3 · The new order

| # | Who | What |
| --- | --- | --- |
| 1 | Transport Manager | Sends the airport truck. It can go while the bags are still on the road (as now) |
| 2 | Warehouse Manager | Receives the collection truck (not changed, never blocked) |
| 3 | Warehouse Manager | **Scans the airport truck when it arrives. Screening opens** |
| 4 | Warehouse Manager | Screens, loads, issues the Transport voucher |
| 5 | Warehouse Manager | Bags left over: screening is off again until the next truck is scanned |

## 4 · What is off without a truck

| Action | Without a truck |
| --- | --- |
| Start screening · tick bags · Mark screened | **Off** |
| Problem found / Record prohibited item, on a bag **not screened yet** | **Off** (question 2) |
| The same on a bag already screened | On |
| Finishing a check already open: add or remove an item, Clear bag, Refuse bag | **On**, see below |
| Receiving, Holding, finding a bag in the list | On |

**Why Clear bag stays on:** Transport cannot send a truck when the only bags left are set aside. If clearing also waited
for a truck, neither side could move and the bag would be stuck.

## 5 · What the Warehouse Manager sees

One card at the top of Screening. The bag list stays visible, with its tick boxes and buttons disabled.

| Situation | Card | Button |
| --- | --- | --- |
| No truck sent | "Screening is off: no airport truck has been sent. Transport has been told." | none |
| Truck sent, not scanned | "Screening is off until TRK-004 is here. Scan it when it arrives." | **Truck arrived: scan TRK-004** |
| Truck scanned | "TRK-004 is here since 12:35. Screen the bags, then load them." | the usual ones |
| Load closed, truck not gone yet | "TRK-004 is closed. The other N bags need the next truck." | none |

* **Monitor → Do this next:** with bags to screen and no truck scanned, it shows the scan button or "Waiting for
  Transport to send the airport truck", not "Start screening".
* **Loading** keeps its scanner for a truck not scanned yet. It is the same scan, so it also opens screening.

## 6 · Special cases

| Case | What happens |
| --- | --- |
| Transport swaps the truck during screening | The scan is cleared (already so today). Screening stops until the new truck is scanned. Screened bags stay screened |
| Only the driver changes | Nothing stops |
| The voucher is cancelled and the load opens again | The truck is still there: screening is open again |
| More bags than the truck holds (50) | All may be screened while it is there. The rest wait, screened, for the next truck |
| Bags ticked when the truck is swapped on another device | Mark screened is refused with the reason, and no bag changes |
| A second truck while the first is still there | Not possible, as today: the next can be sent once the first has left |
| Bags of a cancelled flight | They go to Holding, no truck needed |
| A rebooked bag that must be screened again | Same rule: needs a truck |
| A truck already sent on the day this goes live | Must be scanned once. Bags already screened are not touched |

**The cost of this rule:** a late airport truck now stops the warehouse, and the 2-hour warehouse timer keeps running. So:

* When a load is received and no truck is there, the message to Transport becomes a **warning**: "Screening is waiting for an airport truck".
* If bags still wait with no truck scanned **15 minutes** after receiving, Transport **and Ops** are told once per load.
* Dispatch shows "N bags cannot be screened: no truck at the warehouse" in red, first in "Do this next".

## 7 · Building it

**Phase 1 · The rule**
* `warehouseService.js`: `screeningTruck(state, warehouseId)` is the one answer (`none` · `coming` · `here` · `closed`), derived,
  never stored. `here` = an Airport trip of this warehouse, `Dispatched`, with `loading.truck_scan_at`.
  `assertTruckHere` runs in `startScreening` and `screenBags`, before any bag changes, so a hidden button is not the only guard.
* `securityCheckService.js`: `setAside` has the same guard for a bag still `Received at Warehouse` (`recordItem` goes through it).
  `clearBag` does not. The check goes in these services, **not** in `advanceBag`, which `clearBag` uses too.
* `scanAirportTruck`: a second scan is `DUPLICATE` and keeps the first time; it tells Transport.
* `tripStatus.js`: `ARRIVED_AT_WAREHOUSE`, with its colour on Transport's screens.

**Phase 2 · The screens and messages**
* `screening.js`, `monitor.js`, `recordItem.js`, `loading.js`, and a scan window like the airport's (`truckArrival.js`).
* `dispatchAirportTrip` stops saying the truck "is at the screening area"; `tellTransportBagsAreIn`; the 15-minute warning;
  Dispatch and its trip cards.

**Phase 3 · Times and reports**
* `truckReport` judges the airport truck against the **start of screening**. Under this rule the truck always comes first, so
  it could never be late. Judge the real scan time against when the bags were **received** (for a second truck: when the
  first one left, if later). Trips without a scan time show "Not recorded".
* `airportPlan`: a load with no truck there cannot start screening before the truck arrives.

**Tests**
* New: each row of §4 and §6, a direct service call without a truck, the bag in §4 that must not get stuck, and the four cards of §5 in the browser.
* Existing tests that screen with no truck get one helper, `airportTruckHere(state)`. Affected: `warehouseService`, `securityCheck`, `refusedBags`,
  `airportService`, `transportVoucher`, `truckTiming`, `departure-line`, and the browser tests for prohibited items,
  refused bags, truck timing and find the difference. `scanScope.test.js` must pass unchanged: no new bag scan.
* Guides: `CLAUDE.md` ("screening is not gated on the truck" is reversed), `truck-timing-plan.md`, the workflow guide, the testing guides, `TEST-PLAN.md`.

**No new table and no SQL.** The uncommitted 50-bag work touches the same files (`warehouseService.js`, `loading.js`,
`dispatch.js`): commit it first.

## 8 · Questions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | What proves the truck is there? | **The Warehouse Manager's scan.** Using "Transport sent it" needs no scan, but the truck may still be on the road |
| 2 | May a prohibited item be recorded on an unscreened bag with no truck? | **No**, items are found by screening. If staff may see one earlier (a leak, a weapon), say yes, and it stays on |
| 3 | May Ops open screening without a truck in an emergency? | **No.** You asked for a firm rule; it can be added later, with a reason and a record |
| 4 | Warn Transport and Ops after how long? | **15 minutes** after receiving. It is one setting |
