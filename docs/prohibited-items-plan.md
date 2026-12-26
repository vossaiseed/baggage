# Prohibited items found at screening

> **Status: all three phases are built**, with the recommended answers in §9.
> **Before it goes live:** run `docs/supabase-schema.sql` in Supabase first (§7); Phases 2 and 3 need no new SQL. **Still needed from the owner:** questions 6 and 7.
> What was built differently from the plan is in §10.

**In one line:** when screening finds a prohibited item, the Warehouse Manager records it against the bag's airline
tag, and the app refuses to put that bag on the airport truck until every item is removed and the bag is screened again.

```
Received at Warehouse → screening ─┬─ clear ───────────────────────────────────────→ Screened → airport truck
                                   └─ problem → SET ASIDE → record items → remove → screen again ─┘
```

---

## 1 · What happens today

| Gap found in the code | Effect |
| --- | --- |
| Screening has one answer: **Mark screened** | A bag with a problem can only be left unticked, and nobody knows why it is waiting |
| No record of an item exists in the departure apps | Nothing shows what was taken, from which bag, by whom, or where it is now |
| A bag left unticked looks the same as one not yet screened | The next person can tick it, and it goes on the truck with the item inside |
| **Select all** ticks every bag of the flight | It would include a bag that has a problem |
| No exception type for prohibited items | Ops cannot be told about a dangerous item |

The arrival side of the Airport app has a simple version of this. It has its own data and stays unchanged.

---

## 2 · The work, step by step

All of it is done by the **Warehouse Manager** on the Screening page.

| Step | What the person does | What the app does |
| --- | --- | --- |
| 1 · Set aside | Finds the bag by its tag number and taps **Problem found** on its row, or taps **Record prohibited item** on Monitor or Screening, scans the bag's tag and records the first item (§12) | Moves the bag to a **Set aside** list. It can no longer be ticked as screened |
| 2 · Record | Scans the bag's tag if this check has no scan yet (§12), then adds each item: type, description, quantity | Saves one record per item with the airline tag, traveler, flight, person and time |
| 3 · Remove | For each item, taps **Removed** and says where it went (§3) | The item shows as removed. The page shows "1 of 2 items removed" |
| 4 · Screen again | Closes the bag, checks the airline tag is still on it, passes it through again | **Clear bag** works only when every item is removed |
| 5 · Clear | Taps **Clear bag** | The bag becomes `Screened` and appears on Loading. The traveler is told what was removed |

If the bag is opened and nothing is found, **Nothing found** closes the check with a short note.
If the second screening shows another item, it is added to the same check and steps 2–4 are repeated.

### Example

| Time | What happens |
| --- | --- |
| 14:00 | Screening starts for 20 bags of SV 123 |
| 14:12 | Bag `0651234567` shows a problem → **Set aside**. The other 19 carry on |
| 14:15 | Recorded: *Power bank × 1* and *Gas lighter × 2* |
| 14:20 | Power bank → kept in store, box A-14. Lighters → destroyed |
| 14:24 | Screened again, **Clear bag** → `Screened` |
| 14:30 | 20 bags are loaded onto the airport truck |

If the bag is not ready when the truck must go, the truck leaves with 19 and the bag takes the next one (§5).

---

## 3 · What is recorded

**One record per kind of item**, numbered `PRH-000001`:

| Field | Example | Filled by |
| --- | --- | --- |
| **Airline tag** | `0651234567` | App, from the bag. Kept as it was, even if the tag is replaced later |
| Bag, traveler, flight, warehouse | Traveler and SV 123 | App |
| Item type | Power bank | Person, from the list |
| Description | "Black, 20,000 mAh" | Person. Required for *Other* and for dangerous items |
| Quantity | 1 | Person. Starts empty |
| Found by, found at | Warehouse Manager, 14:15 | App |
| **Where it went** | Kept in store, box A-14 | Person, when removing |
| **Witness** | Omar Saleh | Person, when removing. Required: a second member of staff, never the person recording it |
| **Photos** | Up to 3 | Person: with **Add item**, or **Add photo** on the record later, also after removal. Optional |
| Removed by, removed at | Warehouse Manager, 14:20 | App |

**Where it went** is one of these, and each asks for its own proof:

| Choice | Must also record |
| --- | --- |
| Kept in store | Box or shelf number |
| Given to the traveler | Name of the person who took it, ID checked |
| Destroyed | Short note |
| Handed to the authorities | Officer's name and reference number |

A photo is shrunk on the device to a small JPEG (about 60 KB at most) before it is saved, so the records stay light enough to sync.
It is evidence: it is never removed, and the CSV counts the photos but never carries them.

A saved record is **never deleted or silently changed**. A mistake is marked *Recorded by mistake* with a reason and
stays in the list. Every step is also written to the audit trail.

### Starting list of item types

| Normal | Dangerous (tells Ops at once) |
| --- | --- |
| Power bank or loose battery · Lighter or matches · Aerosol or gas can · Sharp object · Liquid (for example Zamzam water) · Other | Fuel or flammable liquid · Weapon · Explosive or firework · Suspected drugs |

This is only a starting point. **The owner should check it against each airline's and the airport's rules**, because
the app will not know which rule applies.

---

## 4 · The rules that keep the bag off the truck

A bag is **blocked** while its check is open **or** any of its items is not removed. The rule sits in the one function
that moves every bag (`advanceBag`), so no screen can go around it:

| Attempt | Result |
| --- | --- |
| Tick the bag and tap **Mark screened** | Skipped, with the reason. The other bags are screened |
| **Select all** | Does not include set-aside bags |
| **Clear bag** with one item not removed | Refused, and the item is named |
| Load the bag onto the airport truck | Refused |
| A problem is noticed after the bag was marked `Screened`, before loading | **Problem found** also works from Loading. The status stays `Screened`, but the bag leaves the list to load until it is cleared |

**The 13 statuses stay as they are** (Phase 3 adds one side status, `Refused at Screening`); *Set aside* is worked out from the open check.

**The tag is scanned before the first item is recorded** (changed at the owner's request, §12). If it cannot be read, the
person types the tag number, or its last 4 digits, and picks the bag from the matches. The app shows the full number and the traveler's
name to compare with the bag.

---

## 5 · Special cases

| Case | What happens |
| --- | --- |
| **Dangerous item** | The app shows "Dangerous item. Do not handle it yourself." Ops gets an alert (no exception). The Warehouse Manager calls the authorities, marks it *Handed to the authorities* and clears the bag without waiting for Ops (owner's request) |
| **The truck is about to leave** | Loading shows "1 bag set aside, not on this truck". The truck may leave without it. The bag needs a later truck, and Transport is told when it is cleared |
| **Little time left** | The Set aside list shows the time left until the last truck must leave (cut-off − 2 h). At 30 min left, Ops is told once |
| **The bag cannot travel at all** | ⋯ → **Refuse bag**, with a reason and where it is kept. It becomes `Refused at Screening`, which counts as accounted for. Then it goes to the traveler (ID, signature) or to the authorities (officer, reference) |
| **Flight cancelled meanwhile** | The bag goes to Holding as usual. The check stays open, so if it is rebooked it must still be cleared first |
| **Tag damaged while opening the bag** | Backend → Tags → *Damaged tag* as today. The item record keeps the old number, and searching either number finds it |
| **Two bags of one traveler** | Each bag has its own check. One can travel while the other waits |
| **Two people on two devices** | Items are separate records, so both people's items are kept. If one clears the bag while the other adds an item, the bag is blocked again until it is loaded. After loading, the truck's load cannot be closed and the truck cannot leave until the bag is cleared, and Ops gets a High exception |

---

## 6 · Screens

| Where | What is added |
| --- | --- |
| **Warehouse → Screening** | Tag search box. **Problem found** on each row (icon only on a phone). **Record prohibited item** in the header (also on Monitor). A **Set aside (n)** section on top: tag, traveler, items, "1 of 2 removed", time left |
| **Set-aside bag page** (new) | The bag's details, its items, **Add item**, **Removed** on each item. One main button that follows the work: *Add item* → *Remove items* → *Clear bag* |
| **Warehouse → Loading** | One line naming the bags set aside for these flights |
| **Warehouse → Prohibited items** (new menu item) | All records. Search by airline tag or traveler; filter by flight, type and *Kept in store*. **Give back** for stored items. **Download CSV** |
| **Ops → Exceptions / Reports** | Dangerous items. Bags checked, items by type, average time set aside, CSV |
| **Backend → traveler details** | The traveler's items, read only, to answer phone calls |
| **Traveler app** | A message when the bag is cleared, and the removed items on the bag. Not shown while the check is open |

---

## 7 · How it is stored, and who may do what

* **Items:** a new shared table `prohibited_items` (`state.prohibitedItems`), one row per record.
* **The check:** a field on the bag, `security_check` (opened by and at, closed by and at, result, note).
* **Service:** a new `shared/services/securityCheckService.js` is the only place that writes either of them.
* **Time to screen:** a set-aside bag must be left out of the measured screening time, or one slow bag would make every
  later airport truck look late. The airport truck's plan also stops waiting for it.

> **Important order.** The database refuses a **whole save** when it contains a table it does not know. So the new SQL
> must be run in Supabase **before** the new website goes live. Otherwise, the first recorded item stops that device from
> sharing anything, not only the item.

| Role | Record, remove, clear | See records |
| --- | --- | --- |
| Warehouse Manager | Yes, own warehouse | Own warehouse |
| Ops Manager | No. Works off the exceptions | All |
| Backend | No | All |
| Traveler | No | Own bags, after clearing |
| Everyone else | No | No |

**No photos in the first version.** Saved data is held in each browser and can be read by anyone who has the site
(demo security). Photos of a traveler's belongings need proper private storage first.

---

## 8 · Build phases

| Phase | What is built | Done when |
| --- | --- | --- |
| **1 · Record and block** | Service, table and SQL, the block in `advanceBag`, Set aside list, bag page, Loading line, dangerous-item exception, screening-time fix | A bag with an item cannot reach the truck by any route until every item is removed and it is cleared |
| **2 · Records** | Prohibited items page, search by tag, give back, CSV, Ops report, Backend view, traveler message | Anyone allowed can type a tag number and see what was taken and where it is |
| **3 · Hard cases** | Bag refused, 30-minute warning, item types edited by the Admin | A bag that may not travel is accounted for, and its flight can close |

**Tests:** every row of §4 and §5; that a set-aside bag is refused by each loading function, not only hidden on screen;
that no role except the Warehouse Manager can clear a bag; that `scanScope.test.js` still passes unchanged; two devices
adding items at once; and one browser run of the example in §2. The two testing guides and the role guide are updated.

---

## 9 · Decisions for the owner

| # | Question | Recommended |
| --- | --- | --- |
| 1 | How is the bag found at screening? | **Scan its tag** (the owner's answer, §12). First built as typing or picking the number, which stays as the fallback |
| 2 | Must Ops approve before a bag is cleared? | **No** for normal items, because it would hold up the truck. Dangerous items: also **no** (changed at the owner's request). Ops is alerted and sees the record on its read-only **Prohibited items** page |
| 3 | Is a second person (witness) needed when a bag is opened? | **Optional name box** when the bag is cleared. **Required when an item is removed** (records upgrade, Phase 1, §11) |
| 4 | Weigh the bag again after removal? | **Optional.** The bag only gets lighter, so it stays within the limit |
| 5 | Tell the traveler? | **Yes, once, when the bag is cleared.** For dangerous items, Ops decides |
| 6 | How long are stored items kept, and who gives them back? | **Your rule is needed.** The app will show how long each item has been stored and delete nothing |
| 7 | Is the item list in §3 right? | **Your check is needed**, with each airline's rules |

Phase 1 can start with the recommended answers. Question 7 should be answered before real use, and question 6 before Phase 2.

---

## 10 · What was built differently

* **Dangerous items can only be *Handed to the authorities*.** The other three choices are not offered for them.
* **Nothing waits for Ops** (changed later, owner's request). A dangerous item or a refused bag raises no exception: Ops gets an alert and a read-only **Prohibited items** page (`operations-manager/js/views/items.js`). An old open `Prohibited Item` exception does not block closure.
* **Two new confirmations when clearing:** the bag is closed with its tag still on it, and it passed screening again.
* **An uncleared bag that is already on the truck** (two devices crossed) stops the truck.
* **The new weight is saved on the check only.** The bag's check-in weight stays as it was.
* **Transport's Dispatch page** says how many bags are set aside, and no longer counts them as waiting for a truck.
* **Phase 2, until question 6 is answered:** the Warehouse Manager gives items back (name and ID check), the page shows how long each has been stored,
  and nothing leaves the store by itself.
* **The traveler also gets a message when an item is given back**, naming who took it, so a wrong hand-over is noticed.
* **The traveler is never told about a dangerous item by the app.** Ops decides what to say.
* **The traveler message says nothing when nothing was found.**
* **Phase 3, refused bags:** the refusal raises a **Medium** exception, so it does not stop the flight from closing; a dangerous item's own High
  exception still does. Backend is told so that the airline does not expect the tag. The traveler's other bags carry on.
* **A refusal over a dangerous item is not shown to the traveler**, not even as a status. Ops decides what to say.
* **A refused bag comes off a truck that has not left.** If the load was closed and is now empty, it is opened again.
* **The 30-minute warning is sent by the Warehouse app**, so it needs that app open somewhere. The Ops home page works it out by itself and needs nothing.
  A moved cut-off is a new deadline and warns again.
* **The Admin adds, hides and marks types as dangerous, but never renames or deletes one.** The four dangerous starting types and *Other* are fixed:
  without them a weapon would be recorded as something else, and Ops would not hear of it.

---

## 11 · Records upgrade, Phase 1: item photo and witness (built)

* **Photo.** **Add item** has an optional photo box, which opens the camera on a phone. Each record also has **Add photo**
  (Screening page and Prohibited items page), up to **3 photos**, also after the item was removed, never on a record marked as a mistake.
  `securityCheckService.addItemPhoto` checks it is an image and small enough (`MAX_PHOTO_CHARS`); `shared/ui/itemPhotos.js`
  shrinks it on the device (longest side 960 px, JPEG) and shows small pictures that open larger on a click.
  The hint in the dialog says: do not touch a dangerous item, photograph it where it lies.
* **Witness.** **Removed** now asks for a witness: the name of a second member of staff who saw it. Required for every
  choice, and refused when it is the person recording it (name or staff number). Saved as `witness` on the record and in the audit trail.
* **Where it shows:** the bag's page, Prohibited items, Backend → Traveler details, and the CSV (`witness`, `photos` = how many).
  The traveler is shown nothing new.
* **No new table:** both are fields of the `prohibited_items` row, so no SQL has to be run.
* Next (not built): Phase 2, a screening record for clean bags (machine or lane) and the weight before and after;
  Phase 3, a printed item receipt and the storage time limit.


---

## 12 · Scan the bag first, and what Ops sees (built, owner's request)

**Scan, then record.** **Record prohibited item** opens **Scan the bag**: handheld or camera. Only an accepted scan opens
the item form, with the bag's tag, traveler and flight on top. **Add item** on a bag's own page asks for the same scan once
per check, and accepts only that bag. Later items of the same check need no new scan; a new check does.

| Scan | Result |
| --- | --- |
| A bag received or screened in my warehouse | The item form opens |
| Not a 10-digit tag, a voided tag, or a tag no bag has | Refused, with the reason |
| Another warehouse's bag, a cancelled flight's, one already loaded or not here yet | Refused, with the reason |
| A different bag from the one that is open | Refused, naming both |
| **The tag cannot be scanned** | Found by its number, last 4 digits or the traveler's name. Logged as *typed, not scanned* |

**What is kept.** Each scan, accepted or refused, is a ScanEvent with step `WAREHOUSE_SECURITY_TAG` (`scanBagForCheck`).
The scan moves no bag and does not set it aside; saving the item does. Each item keeps a copy: `bag_scan` = when, who, how.
No new table, so no SQL has to be run.

**What Ops sees**, on **Prohibited items** (read only):

* **Bags scanned at screening:** every scan, with tag, traveler, flight, time, person and method, and what came of it:
  the items recorded, *No item recorded*, or why it was not accepted.
* **Items recorded:** also how the bag was identified and how the case ended: not cleared yet, cleared (when, by whom),
  or refused (why, where the bag is).
* **A message for every item**, not only a dangerous one, which opens this page. The CSV has the scan's time, method and person.

Nothing waits for Ops: this raises no exception and blocks no flight. It is the only bag-tag scan outside Check-in;
`scanScope.test.js` allows it in this one service and this one dialog.
