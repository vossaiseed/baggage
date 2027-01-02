# Operations Manager: airlines, and their travelers' status

Status: **plan only, nothing built.** Based on the code as it is now, including the uncommitted change that makes Nusuk
optional.

**In one line:** a new Ops page, **Travelers**, lists every airline; opening an airline shows its flights, and opening a
flight shows its travelers, each with one clear status.

```
Airline  →  Flight  →  Traveler  →  Traveler details
Saudia      SV 1821     Ahmed Ali    bags, tags, visit, address, airline data
```

The flight level is there because one airline has several flights, and a traveler's status only makes sense against that
flight's cut-off.

---

## 1 · What Ops can see today

| Screen | Shows | What is missing |
|---|---|---|
| Flights | One card per flight, with bag counts | No travelers |
| Flights → **Bags & details** | One row per **bag**, with the traveler's name | A traveler with no bags yet does not appear at all |
| Areas → **Data collection** | Numbers per airline, for one area | No names, and no total per airline |
| Exceptions | Problems only | Travelers without a problem |

So Ops cannot answer "how are Saudia's travelers doing?" or "where is this traveler now?". Backend has a traveler list,
but it only covers the data check.

## 2 · The current workflow, and the status Ops will see

The workflow does not change. Every traveler is in exactly **one** of these stages, so the numbers always add up to the
number of travelers.

| Workflow step today | Who does it | Stage on the page | The line under it, for example |
|---|---|---|---|
| Flight schedule uploaded | Ops | *(the flight appears)* | "Passenger list not received yet" |
| Passenger list imported, checked against the Hajj Mission list (and Nusuk, if it has them) | Airline, Backend | **1 · Data check** | "Waiting for the Hajj Mission list" |
| Traveler verified; the visit and bags are created; the airline's tags arrive | Backend, Airline | **2 · To collect** | "Waiting for a collector" · "Waiting for airline tags" |
| Collector travels, checks ID, gives the boarding pass, tags and weighs | Check-in | **2 · To collect** | "Collector on the way" · "Collector at the door" |
| Bags checked in, truck, warehouse, screening, airport truck | Check-in, Transport, Warehouse | **3 · On the way** | "At the warehouse · 1 of 2 screened" |
| Received at the airport, signed for by SGS | Airport | **4 · At the airport** | "Handed to the airport authority" |
| Loaded | Backend | **5 · On the aircraft** | "2 of 2 bags loaded" |
| Flight cancelled, or every bag returned or refused | Ops, Warehouse | **Stopped** | "Flight cancelled · 2 bags held" |

Rules behind the stage:

* **The slowest bag decides.** One bag at the airport and one at the warehouse means *On the way*. The traveler's own app
  already works this way.
* A bag left with the traveler is not counted. A returned or refused bag does not hold back the others.
* Once bags have been collected, the traveler never goes back to *To collect*, even if they are rebooked and need a new tag.
* The stage is worked out each time the page is drawn and never saved, so it cannot become out of date.

### Needs attention

This is a separate red or amber mark beside the stage. It always says **what is wrong** and **who must act**.

| Reason | Who acts |
|---|---|
| Airline, Hajj Mission or Nusuk details do not match · data rejected | Backend |
| Flight is not in the schedule | **Ops** |
| Still not verified when collection opens (cut-off − 12 h) | Backend |
| Verified, but no visit can be opened (the page gives the reason) | Backend |
| Airline tags or boarding pass missing after the 48 h deadline | Airline |
| Boarding pass does not match | Backend |
| Traveler absent | Backend, or **Ops** once collection has closed |
| Not collected, and collection has closed (cut-off − 4 h) | **Ops** |
| Bag set aside or refused at screening | Warehouse |
| Bag missing at the airport, or not taken by SGS | Airport |
| Bag held or rebooked and waiting for a new flight or tag | **Ops** / Backend |
| Any other open exception for this traveler | **Ops** |

If there are several, the most serious is shown with "+1 more". Normal waiting is not a problem and gets no mark. The
time-based reasons are not used while a flight's cut-off is only provisional.

## 3 · The page

A new menu item, **Travelers**, second after Flights. Example with made-up numbers:

```
Travelers                                            [Search name, passport, tag…]
Every airline, its flights and where each traveler is

[28 All] [13 Data check] [4 To collect] [8 On the way] [2 At the airport] [1 On the aircraft] [2 Needs attention]

▼ SV · Saudia          2 flights · 18 travelers                        2 need attention
  Allowed: 2 bags + 2 extra, 23 kg each
  3 data check · 4 to collect · 8 on the way · 2 at the airport · 1 on the aircraft

   ▼ SV 1821 · 20 May    10 travelers    cut-off 20 May, 21:00    Boarding passes 10/10 · Tags 20/20
     Traveler                        Status                                        Bags
     Ahmed Ali     passport A123…    On the way                                    2
                                     At the warehouse · 1 of 2 screened
                                     ⚠ Bag set aside at screening. Warehouse acts
     Fatima Noor   passport B456…    At the airport                                2
                                     Received at the airport
     …

   ▶ SV 1944 · 21 May    8 travelers     cut-off 21 May, 02:00    Boarding passes 8/8 · Tags 14/16

▶ GA · Garuda          1 flight · 10 travelers        10 data check
▶ PK · PIA             1 flight · passenger list not received yet
```

**How it behaves**

* **Airlines start closed**, so the first view is short. A search or a tile opens the airlines and flights that match.
* **The tiles are filters.** *Needs attention* shows only those travelers, still under their airline and flight.
* **Search** finds name, passport, Nusuk ID, booking reference and bag tag, ignoring spaces and capitals.
* **Order:** the earliest cut-off first, for airlines and flights. Travelers who need attention come first, then by name.
* Closed and cancelled flights sit under **Finished flights (n)**, closed.
* An airline with a flight but no passengers is still listed. Today's airline grouping leaves it out, because it is built
  from travelers only.
* Travelers with no flight appear under their airline as **No flight yet**. Those with no airline come last.
* On a phone, each traveler is a small card instead of a table row.

**Traveler details** open in a side panel when a traveler is tapped:

1. Status, and what needs attention, at the top
2. Flight and airline: cut-off, seat, boarding pass, bags allowed
3. Bags: tag, weight, exact status
4. Progress: each step with its time and who did it
5. Address, phone and collection area
6. Airline data beside Hajj Mission and Nusuk data, with differences marked
7. Prohibited items and open exceptions, if any

**The page is read only.** The one button is a link to where the work is done, when it is Ops' own work, such as **Open
exception** or **Open flight**. Backend's work stays with Backend.

Each flight card on the Flights page also gets **Travelers** in its ⋯ menu, which opens this page at that flight.

## 4 · How it is built

| Part | Change |
|---|---|
| `shared/services/travelerStatusService.js` (new) | `airlineBoard` (airlines → flights → travelers, with counts), `travelerStatus` (the one rule for stage and attention), `travelerStatusDetail`. Read only |
| `operations-manager/js/views/travelers.js` (new) | The page |
| `operations-manager/js/app.js` | The menu item and the routes `/travelers`, `/travelers/f/:flightId`, `/travelers/t/:travelerId` |
| `shared/ui/travelerDetails.js` (new) | Backend's details panel, moved here from `backend-team/js/views/collection.js` so both apps use one |
| `shared/ui/flightGroups.js` (moved) | The fold and search helpers, now in `backend-team/js/`. The old file stays as a one-line re-export |
| `checkinDeskService` | Its list of visit steps becomes a helper both services can use. Backend's screen does not change |

**Existing rules are reused, not copied**, so two screens cannot disagree:

| Needed | Comes from |
|---|---|
| Traveler, airline, flight, data check | `collectionDataService.collectionRows` |
| Boarding passes and tags received / expected, and the deadline | `airlineDocsService.docsRow` |
| Bags that count | `countedBags` |
| Set aside at screening | `isSetAside` |
| Collection open or closed | `windowFor`, `collectionOpen` |

**No new permission and no SQL.** Ops may already read travelers, visits, bags, tags and airline documents. Ops must
**not** be given Backend's `assignment:manage` to reuse its check-in screen; that would also let Ops change visits.

**Speed.** I timed the existing traveler list on this computer: about 40 ms for 500 travelers and 180 ms for 2,000. So the
page builds the list once per redraw, looks bags up by traveler instead of searching all of them, and draws only open
flights, 50 travelers at a time with **Show more**. Target: under 300 ms for the whole calculation at 2,000 travelers.

**Live updates.** The page follows the existing 15-second refresh and sync. Open airlines, the search text and the
filter are kept on a redraw.

## 5 · Phases

| Phase | What you get | Done when |
|---|---|---|
| **1 · The page** | Airlines → flights → travelers, stages, needs attention, tiles, search | Ops can find any traveler and see their status in two taps or one search |
| **2 · Traveler details** | The side panel, the link from Flights, the links to exceptions | Every attention reason leads to its details |
| **3 · Extras** | CSV download of what is shown; guides and `CLAUDE.md` updated | The download matches the screen |

**Before Phase 1:** commit the Nusuk change that is in the working folder now. It edits the same files
(`collectionDataService.js`, Backend's `collection.js`), and this plan relies on it. All checks pass with it
(`npm run check`: 831 tests). The browser tests were not run for this plan.

**Tests**

* Every workflow step gives the expected stage; one test walks a traveler from import to aircraft.
* Every attention reason appears, names the right role and disappears when fixed.
* Stage counts add up for each flight, each airline and the whole page.
* Special cases: no bags, a bag left behind, one bag refused, cancelled flight, rebooked with all or some bags, the same
  flight number on two dates, unknown airline, no flight.
* Calling the service changes nothing, and roles without permission are refused.
* Browser, desktop and phone: open airline → flight → traveler; search; filter; no errors. The menu tests pass with the
  extra item. On a phone, *Prohibited items* moves into **More**.

## 6 · Good to know

* **Numbers can differ slightly from the flight manifest.** The manifest leaves out rejected travelers. This page shows
  them, because Ops needs to know about them.
* **A traveler rebooked with only some bags** stays on the old flight, as today. The details panel shows each bag's own
  flight.

## 7 · Questions for the owner

1. **A separate page, or on the Flights home page?** Suggested: a separate **Travelers** page. The home page already shows
   flights by urgency, and the two lists together would be hard to read.
2. **Read only, or should Ops be able to act here?** Suggested: read only, with links.
3. **Show full passport and phone numbers?** Suggested: yes. Ops already prints the manifest with passport numbers, and
   needs the phone number when a traveler is absent.
