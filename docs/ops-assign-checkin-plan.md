# Operations Manager: assign Check-in Staff to a residence

Status: **all three phases built (2 January 2027)** with the recommended answers of §9. §1 describes the app as it was
before Phase 1.

**In one line:** Ops opens a flight, sees its residences (buildings), and chooses which Check-in Staff member goes to each
one. That person gets a message and sees the residence first on their list; nobody else can start it by mistake.

---

## 1 · How it works today

| Step | What happens now | Where in the code |
|---|---|---|
| Backend verifies a traveler | A visit is created and the app saves a Check-in Staff name on it **by itself**: whoever in that area has the fewest visits | `travelerService.openCollection` |
| Check-in Staff open their list | They see **every** visit in their area. The saved name is not shown and not used | `checkinService.listAssignments` |
| Someone taps **Start route** | Their name replaces the saved one | `checkinService.startRoute` |
| Ops → Areas → Collections | Shows traveler, flight, bags and status. No staff name, no buttons | `operations-manager/js/views/areas.js` |
| Ops → Staff | Ops can give a person an **area**, but not a residence | `staffService.moveArea` |

Tested with two Check-in accounts in one area:

* both saw the same two visits;
* a visit saved for CHK-001 was started by CHK-002 with no warning;
* changing the saved name did not change the truck plan.

So today **nobody decides who goes where**. Two people can set off for the same hotel, and another hotel can be left with
nobody, until one of them taps Start.

### Two things in the way

1. **Only one Check-in account may be active** (CHK-001, all areas). This was set up for testing. With one person there is
   nobody to choose between, so it has to change for Check-in Staff (§6).
2. **The saved name is a guess.** Ops' choice needs its own field, or the app could not tell a decision from a guess.

## 2 · What "a residence" means here

Every traveler has their own address record, even when 40 people stay in one hotel. So Ops assigns a **building**, for
**one flight**: one choice covers everyone on that flight in that building. The app already groups people this way for
Check-in Staff, trucks and the team schedule, and the same rule (`addressKey`) is used here.

* A traveler with no building name is a residence of their own.
* A large hotel can be shared: Ops unticks some travelers and gives them to a second person.
* The same hotel for another flight is a separate choice, because the two may be days apart.

## 3 · The Ops page

Opened from a flight's ⋯ menu → **Assign check-in staff**, and from a button on **Areas**. No new menu item. Example with
made-up numbers:

```
Assign check-in staff                      Flight [ SV 1821 · 20 May v ]
Collection open 14:00 to 22:00             Area   [ All areas v ]

 2 residences not assigned     5 assigned     1 finished

 [x] Residence             Travelers  Bags  Check-in staff         Progress
 [x] Hilton, Aziziyah          12      24   Not assigned           12 to visit
 [x] Al Noor, Aziziyah          4       8   Not assigned            4 to visit
 [ ] Emaar, Shisha              9      18   Yusuf                   2 at the door, 7 to visit

 [ Assign 2 residences ]
```

**Assign** opens a side panel listing the people who can work there, so Ops can share the work fairly:

```
 Who goes to Hilton and Al Noor?
 ( ) Omar    All areas    6 visits left · about 3 h
 (o) Yusuf   Aziziyah     2 visits left · about 1 h
 ( ) Bilal   Shisha       cannot be chosen: works in Shisha
 Travelers: 16 of 16 ticked  (change)
 [ Assign to Yusuf ]
```

* **Visits left** counts all of that person's flights. The time uses the visit length the app already measures.
* If the work does not fit before collection closes, the panel says so. It is a warning, not a block.
* The row's ⋯ menu has **Change person** and **Remove assignment**.
* On the Flights page, "Do this next" shows "SV 1821: 2 residences not assigned" once collection has opened. It appears
  only when there are two or more active Check-in accounts.

## 4 · What Check-in Staff see

| Residence | On their list | Can they start it? |
|---|---|---|
| Assigned to me | First, marked **Assigned to you** | Yes |
| Not assigned | Next, under **Not assigned** | Yes, as today |
| Assigned to someone else | Last, folded, under **Other staff**, with the name | No: "Assigned to Yusuf. Ask Operations to change it." |

* The residence or route order they already choose still applies inside each group.
* The numbers on the home page count my visits and the unassigned ones, so a person's "to collect" is their own work.
* **One message per tap by Ops**, not one per traveler: "2 residences assigned to you: Hilton, Al Noor (SV 1821)". It opens
  the flight. The person who loses a residence gets a message too.

## 5 · Rules

| Case | What happens |
|---|---|
| Visit not started (to visit, or to visit again) | Ops can assign, change or remove freely |
| Person is **on the way** | Ops can change it with a reason. The visit goes back to "to visit"; both people and the traveler are told |
| Person is **at the door**, or later | Cannot be changed. If a phone breaks, a colleague in that area can open and finish the visit, as today |
| Traveler absent, then visited again | Keeps the same person |
| Another traveler is verified later, same flight and building | Joins the same person automatically. If the building is shared by several people, the traveler shows as **Not assigned** |
| Person is disabled or moved to another area | Their residences count as **Not assigned**, also the ones they were on the way to. At the door, the page says they cannot finish and a colleague can. Before saving, Ops sees "Yusuf still has 3 residences to visit" |
| Flight cancelled | Its visits are cancelled, as today, and leave the page |
| Flight's collection time has closed | Assigning still works, so a late visit can be given to someone; the page shows it as late |
| A group tap in one hotel | Takes only the travelers this person may start; the others are skipped and named |
| Two devices at once | If someone without signal started a visit just before Ops gave it to another person, **whoever started it keeps it**. Ops sees "Started by Omar, assigned to Yusuf" |

Assigning never changes a bag, an identity check, a count or a scan. It only decides who goes.

## 6 · More than one Check-in account

* The one-account rule stays for every other role. A new setting, `severalAccountsFor: ['checkin']`, lets Check-in have more.
  It is read in the two places that enforce the rule: `staffService` and `shared/seed/validate.js`.
* Ops then adds people in **Staff → New account**, which already asks for an area. No new screen is needed.
* A fresh start still has only CHK-001, working all areas.
* With a single Check-in account everything keeps working as today.

## 7 · How it is built

| Part | Change |
|---|---|
| Saved on each visit | `assigned_staff_id`, `assigned_by`, `assigned_at`. The existing `check_in_staff_id` keeps its meaning: who actually did the visit. No new table and **no SQL to run** |
| New `shared/services/checkinAssignService.js` | The only place these fields change. Reads: `residenceBoard`, `staffLoad`, `assignedTo`. Writes: `assignResidences`, `unassignResidences`. Everything is checked before anything is saved, and each change is in the audit log |
| Permission | New `assignment:assign`, **Ops only**. Ops does not get `assignment:update`, which opens every step at the door |
| `checkinService` | `startRoute` refuses a visit assigned to someone else; lists carry whose it is. The area rule in `rbac.js` is **not** changed |
| `addressVisitService` | Group start and arrive skip visits assigned to someone else. Arriving can also start a visit, so it needs the same check |
| `travelerService.openCollection` | A new visit takes over the person already assigned to that flight and building |
| `truckTimingService` | Uses the assigned person when it works out when bags will be ready, instead of whoever is free first |
| `collectionPriority` (`shared/time/window.js`) | Shares assigned visits to their own person, so "At risk" is right when one person has too much |
| Backend → Check-in | Shows the assigned name, read only |
| Team schedule (paper) | Prints the assigned name under **Staff names**; left empty when nobody is assigned |

**Found on the way:** in the Check-in app, "mark all as read" only clears messages sent to the whole role, not messages
sent to one person. Assignment messages are personal, so this is fixed in Phase 1.

**This replaces** the "Assign a collector" half of Phase 3 in `backend-checkin-plan.md`, where Backend would have done it.
One owner avoids two people giving different orders.

## 8 · Phases

| Phase | What you get | Done when |
|---|---|---|
| **1 · Assign** | Several Check-in accounts; the Ops page; assign, change and remove before the visit starts; messages; the Check-in list in three groups; the start check | Ops gives Hilton to Yusuf; Yusuf sees it first, Omar cannot start it, and a traveler verified later joins Yusuf |
| **2 · Changes during the day** | Change a person who is on the way; the warning when disabling or moving someone; "Do this next"; the two-device case | A person on the way can be replaced with a reason, and no residence is left with a disabled person unnoticed |
| **3 · Planning and papers** | Truck times and "At risk" use the assigned person; names in Backend → Check-in and on the team schedule | Giving one person too many visits turns the flight **At risk**, and the truck time moves |

**How Phase 3 counts.** A visit Ops gave to someone takes only that person's time, even when a colleague is free; the
other visits are shared out as before. A building is ready when the last person there is done. Visits at the same door
that belong to a colleague who has not set off keep the time an estimate, so the truck never reads *Send now* too early.
With nothing assigned, or one Check-in account, every time and word is as it was.

### Tests

* **Unit:** each row of §5; Ops allowed and every other role refused; no bag, count or scan changes; one message per tap;
  existing visits without the new fields behave as today; one Check-in account behaves as today.
* **Browser:** Ops assigns, then Yusuf and Omar sign in and see the right lists, on desktop and phone.
* **Existing tests to update:** the single-account tests, which today expect one Check-in account at most.
* **Guides:** the Ops and Check-in parts of both role guides, then `npm run guides:pdf`.

### Risks

* *Ops forgets to assign.* Unassigned residences stay open to everyone in the area, so no traveler is missed.
* *The assigned person cannot go.* Ops changes the person; until then nobody else can start that visit. This is the cost
  of a firm rule (question 2).
* *Building names spelled differently* show as two residences. Ops can tick both.

## 9 · Questions for the owner

| # | Question | Recommended |
|---|---|---|
| 1 | May there be several active Check-in accounts? | **Yes.** Without this there is nobody to choose between |
| 2 | May another person start a residence that is assigned to someone else? | **No**, only Ops can change it. The softer choice is a warning they can pass |
| 3 | Must every residence be assigned before anyone can start? | **No.** Unassigned ones stay open to the whole area |
| 4 | Is one choice for the whole building on one flight, or per traveler? | **Whole building**, with the option to untick travelers in a large hotel |
| 5 | Should the app assign people by itself? | **No.** It shows each person's work left, and Ops decides |
| 6 | Should Backend be able to assign too? | **No**, Backend only sees the name |
