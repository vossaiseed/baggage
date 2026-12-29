# Check-in at the door: ID → boarding pass → tags with weights

> **Status: built, all three phases**, with the recommended answers to the questions in section 7. The owner's three
> steps for the Check-in Staff at the residence.

**In one line:** the door becomes three steps in a fixed order — **scan the traveler's ID**, **give the boarding pass**,
**tag and weigh each bag** — and the number of tags follows the number of bags the traveler really brings.

## 1 · What the owner asked for

1. Scan the traveler's **ID** (called "visit ID"; see question Q1).
2. **Attach the boarding pass**: the airline's pre-printed pass, handed to the traveler.
3. **Attach the tags with the weights**: one tag and one weight per bag. If the airline's pack holds more tags than
   the traveler has bags, only as many tags as bags are used.

## 2 · How the door works today

After **Arrived**, the screen shows six cards, worked top to bottom:

| # | Card | What the staff do |
|---|---|---|
| 1 | Confirm identity | tick the photo box, scan the Nusuk ID card (or type it) |
| 2 | Bag count | type how many bags the traveler brings |
| 3 | Weigh all bags | type every weight, then **Save weights** |
| 4 | Attach & scan tags | scan every tag, one after the other |
| 5 | Boarding pass | scan the pass, give it to the traveler |
| 6 | Count match | **Complete check-in** |

Problems with this order:
* The boarding pass comes **last**, but the traveler has it in their hand from the first minute. It is easy to forget,
  and the staff walk back to it.
* Weights and tags are **two passes over the same bags**: weigh all of them, then go round again with the scanner.
  The staff hold one bag at a time, so they want to weigh it and tag it at once.
* When the traveler brings **fewer bags** than the airline allowed, the left-over pre-printed tags simply disappear
  from the screen. Nobody is told to give them back, and nothing records them.

## 3 · The new door

```
┌─ 1 · ID ──────────────────────────────┐   ┌─ 2 · Boarding pass ─────────────────┐
│ ☑ Photo matches the traveler           │ → │ Scan the airline's boarding pass     │
│ [ Scan the Nusuk ID card ]             │   │ ✓ BP1821601 given to Layla Haddad    │
│   Manual entry: type 2400000001        │   └──────────────────────────────────────┘
└────────────────────────────────────────┘                     ↓
┌─ 3 · Bags: tag and weigh each one ─────────────────────────────────────────────┐
│ How many bags?  [ 2 ]   (the airline allows 2 + 2 extra)                         │
│                                                                                  │
│  Bag 1   Tag ✓ 0651000013   Weight [ 19.5 ] kg   ✓ meets the airline (max 23)   │
│  Bag 2   Tag  [scan now]    Weight [      ] kg                                  │
│                                                                                  │
│ Unused tags from the pack: none                                                  │
└──────────────────────────────────────────────────────────────────────────────────┘
                     [ Complete check-in ]   (says what is still missing)
```

### Step 1 · Scan the ID
Exactly as built: tick **Photo matches the traveler**, scan the **Nusuk ID card**, or tap **Manual entry** and type
the 10-digit number. Three wrong IDs raise a High Data Mismatch. A traveler with no Nusuk ID types the last 4
passport characters. Not verified by Backend → **Call supervisor** and stop.

### Step 2 · Give the boarding pass
Moves up from step 5 to step 2. The staff take the traveler's pass from the airline's pack, scan it (or type its
number) and hand it over. Another traveler's pass is refused. If the airline gave no pass for this traveler, the
card says so, and step 3 opens anyway.

**The order is enforced:** the bag step does not open until the pass is handed over, or there is none (see Q3).

### Step 3 · Tag and weigh each bag
One card replaces three (count, weigh, scan):
1. **How many bags?** The box starts empty, as today, and the same rules apply: fewer than allowed is normal; extra
   bags within the airline's extra limit get rows marked **Waiting for a tag from Backend**, and Backend is asked;
   beyond the limit, they stay with the traveler.
2. The card shows **one row per bag** and no more. Each row holds the tag and the weight together:
   * the scanner fills the **first row without a tag**. Tapping a row's **Scan** makes that row the next one;
   * after a tag is accepted, the cursor jumps to **that row's weight box**. Typing the weight and pressing Enter
     saves it, and the scanner is ready for the next bag;
   * each row says ✓ or ✗ against the airline's maximum, and an over-weight row says **Repack**, as today.
3. **Unused tags from the pack.** If the airline packed more tags than the traveler has bags, the card lists the
   left-over tag numbers: *"Give these 2 tags back to Backend: 0651000024, 0651000035."* They are marked **Unused**
   (a new tag state), so they can never be scanned onto another bag by mistake. A re-count that brings a bag back
   makes its tag usable again.

### Finish
**Complete check-in** is the one main button. While it cannot run, it says why: "Bag 2 has no weight", "Boarding
pass not given". Then the receipt and **Hand bags to Transport**, as today.

## 4 · What changes in the code

| Where | Change |
|---|---|
| `checkin-staff/js/views/assignment.js` | New order of the cards: ID → boarding pass → bags. The count, weigh and scan cards merge into one **Bags** card with one row per bag (tag + weight). The scanner aims at a row; a scan moves the focus to that row's weight box; Enter saves that one weight. The boarding pass is scanned on its own card (no dialog needed any more, because the tag scanner only appears in step 3) |
| `shared/services/checkinService.js` | `checkBagCount`, `recordWeights`, `scanTag` refuse while a boarding pass is still to be given (`BOARDING_PASS_FIRST`). `recordWeights` already accepts one bag at a time. `checkBagCount` marks the tags of bags not presented **Unused**, and gives them back when a re-count restores the bag |
| `shared/constants.js` | Tag state **Unused** in `BAG_TAG_STATUSES` |
| `shared/tags/validateLpn.js` | An Unused tag is refused at the scan: "This tag was left unused at <name>'s visit. Give it back to Backend" |
| `backend-team/js/views/tags.js` | A list **Unused tags to give back** (tag, traveler, flight, collector) and **Mark returned**, shown only when there are any |
| `shared/services/checkinDeskService.js` | The visit timeline in the new order: Identity → Boarding pass → Bags counted → Tagged and weighed |
| Address stops, truck confirm, hand-over | unchanged |

**Unchanged on purpose:** the tag is still scanned **once**, only at the door; the 13 bag statuses; who sets what;
the Count match rule (declared = weighed = tagged, pass given); the Backend desk; the truck and warehouse steps.

## 5 · Phases

| Phase | What | Size |
|---|---|---|
| **1** | The new order and the one Bags card (tag + weight per row), the enforced order in the service | most of the work |
| **2** | Unused tags: the new state, the scan refusal, the list on Backend → Tags | small |
| **3** | Tests, the three guides and their PDFs, CLAUDE.md. The `airline-docs` test data gets two more travelers: one bringing **1** bag (an unused tag) and one bringing **3** (an extra bag that waits for Backend) | small |

## 6 · Tests

* Unit: the order is refused out of step; one row saves one weight; fewer bags → their tags Unused; a re-count gives
  them back; an Unused tag is refused at the scan; Tariq (no pass) is not held.
* Browser: the whole door with the keyboard only (scan → weight → Enter → next scan), on a phone-sized screen too;
  the Unused tags list on the door and on Backend → Tags.
* Every test helper that walks a check-in already gives the boarding pass right after the ID, so the enforced order
  does not break them.

## 7 · Questions for the owner

| # | Question | Recommended |
|---|---|---|
| Q1 | "Visit ID" — is it the **Nusuk ID card** (what is scanned now), or another number, such as the Hajj visa number? | The Nusuk ID card. A visa number would need a new column in the Nusuk file |
| Q2 | In each bag row: scan the tag **first**, then weigh, or weigh first? | Tag first: the scan says which bag it is, then the weight lands on that row |
| Q3 | Must the boarding pass come before the bags (enforced), or only shown first? | Enforced, with no pass from the airline still allowed through |
| Q4 | Left-over tags: give them back to Backend (recorded as **Unused**), or just leave them? | Give back and record, so a spare tag can never end up on someone else's bag |
