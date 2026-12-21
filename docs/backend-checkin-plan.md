# Backend → Check-in: managing every residence check-in, most urgent flight first

> **Status: Phases 1 and 2 are built** (the owner accepted the recommendations in §8). Phases 3 and 4 are not, except
> that the measured visit time already replaces the 30 minutes once a day has 10 finished visits.
>
> Three details settled while building:
> * A traveler with **no visit yet** counts as a visit left, so a flight whose travelers are still unverified is ranked
>   and timed too. The Check-in Staff home shows the same numbers and can therefore skip one (P1, P3).
> * **Coming up** is decided before **At risk**: a large flight days away does not outrank one being collected now.
> * A flight stays **Overdue** at the top, past its cut-off too, until its bags are handed over or Ops closes or
>   cancels it.

**In one line:** Backend gets its own **Check-in** section: a list of flights in priority order, and inside each
flight every traveler's visit, what is blocking it, and the one action that unblocks it.

The Check-in Staff app stays the tool used *at the door*. This section is the control desk behind it.

---

## 1 · Why it is needed

Backend starts every check-in (verifying a traveler opens the visit and tags the bags) and then loses sight of it.
What the desk needs is spread over other screens, or is not shown to Backend at all:

| The desk needs to know | Today |
| --- | --- |
| Which flight's check-ins to push first | Only in the Check-in Staff app |
| Who is still to be visited, on the way, absent, done | Only in the Check-in Staff app and Ops |
| Who has no visit yet, and why | Data collection, row by row |
| Bags at the door waiting for a tag (extra, damaged, none issued) | Tags, not in flight order |
| Boarding passes to verify before the visit | Boarding pass, not in flight order |
| Which flight will run out of time | Nowhere |

### Four gaps in today's rules (checked in the code)

The first three would make a priority list wrong, so they come first (Phase 1).

1. **A flight past its cut-off drops to the bottom.** Tested with the sample data: seven hours on, SV 1821 still has
   3 visits to do but goes from P1 to last place (P99), because the forecast only ranks future cut-offs.
2. **Nothing shows that collection has closed.** Between cut-off − 4 h and cut-off, the flight is still P1 and looks
   normal, although a missed visit can no longer be repeated.
3. **Priority can rest on a guess.** Imported flights get a provisional cut-off 24 h ahead. That is only written in a
   notification, so no screen can tell it from a real one.
4. **Assigning a collector has no effect.** A visit stores a collector, but every Check-in account for the area sees
   and can start it anyway. (Harmless today, with one Check-in account.)

---

## 2 · The priority rule

One rule, in one shared function, used by this section **and** the Check-in Staff home, so the two can never disagree.

**Step 1 — put each flight in a band:**

| Band | Meaning | Rule |
| --- | --- | --- |
| **Overdue** (red) | Visits left, collection closed | now ≥ cut-off − 4 h |
| **At risk** (amber) | Will not finish at the current pace | time needed > time left (below) |
| **Open** (blue) | Collection is running, on schedule | from cut-off − 12 h |
| **Coming up** (grey) | Collection has not started | before cut-off − 12 h |
| **Done** (green) | Every visit handed over or closed | sinks to the bottom |

Cancelled and closed flights are not listed.

**Step 2 — order inside a band:** earliest cut-off, then most visits left, then flight code.

**Step 3 — number them** P1, P2, P3… from the top. A flight with unfinished visits always has a number. It never
drops out because its cut-off has passed.

**Time needed** = visits left × minutes per visit ÷ active collectors for those areas.
**Time left** = (cut-off − 4 h) − now.

* Minutes per visit starts as a setting of **30 minutes**. This is an assumption, not a measurement. Once a day has 10
  or more finished visits, use their real median (route start → handed to Transport).
* A collector shared by two flights is counted for the more urgent flight first, so the second is not shown as safe
  when nobody is free to work on it.

**Provisional cut-offs** get a flag on the flight (set by the import, cleared when Ops saves a cut-off) and a
**Provisional cut-off** chip. The flight is still ranked, and the desk is asked to get the real time from Ops.

---

## 3 · The screens

New menu item **Check-in** in Backend, after Data collection. Its badge counts travelers who need the desk now.

### 3.1 Flights — `#/checkin`

```
Check-in                                     Flight priority · updated 14:05

┌ DO THIS NEXT ───────────────────────────────────────────────────────────┐
│ SV 1821: 2 travelers are stopped waiting for a tag     [ Open SV 1821 ] │
└─────────────────────────────────────────────────────────────────────────┘

[ All flights ▾ ]  [ All areas ▾ ]  [ All airlines ▾ ]

P1  SV 1821  JED → CGK                              ● AT RISK
    Collection closes in 1 h 40 min · needs about 3 h with 1 collector
    12 travelers   5 to visit · 1 on the way · 1 absent · 5 done
    Needs you: 2 tags · 1 boarding pass                          [ Open ]

P2  GA 981   JED → CGK                              ● OPEN
    Collection closes in 6 h 10 min · Provisional cut-off
    8 travelers    8 to visit                                    [ Open ]
```

### 3.2 One flight — `#/checkin/f/:id`

The header repeats the band, countdown and counts. Travelers are then grouped by **what they need**, not by raw status.
Empty groups are hidden.

| Group | Who is in it | Main action |
| --- | --- | --- |
| **1 · Needs Backend** | Something only the desk can clear (table in §4) | The fix itself |
| **2 · Absent** | Traveler not at home | **Visit again** (while collection is open) |
| **3 · In progress** | On the way, arrived, checked in but not handed over | None: watch, with time since the last step |
| **4 · To visit** | Ready, waiting for a collector | **Move up** / **Assign** (Phase 3) |
| **5 · Not ready** | No visit yet: unverified, mismatch, no address area | Opens the Data collection row |
| **6 · Done** | Handed to Transport | Collapsed |

Each row shows the traveler, building and flat, area, bags (tagged / total), boarding pass, collector, and how long
it has been in this state.

### 3.3 One traveler — a side panel

A read-only timeline (verified → visit opened → route started → arrived → identity → count → weights → tags →
receipt → handed over) with times and names, the bags with tag and weight, open exceptions, and the receipt.
The ⋯ menu holds the less common actions.

---

## 4 · Every check-in workflow, and who acts

| Workflow | What the desk sees | What the desk does | Reuses |
| --- | --- | --- | --- |
| Traveler not verified | Not ready | Match & verify, or fix | `matchAndVerify`, `fixMismatch` |
| Verified, but no visit | Needs Backend, with the reason | Link area, or **Arrange collection** | `mapResidence`, `openMissingCollections` |
| Airline gave no tag | Needs Backend | Issue tag(s) | `waitingForTag`, `tagVerifiedTraveler` |
| Extra bag at the door | Needs Backend, **collector waiting** | Issue tag(s) | `extraBagRequests`, `issueExtraBagTags` |
| Damaged tag | Needs Backend, **collector waiting** | Void & replace | `voidAndReplace` |
| Boarding pass flagged or unverified | Needs Backend | Verify or fix | `verifyBoardingPass`, `fixBoardingPass` |
| Traveler absent | Absent | **Visit again** | `revisitAssignment` (permission change, §5) |
| Absent, collection closed | Overdue | **Tell Ops** | `notify` |
| Identity fails 3 times | In progress, red | Check the three sources; Ops resolves it | Traveler details |
| Collector stuck (no step for 45 min) | In progress, amber | Call the collector or traveler | New, display only |
| Over the airline's limit | In progress, note | None: the bags stay with the traveler | Existing exception |
| Checked in, truck not there | In progress, "waiting for truck" | None: Transport's stop is already **Ready** | `pickupStops` |
| Cut-off moved | The flight re-ranks at once | None | `updateFlight` |
| Flight cancelled | Leaves the list | None: visits are already called off | `cancelFlight` |

**"Collector waiting" always comes first.** Someone is standing at the traveler's door until the desk acts, so these
top the *Needs Backend* group and feed "Do this next", whatever the flight's position inside its band.

---

## 5 · What each role may do

| Action | Backend | Check-in | Ops |
| --- | --- | --- | --- |
| See all visits, all areas | **New screen** | Own areas | Yes, as today |
| Arrange a visit, issue or replace tags | Yes, as today | No | No |
| Put an absent traveler back on the list | **New** | Yes, as today | No |
| Move a visit up, assign a collector | **New (Phase 3)** | No | No |
| Identity, count, weights, scan, complete, hand over | **No** | Yes, as today | No |
| Resolve an exception | No | No | Yes, as today |
| Change a cut-off | No, asks Ops | No | Yes, as today |

* **Backend never performs a check-in.** A bag's tag is still scanned once, at the residence, by Check-in Staff.
* Backend must **not** get `assignment:update`: that would open every door-side step. It gets a narrow
  `assignment:manage` instead, checked by the new actions only.
* No new bag status, visit status or exception type.

---

## 6 · How it is built

* **`shared/services/checkinDeskService.js`** (new): `deskFlights`, `deskFlight`, `deskTraveler`, `deskSummary`. All
  read-only, and built from `checkinService`, `tagService` and `collectionDataService` rather than re-counting.
* **`shared/time/window.js`**: one new pure function for the bands and order (§2). The 24 h forecast used by Ops,
  Transport, Warehouse, Airport and the wall board is **not** changed.
* **`backend-team/js/views/checkin.js`** and **`checkinFlight.js`** (new), using the shared "Do this next" card, tiles,
  action bar and ⋯ menu.
* **Tags, Boarding pass and Data collection stay as they are.** The same buttons are offered here in flight order and
  call the same functions. The Tags page in particular keeps its pinned layout.
* **Supabase:** no new table. New fields (`cut_off_provisional`, later `desk_rank`) live inside the existing records.

---

## 7 · Phases

Each phase ships by itself, with `npm run check` and the browser tests passing.

| Phase | What you get | Done when |
| --- | --- | --- |
| **1 · Correct priority** | Bands, order, provisional flag. The Check-in Staff home uses them too | An overdue flight with visits left is P1, not last; a provisional cut-off is marked and clears when Ops saves; both apps list the same order |
| **2 · Check-in section** | Flights list, flight page, traveler panel, menu badge. All *Needs Backend* fixes, **Visit again**, **Tell Ops** | Every row of §4 can be seen and handled without leaving the section; a test proves Backend is refused every door-side step |
| **3 · Steering the collectors** | **Move up** and **Assign**. A collector sees their own visits first, then unassigned ones | Moving a visit changes the order in the Check-in app; needs more than one Check-in account to be useful |
| **4 · Reporting** | Per flight: median visit time, absences, repeat visits, minutes a collector waited for the desk. CSV | The real median replaces the 30-minute assumption |

**Recommended first delivery: Phases 1 and 2 together.** Phase 2 on today's ordering would hide overdue flights.

**Main risks**

* *Wrong "At risk" flags* while 30 minutes is still a guess. The card always shows the working ("needs about 3 h with
  1 collector"), so the desk can judge.
* *Two people on one visit.* The desk can only move visits that have not started; once a collector is on the way, the
  door-side app owns it.
* *Changed order for Check-in Staff.* Phase 1 changes their home order on purpose. The flight-first layout stays.

**Tests to add:** each band and its edges (exactly cut-off − 12 h, − 4 h and cut-off); the seven-hour case from §1; a
shared collector across two flights; every §4 row landing in its group; permission refusals; one browser run from an
extra bag at the door to the desk issuing the tag.

---

## 8 · Decisions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | May Backend put an absent traveler back on the list, or only Check-in and the traveler? | Yes, Backend may |
| 2 | Is 30 minutes per visit a fair starting figure? | Use your own figure if you have one |
| 3 | Will there be more than one Check-in account? | If not, skip Phase 3 for now |
| 4 | Should Backend also change cut-offs? | No, Ops keeps it: one owner for the time everything depends on |
