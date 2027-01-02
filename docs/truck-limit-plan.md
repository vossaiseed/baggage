# 50 bags per truck: stop loading, and ask for another truck

> **Status: built.** Owner's answers: the limit is **50 bags for one truck**, and **loading stops** there. It applies to **both** trucks:
> collection, and warehouse → airport.

**In one line:** a truck never takes more than 50 bags. When it is full, Ops and the Transport Manager are
told to send another truck to the **area**; when an **address** has more bags than its truck can take, the Transport
Manager is told to send another truck **there**.

## 1 · The limit

* `getConfig().maxBagsPerTruck` = **50**. A truck takes the smaller of this and its own size (a 40-bag truck still takes 40).
* One rule, `truckHolds(truck)` in `transportService.js`. The suggested truck, the expected count, the number the typed
  count must equal and the "does not fit" messages all use it, so no screen can say another number.
* One traveler's bags are never split between two trucks (as before). So a truck can be full at 49: the next traveler has 2.
* Bags that do not fit stay on Dispatch for the next truck (as before).

## 2 · The alerts

| When | Who | Message |
| --- | --- | --- |
| A truck becomes full (50 on board, or the next traveler's bags do not fit) | **Ops and Transport**, one message each | "TRK-001 is full (50 bags): send another truck to Aziziyah", with the buildings and bags still waiting. Nothing waiting: it only says the truck is full |
| An address has more bags than the truck(s) sent there can take | **Transport** | "Send another truck to Big Hotel", with how many bags do not fit |
| No truck sent yet, and the address has more bags than one truck takes | **Transport** | "Big Hotel needs more than one truck" |

* The address is checked when a traveler is verified, a truck is sent or swapped, bags are handed over, and a building is loaded.
* **No repeats.** The full-truck alert is sent once per trip. The address alert is one message, updated while unread;
  once read, a new one comes only if more bags need a truck. It is marked read by itself when trucks are sent for all the bags.

## 3 · On screen (Transport)

* Dispatch: "Do this next" starts with **Send another truck to N building(s)**.
* Trip: how many more bags the truck can take, or that it is full.
* Trucks: the 50 limit is written above the list.

## 4 · The airport truck

* Warehouse → Loading refuses more than 50 on one truck. Ticking a whole flight ticks only what there is room for.
* At 50, **Ops and Transport** are told "Airport truck TRK-001 is full (50 bags): another one is needed", with the bags still
  at the warehouse. The next truck can be sent as soon as this one leaves (one airport truck at a warehouse at a time, as before).
* Dispatch suggests airport trucks as 50-bag trucks and says when a second run is needed.

## 5 · Not changed


* A truck already loaded with more than 50 before this change finishes its trip normally.
* No new table and no SQL.
