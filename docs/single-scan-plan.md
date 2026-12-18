# One bag scan, truck scans everywhere else, count-match on the bags

Status: **built**, and its per-bag **fallback has since been removed** — see `docs/checkin-only-tag-scan-plan.md`: after a wrong count the screens now show a tick list, not a scanner, and `scanBagToAirportTruck`, `scanBagAtAirport` and `scanDisputedTag` no longer exist (decisions 1–4 were: mismatch blocks, pickup truck scan optional, per-bag scan kept only as the mismatch fallback — that last one is superseded —, count is typed). Request: each bag is scanned **once** (at check-in); everywhere after that the **truck** is scanned and the **bag count is matched**, so the line is simpler, faster and stays inside the 12-hour window.

## 1. What the code does today

`CLAUDE.md` says "one scan per hand-off". The code shows that is true for four of the six hand-offs and **not** for the last two stages that move bags in bulk:

| # | Hand-off | Who | What is scanned today | Per-bag scans |
|---|---|---|---|---|
| 1 | Residence check-in | Check-in Staff | the airline tag, once per bag (`checkinService.scanTag`) | **N** |
| 2 | Pickup point → collection truck | Transport Manager | nothing scanned; the number of bags handed over is typed and compared with the check-in log (`transportService.loadStop`) | 0 |
| 3 | Warehouse gate | Warehouse Manager | the **truck QR** once, then the load is listed (`startReceiving`, `WAREHOUSE_TRUCK_QR`) | 0 |
| 4 | Warehouse → airport truck | Warehouse Manager | the airline tag of **every bag** (`scanBagToAirportTruck`, `WAREHOUSE_LOAD_LABEL`) | **N** |
| 5 | Airport offload | Airport Coordinator | the airline tag of **every bag** again (`scanBagAtAirport`, `AIRPORT_OFFLOAD_LABEL`), then a count match (`completeOffload`) | **N** |
| 6 | SGS handover | Airport Coordinator | the airline tag **list** reconciled to the manifest; only disputed bags are scanned | 0 (disputes only) |

So a bag is scanned **three times** (1, 4, 5). Stages 4 and 5 are the slow ones and sit inside the two tightest windows (2 h warehouse, 2 h drive/airport). Stage 5 even does a count match *after* scanning every bag, so the per-bag scan adds nothing the count does not already prove.

## 2. Proposal

**The bag is scanned once, at check-in (stage 1). Nothing else scans a bag unless a count does not match.**

| Hand-off | New rule |
|---|---|
| 1 Residence | unchanged — one airline-tag scan per bag, the only one |
| 2 Pickup | scan the **truck QR** when it arrives at the building (proves which truck took the bags), then count-match as today |
| 3 Warehouse gate | unchanged — truck QR once, list, receive |
| 4 Warehouse loading | scan the **airport truck QR** once; pick the screened bags (the same bulk selection screening already uses); **type the number physically loaded**; it must equal the number picked. One tap advances them all (`Screened → Loaded to Airport Truck`, `countMatch: true`) |
| 5 Airport offload | scan the **truck QR** once (starts the offload and cross-checks the seal screen); **type the number that came off**; it must equal the trip's loaded count. One tap receives them all (`→ Received at Airport`) |
| 6 SGS | unchanged |

**A mismatch is the only reason to scan a bag again.** Short or over count → High *Count Mismatch* exception (already how stage 5 behaves) and a "find the difference" mode that lists the expected bags and lets the user scan **only the ones not accounted for** — the pattern SGS handover already uses.

### Why the count is typed, not confirmed
A button that says "N bags — confirm" gets tapped without counting. The user types what they counted; the screen only then says whether it equals the list. This is how stage 2 already works.

### What is lost, and why it is acceptable
Positions at stages 4 and 5 are no longer *individually proven*: they are inferred from "these bags were selected for this truck, the truck was scanned and the count matched". Stages 2 and 3 already work exactly this way. A swap of two bags between two trucks, or a bag that fell off and was replaced by a wrong one, would pass the count — but the stage-6 airline-tag list against the manifest still catches it, and the fallback scan resolves it on the spot. If a stricter audit is ever wanted, the per-bag scan can stay as an **opt-in per airline** (see decision 3).

## 3. Time saved (an estimate, not a measurement)

Assumption: **4 s per handheld scan including handling a bag** (a camera scan is slower). Scans removed = 2 per bag.

| Flight size (bags) | Scanning today in stages 4 + 5 | After | Saved |
|---|---|---|---|
| 100 | ~13 min | < 1 min | ~13 min |
| 300 | ~40 min | < 1 min | ~40 min |
| 600 | ~80 min | < 1 min | ~80 min |

The 2-hour warehouse window and the 2-hour airport run are where this lands; 40 min of a 120 min window is the difference between amber and red for a mid-size flight. Replace the estimate with real numbers after the first live shift: every scan already carries a timestamp (`ScanEvent`), so the per-stage durations are queryable.

## 4. Work needed

| Area | Change |
|---|---|
| `warehouseService` | new `scanAirportTruck(tripId, scan)` (`WAREHOUSE_AIRPORT_TRUCK_QR`) + `loadBagsOntoTruck(tripId, bagIds, counted)` (count match, bulk `advanceBag` with `countMatch`); `scanBagToAirportTruck` stays only as the mismatch fallback |
| `airportService` | `scanTruckAtAirport(tripId, scan)` (`AIRPORT_TRUCK_QR`) + `completeOffload(tripId, counted)`; `scanBagAtAirport` becomes the fallback for the missing bags |
| `transportService` | `loadStop` accepts an optional truck scan (`COLLECTION_TRUCK_QR`); not mandatory in the first version |
| UI | Warehouse **Loading**: truck scan → tick/select bags → type count → Load. Airport **Offload**: truck scan → type count → Receive; "Find the difference" list on mismatch. Transport → **Trucks**: **Print QR** per truck (uses the vendored `qrcode.min.js`) so every truck has a label to scan |
| Constants | three new scan steps in the scan vocabulary; the two old per-bag steps are kept for the fallback and for old records |
| Tests | rewrite the ~21 assertions that count per-bag scans (`warehouseService` 8, `airportService` 11, `departure-line` 2) to "1 truck scan + count match, 0 bag scans on the happy path, bag scans only on a mismatch"; add: wrong truck QR refused, count short/over raises the exception and blocks, fallback scan clears it, double-submit |
| Docs | `CLAUDE.md` scan-points section, `testing-guide`, role guides + PDFs |

No change to bag statuses, RBAC presets or the data model beyond `trip.counted` fields; legacy scans stay readable.

## 5. Order of work
1. **Truck QR labels** (Transport → Trucks → Print QR) — nothing else works on a real truck without a label.
2. **Warehouse loading** (biggest saving: stage 4).
3. **Airport offload** (stage 5).
4. **Pickup truck scan** (stage 2, optional, small).
5. Tests, docs, PDFs, then a timing check on the demo data.

Size: about 3–4 days including tests and docs; stages 4 and 5 are the bulk. Risk: medium — it rewrites two live scan flows that have unit and end-to-end tests pinning the old behaviour.

## 6. Decisions needed
1. **Mismatch policy.** Block the stage until the difference is resolved by scanning only the missing bags (recommended, matches stage 5 today) — or allow it to continue with a High exception raised?
2. **Truck scan at the pickup building (stage 2).** Include now, or leave the typed count only?
3. **Strict mode.** Keep the per-bag scan at stages 4 and 5 as an optional per-airline switch, or remove it completely?
4. **Counting.** Typed count (recommended) or a "confirm N" button?
