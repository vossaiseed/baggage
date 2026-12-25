# Trucks that arrive on time: 10–15 minutes before loading, and before screening

> **Status: all four phases are built** (both trucks on time, the right truck suggested, real times measured and reported). The recommended
> answers in §8 were used. **Still needed from the owner: the real drive times** (question 5); until an area has 10 trips in 24 hours it uses 25 min.
> What was built differently from the plan is in §9.

**In one line:** the app works out when each building's bags will be ready, takes off the drive and 15 minutes, and
tells the Transport Manager **when to send each truck**. It does the same for the airport truck and screening.

| Truck | Must arrive | So it must leave |
| --- | --- | --- |
| **Collection truck** | 10–15 min before the bags at the building are ready to load | ready time − 15 min − drive to the building |
| **Airport truck** | 10–15 min before screening starts | screening start − 15 min − drive to the warehouse |

---

## 1 · What happens today

The Transport Manager can already send a truck to a building early, but has to guess when.

| Gap found in the code | Effect |
| --- | --- |
| No drive time is stored anywhere | The app cannot say when to send a truck, or when it will arrive |
| Nobody records that a truck **reached** a building | A late or early truck is never noticed |
| Dispatch says *Verified*, *Checking in* or *Ready*, never a time | *Ready* is too late: the bags then wait for the whole drive |
| Screening has no start time. Only *Screened* is saved | Nothing to aim the airport truck at |
| **The airport truck is refused until bags are received at the warehouse** (tested: `NOTHING_TO_LOAD`) | It can never be there before screening when the drive is longer than the unloading |
| **While one airport truck drives to the airport, a second is refused** (tested: `ALREADY_DISPATCHED`) | The next load can wait for the whole drive, planned at 2 hours |
| A collection truck shows *Available* when it reaches the warehouse, still full | It could be sent out again before it is unloaded |
| Truck size is ignored (tested: 2 bags accepted on a 1-bag truck), and a building can have only one truck at a time | A big hotel group can be sent a truck that is too small |

---

## 2 · The collection truck

### 2.1 When will the building be ready?

*Ready* means the last checked-in bags are handed over and loading can start. The app already knows most of this:

| Where the collector is | Ready time |
| --- | --- |
| At the building | last finished traveler + travelers left × minutes per traveler |
| On the way | their arrival time + travelers × minutes per traveler |
| Not started yet | the same sum after the visits before it. Shown as **estimate** |
| Everything handed over | now |

*Minutes per traveler* is the number Backend → Check-in already uses: 30 at first, then measured from real visits.
It is worked out again after every finished, absent or added traveler, so the time to send moves with the real work.

### 2.2 Example: one hotel, 10 travelers, 20 bags, 25 minutes' drive

| Time | What happens |
| --- | --- |
| 10:00 | The collector arrives. 10 travelers × 10 min → ready at **11:40** |
| **11:00–11:05** | **Send the truck now** (11:40 − 15 − 25 = 11:00) |
| 11:25–11:30 | The truck arrives, 10–15 min early |
| 11:40 | Hand-over, one count, loading starts |
| 11:55 | The truck leaves with 20 bags |

If check-in runs slowly and at 10:50 ready has moved to 11:50, the time to send moves to 11:10 by itself.

### 2.3 One truck, several buildings

* Buildings are visited in the order they become ready, not only by distance.
* The **first** building decides when the truck leaves.
* For each next building: arrival = the previous building's ready time + loading + the drive between them.
* If that makes bags wait more than 15 minutes at a building, the app advises a second truck.

### 2.4 When the drive is longer than the visit

One traveler takes 30 minutes; the drive may take 40. The truck must then leave **before the collector arrives**. The
app uses the estimate and says **Get a truck ready**, then **Send now** when the collector starts the route.

---

## 3 · The airport truck

**Screening starts** = collection truck reaches the warehouse + unloading. The example continues:

| Time | What happens |
| --- | --- |
| 11:55 | The collection truck leaves the hotel, 25 min to the warehouse |
| **11:55–12:00** | **Send the airport truck now** (12:30 − 15 − 20 min drive to the warehouse = 11:55) |
| 12:15–12:20 | The airport truck arrives at the screening area |
| 12:20 | The collection truck arrives and is received, 10 min |
| 12:30 | **Screening starts** |
| 12:50 | 20 bags screened. Loading starts |
| 13:05 | The airport truck is sealed and leaves |

What has to change:

1. **Allow the airport truck while the bags are still on the road**, not only once they are received.
2. **Allow the next airport truck once the first has left** the warehouse.
3. **Add a "Start screening" button** for the Warehouse Manager, so the real start is saved.
4. **Several collection trucks, one airport truck:** aim at the first load's screening. If the loads together are
   bigger than the truck, the app says a second truck is needed.

**The cost:** the airport truck stands still while the bags are screened: 35 minutes from arrival to loading here,
about 95 minutes for 80 bags at 1 minute each. Arriving 10–15 minutes before screening **ends** would avoid most of
that. You asked for *before screening*, so that is the plan. See decision 1.

---

## 4 · What the Transport Manager sees

Dispatch is sorted by **when to send**, then by the earliest cut-off:

```
SEND NOW      Al-Safwa Hotel, Aziziyah       20 bags   SV 1821
              Ready 11:40 · drive 25 min · send 11:00–11:05
              Suggested: TRK-002 (80 bags) · Hamza Qureshi        [ Send truck ]

GET READY     Dar Al-Eiman 3, Al-Awali        4 bags   SV 1821
              Ready about 12:20 (estimate) · send at 11:35

LATER         Aziziyah Plaza                  2 bags   PK 760
              The collector has not started
```

| Label | Means |
| --- | --- |
| **Later** | More than 15 min before the time to send |
| **Get ready** | 15 min or less before it |
| **Send now** | Inside the 5-minute window |
| **Late** | The window has passed. Shows how long the bags will wait |

* **The app suggests, the Manager sends.** One tap confirms the suggested truck and driver, or another is chosen.
* **The suggestion** is a truck that is free, big enough and back at base in time. If there is none it says so:
  "No truck free at 11:00. TRK-001 is back about 11:20."
* **On the trip:** a new **Truck arrived** button per building, tapped by the Transport Manager when the driver calls.
  (Drivers have no login.)
* **Check-in Staff** see "Truck arrives about 11:25". **The Warehouse** sees when each truck is due.
* **Early:** "Loading starts in about 12 min". **Late:** the collector and the Transport Manager are told.

---

## 5 · Times to fill in once

| Setting | Start value (please correct) | Where |
| --- | --- | --- |
| Drive between the warehouse and the area | 25 min | per area, Ops → Areas |
| Drive between two buildings in one area | 10 min | per area, Ops → Areas |
| Drive from the truck base to the warehouse | 20 min (0 if trucks park there) | per warehouse |
| Loading a truck | 5 min + 30 seconds per bag | one setting |
| Receiving at the warehouse | 10 min | one setting |
| Screening | 1 min per bag | one setting |
| Arrive early by | 10–15 min | one setting |

The start values are guesses. After 10 real trips to an area the app uses the measured middle value instead, as it
already does for visits. Hajj traffic changes by the hour, so only the last 24 hours count, and the Manager can add
"traffic: +15 min" to an area.

---

## 6 · Rules that keep it correct

* **The cut-off wins.** If a building will be ready after collection closes (cut-off − 4 h), it is red whatever the
  truck does. The airport truck must leave by cut-off − 2 h.
* **Part of a group is late:** the truck is timed for the whole building. If waiting would miss the cut-off, the app
  says "take what is ready"; the rest goes on the next truck, as today.
* **A traveler is absent or cancelled:** the ready time moves earlier, and Transport is told if the truck should
  already have left.
* **A truck is free only when it is unloaded and back.** After the airport run, the return drive is added.
* **Bigger than the truck:** a building with more bags than the truck holds is offered two trucks, each with its own
  count.
* **Nothing is sent by itself.** An automatic truck to a wrong address costs more than one tap.

**A limit to know:** this is a website without a server of its own. The times update on every open screen, but it
cannot ring a phone where the app is closed. The Transport Manager keeps Dispatch open.

---

## 7 · Building it in steps

| Phase | What you get | Done when |
| --- | --- | --- |
| **1 · Collection truck on time** | Settings, ready time per building, *Send now* list, *Truck arrived*, "truck arrives about" for Check-in | The example in §2.2 gives 11:00–11:05, and it moves when check-in is slower or someone is absent |
| **2 · Airport truck on time** | The changes in §3, *Start screening*, times due for the Warehouse | The airport truck can be sent at 11:55 in §3, and a second one while the first is driving |
| **3 · The right truck** | Suggested truck and driver, size check, two trucks for a big building, several buildings in order | No suggestion is too small, or a truck still full or on the road |
| **4 · Learning** | Measured drive, loading and screening times; report: on time, early, late, minutes waited | After 10 trips the measured time replaces the setting |

**Recommended first delivery: Phases 1 and 2.** They answer both of your questions. Phase 3 matters as soon as groups
get bigger than one truck.

**Not changed:** the 13 bag statuses, who may do what, one scan per bag, the typed count. No new database table.

**Tests to add:** both examples to the minute · collector early, late, not started · absent and late-added travelers ·
two buildings on one truck · drive longer than the visit · no truck free · group bigger than the truck · ready after the
cut-off · two airport trucks one after the other · one browser run from *Send now* to *Truck arrived*.

---

## 8 · Decisions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | Airport truck: 10–15 min before screening **starts**, or before it **ends**? | **Starts**, as you wrote. If trucks are scarce, choose *ends*; it is one setting |
| 2 | Should the app send trucks by itself? | No. It suggests, the Manager taps once |
| 3 | Where do free trucks wait: at the warehouse or somewhere else? | At the warehouse. The airport truck then needs no drive to get there |
| 4 | Who taps *Truck arrived*? | The Transport Manager at first; **changed at the owner's request: the Check-in Staff at the building confirm it by scanning the truck's QR** (`confirmTruckArrival`) |
| 5 | What are the real drive times for Aziziyah, Al-Awali and Shisha? | Needed from you. 25 min is only a guess |

---

## 9 · Built differently from the plan

| Plan | As built |
| --- | --- |
| *Late* = the 5-minute window has passed | *Late* = a truck leaving now arrives **after** the bags are ready, so they will wait. Between the two it still says *Send now* |
| An estimate can say *Send now* | It never does. Until the collector sets off, a building goes no further than *Get ready* |
| Base → warehouse drive, per warehouse | One setting for all, 0 min: free trucks wait at the warehouse (`truckTiming.baseToWarehouseMinutes` in `shared/config.js`) |
| "Traffic: +15 min" button | Ops raises the area's own drive time (Ops → Areas → Edit) |
| The return drive is added before a truck is free | Built: 120 min back from the airport (`truckTiming.airportDriveMinutes`). Such a truck is not suggested, but the Manager may still choose it; the list says when it is back. A truck whose bags have not been received at the warehouse cannot be sent at all |
| "TRK-001 is back about 11:20" | "No truck left for 11:00: TRK-001 is free about 11:20". The time also covers a truck that is needed first for a more urgent building |
| Two trucks for a big building | Each truck takes the travelers who fit, whole travelers only, and the trip screen names them. The Manager sends the trucks one after the other |
| Several buildings on one truck | They must fit together. A single building may be bigger than the truck |
| A second truck is advised after 15 minutes' wait | The wait is compared with a truck sent straight to that building, so bags already waiting do not always trigger it |
| Late truck: the collector and Transport are told | The time on their screens moves by itself. A message goes out when the truck is sent and when it arrives |
| Measured times replace the setting | As planned (10 trips, last 24 hours, the middle value). A number Ops enters counts at once and is replaced only by 10 **newer** trips, so raising it in heavy traffic still works |
| Measured: drive, loading, screening | Also the drive between buildings, the drive to the airport and receiving. A trip with a swapped truck or driver, and two buttons tapped within 2 minutes, are not counted as a drive |
| Report: on time, early, late | On time = up to 15 minutes before the bags are ready (airport truck: before screening starts). Early = more than that. Late = the bags waited. No **Truck arrived** tap = "Not recorded" |
