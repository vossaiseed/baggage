# Check-in Staff → one arrival for everyone at the same address

> **Status: all three phases are built** (the owner accepted the recommendations in §7).
>
> **Phase 3 as built.** One stop and one typed count per building, for all flights in it. If only part of the group is
> ready, the truck loads that part; when more bags come before it leaves, the same stop is counted again for the new
> bags only. When it leaves, Ops is told once per building what stayed, and the building goes back on Dispatch for
> the next truck. Absent or cancelled travelers do not hold a building open. Trips already on the road when this was
> released keep their old stops.
>
> As built, the group actions live in `shared/services/addressVisitService.js` and the matching rule in
> `shared/address.js`. Time per visit now ends when check-in is **completed**, not at the hand-over, because one
> hand-over can cover many travelers.

**In one line:** travelers of the same flight at the same address become **one stop**. The collector taps *Start
route* once and *Arrived* once for all of them, then checks each person's identity and bags as today.

---

## 1 · The problem

Every traveler has their own visit, so the collector repeats the same confirmations for people in the same hotel.
Tested in the code with 10 travelers of SV 1821 in one hotel:

| What happens today | Result for 10 travelers at one address |
| --- | --- |
| Start route, then Arrived | 20 confirmations, plus opening and leaving each traveler's page |
| "Your collector is on the way" SMS | 10 messages, even when all 10 share the group leader's phone |
| Truck pickup | 10 separate stops for the Transport Manager, each with its own typed count |

### Why the app cannot see it is one place

* Each traveler gets their **own address record**. Two people in one hotel never share one.
* The hotel's name can be typed differently: `Al-Safwa Hotel`, `Al Safwa Hotel`, `AL-SAFWA HOTEL`.
* **Map positions cannot be used to match.** Imported addresses get the centre point of their collection area, so
  every hotel in Aziziyah has the same position.

---

## 2 · The rule: what counts as one stop

Travelers are one stop when **all** of these are the same:

1. **Flight**
2. **Collection area**
3. **Building and district**, ignoring capitals, spaces, hyphens and other punctuation

**The flat or room number is ignored.** Different rooms in one hotel are still one arrival. Street is ignored too, as
it is often empty or typed differently.

* **Different spelling is not guessed.** `Al-Safwa Hotel` and `Al-Safwah Hotel` stay separate. Joining two real
  buildings by mistake would record an arrival that never happened; missing a match only costs an extra tap.
* **No building name, no group.** That traveler stays a single visit.
* **The same airline, other flight.** The collector is at that address for them as well, so they are offered in the
  same window under their own flight heading, but **not ticked**. Their cut-off is different, and the most urgent
  flight should be finished first.

It is worked out from the saved addresses each time. No new record, status or database table.

---

## 3 · What is done once, and what stays per person

| Step | Today | Planned | Why |
| --- | --- | --- | --- |
| Start route | Per person | **Once per address** | One journey |
| Arrived, capture location | Per person | **Once per address** | One place, one location reading |
| Passport and photo | Per person | Per person | It proves who the bags belong to |
| Count, weigh, scan tags | Per person | Per person | Each bag is tied to its owner |
| Complete check-in, receipt | Per person | Per person | The receipt is personal |
| Hand to Transport | Per person | **Once per address** (Phase 2) | One pile, one truck |
| Not at residence | Per person | Per person | Some are in, some are out |

**A group confirmation never confirms a person.** It says only "the collector is at this address".

---

## 4 · The screens

### 4.1 Flight page: travelers grouped by address

```
‹ Assignments
P1  SV 1821  JED → CGK                                    ● OPEN

┌ 1 · Al-Safwa Hotel, Aziziyah ────────────────────────────────┐
│ 10 travelers · 20 bags                                       │
│ [ Start route for 10 ]                      [ Maps ]         │
│   Siti Rahmah    flat 412    2 bags    tags ready            │
│   Ahmad Yusuf    flat 413    2 bags    tags ready            │
│   … 8 more                                                   │
└──────────────────────────────────────────────────────────────┘
2 · Dar Al-Eiman Building 3 …          (one traveler: as today)
```

The group's button follows the stop: **Start route for 10**, then **Arrived: confirm 10**, then
**Next traveler: Siti Rahmah**.

### 4.2 The confirmation window

```
Arrived at Al-Safwa Hotel?
Your location is captured once and saved for everyone ticked.

SV 1821                                      [ Untick all ]
 ☑ Siti Rahmah     flat 412
 ☑ Ahmad Yusuf     flat 413
 ☑ Omar Said       flat 415    Not verified by Backend yet
Also here on Saudia
SV 1830 · cut-off 22:10
 ☐ Hana Idris      flat 420

[ Confirm arrival for 3 ]                          [ Cancel ]
```

* The list is always shown before saving, because an arrival cannot be undone.
* A traveler whose route was not started is included. The same tap records both steps, so nobody has to go back.
* An unverified traveler can be ticked, as today. Their check-in still stops at identity, and Backend sees
  **Collector waiting** at once.
* An absent traveler is not ticked in. **Visit again** puts them back first.

### 4.3 One traveler's page

*Start route* and *Arrived* there open the same window when others share the address. After a traveler is finished,
**Next traveler at this address** replaces going back to the list.

---

## 5 · Side effects to handle in the same phase

The new Backend desk measures time per visit, so arriving for 10 people at once would mislead it.

| Effect | Without a fix | Fix |
| --- | --- | --- |
| **Time per visit** | All 10 clocks start together. Tested: 10 visits of 10 minutes measure as **55 minutes** each, and flights turn *At risk* for no reason | Measure from the collector's **previous** hand-over, or the route start if later |
| **"No step for 45 min"** | The 5th person in the queue looks stuck while the collector works on the 4th | Use the collector's latest step anywhere at that address |
| **"Collector waiting"** | Everyone in the building is marked as waiting at the door | Whoever is being checked in now comes first, then the rest of the address |
| **SMS** | 10 identical messages to one shared phone | One message per phone number. Each traveler's app still gets its own notice |
| **Two collectors, one hotel** | Both could confirm the same people | Checked again when saving: anyone already moved is skipped and named ("9 confirmed, 1 already done by Omar") |

---

## 6 · How it is built, in phases

* **`addressKey(residence)`** (new, one shared function): the rule in §2. Used by every screen, so they cannot differ.
* **`startRouteAtAddress` / `arriveAtAddress`** in `checkinService.js`: take the ticked visits, check **each** one, and
  call today's `startRoute` and `markArrived`. Every traveler keeps their own times, location and history entry.
* **Permissions:** unchanged (`assignment:update`, own area only). Backend still cannot do any of it.

| Phase | What you get | Done when |
| --- | --- | --- |
| **1 · One arrival** | Flight page by address, Start route and Arrived in bulk, *Next traveler*, all the fixes in §5 | 10 travelers in one hotel need 2 confirmations, not 20; the time-per-visit test gives 10 minutes, not 55 |
| **2 · One hand-over** | **Hand 20 bags to Transport** for everyone checked in at the address | Unfinished travelers are named and left out, and can be handed over later |
| **3 · One truck stop** | The Transport Manager sees one stop per building and types **one** count | 10 travelers make 1 stop, not 10. A wrong count still loads nothing |

**Recommended first delivery: Phases 1 and 2.** They stay inside the Check-in app. Phase 3 changes how trips and
stops are saved, so it should ship and be tested separately.

**Tests to add**
* Matching: capitals, hyphens and spaces join; another building, district, area or an empty name does not.
* Another flight on the same airline is offered but never ticked by itself.
* Bulk arrival never sets identity, a bag count, a weight or a scan.
* Mixed groups: one absent, one unverified, one already done by someone else.
* Every fix in §5, and one browser run with several travelers in one hotel, on a phone-sized screen.

---

## 7 · Decisions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | You wrote both "same flight" and "same airline". Should another flight of the same airline be confirmed together? | Offer it, but do not tick it |
| 2 | Should different rooms in one building be one arrival? | Yes |
| 3 | May the passport check also be done in bulk? | No. It is the only proof of whose bags they are |
| 4 | Build Phases 1 and 2 first, and the truck stop later? | Yes |
