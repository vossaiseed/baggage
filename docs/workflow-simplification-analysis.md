# Workflow simplification analysis — what a beginner actually has to do

**Date:** 2026-12-02 · **Branch:** `feature/ui-simplification-phase0` · **Baseline:** v7 complete, UI-simplification Phases 0–1 landed.

This is the companion to [`ui-simplification-plan.md`](./ui-simplification-plan.md), and it deliberately looks at a
different layer. That plan analyses **what the screens look like** and is explicitly presentation-only (§8: "does not
reduce the number of roles or screens"). This one analyses **what the user has to do** — how many actions, in how
many apps, with how many logins, to get one bag from a residence onto an aircraft.

Every number below was measured in this repo on the date above; the measurement command is given where it is not
obvious.

---

## 1. The finding in one sentence

Each individual screen is already good; the **work spread across them is not** — one traveller's two bags take
**39 operator interactions across 7 roles, 5 consoles and 6 separate logins**, and nothing in the product tells
anyone what the next interaction is or who owns it.

The UI plan fixes the inside of each screen. Nobody has yet fixed the seam *between* screens, and that seam is
where a beginner actually gets lost.

---

## 2. The measured baseline

| | Measured | How |
| --- | ---: | --- |
| Departure roles | 10 | `ROLE_PRESETS` |
| Consoles on the launcher | 14 (9 departure + 5 arrival/legacy) | `index.html` `ROLES` |
| Hash routes, 9 departure apps | 84 | `grep -c "route(" */js/app.js` |
| Live view files, 9 departure apps | 71 | `ls */js/views/*.js` |
| **Unimported** view files still in live `js/views/` | **12 files, 3,812 lines** | §5.4 below |
| Presentation-layer JS (excl. `_legacy/`) | 25,526 lines | `cat $(find … -name '*.js') \| wc -l` |
| Service layer | 4,970 lines | `shared/services/*.js` |
| `_legacy/` kept-not-deleted | 8,700 lines | `js/_legacy/**` |
| Status words a user can meet | ~68 | plan §2.1 |
| Hard-coded chip colours at call sites | **57** (40 in live code) | `grep -roE "chip-(blue\|green\|amber\|red\|grey)"` |

The ratio worth noticing: **5 lines of presentation for every 1 line of domain logic.** The complexity is not in
the rules — it is in how many ways the rules are being shown.

---

## 3. The spine: one traveller, two bags, end to end

`tests/e2e/departure-line.test.js` already encodes the canonical happy path. Counting the operator-facing service
calls in its `runTheLine()` — i.e. things a human has to do, excluding reads:

| # | Role (console) | Actions | What it is |
| ---: | --- | ---: | --- |
| 1 | Backend (`backend-team`) | 4 | match & verify · import tag CSV · assign tags · release tags |
| 2 | Check-in (`checkin-staff`) | 9 | start route · arrived · identity · bag count · weights · 2 scans/bag · complete · hand over |
| 3 | Transport Manager (`transport`) | 1 | dispatch collection trip |
| 4 | Transport Manager (`transport`) | 3 | load (count match) · depart · arrive at warehouse |
| 5 | Warehouse Manager (`warehouse-staff`) | 5 | truck QR · scan each bag · complete receiving · screen · request airport truck |
| 6 | Transport Manager (`transport`) | 1 | dispatch airport trip |
| 7 | Warehouse Manager (`warehouse-staff`) | 2 | scan each bag onto airport truck · close load |
| 8 | Transport Manager (`transport`) | 2 | depart for airport (seal) · arrive at airport |
| 9 | Airport Coordinator (`airport-coordinator`) | 6 | seal check · scan each bag · complete offload · start handover · complete handover · accept voucher |
| 10 | Backend (`backend-team`) | 1 | confirm manifest → Loaded on Aircraft |
| | **Total** | **34 distinct actions** | |

Five of those 34 repeat **per bag** (airline tag, internal label, warehouse receive, warehouse load, airport
offload), so a two-bag traveller is **39 interactions**. A five-bag family is **54**.

Three structural facts fall straight out of that table:

1. **The console changes hands nine times for one traveller.** Rows 3–8 alternate
   `transport → warehouse → transport → warehouse → transport` for what is physically *one* event: load a truck at
   the warehouse and drive it to the airport.
2. **Six accounts, five apps, no path between them.** `onLogout` in every shell goes to that app's own
   `#/login` (verified in `backend-team/js/app.js:50`, `warehouse-staff/js/app.js:106`) — never back to
   `../index.html#roles`. There is no "switch role" anywhere: `shared/ui/appbar.js` exports no such thing. A
   beginner following the line must hand-edit the URL or hit browser-back repeatedly.
3. **Nothing names the next actor.** Each action's toast confirms what *just* happened ("5 bag(s) handed to
   Transport"). None says who now has the ball, or where.

---

## 4. Where the burden actually is

### 4.1 Three actions that are one intent — Backend tags

`importTagBatch` → `assignTags` → `releaseTags`, three separate Backend actions per flight, all for the single
intent *"get this flight's tags to the field"*. The three are correct as **services** — each writes a distinct
tag lifecycle state that the audit trail depends on. They are not three *decisions*, and asking a beginner to make
three in the right order, with no indication that step 2 is pointless without step 3, is the heaviest unforced
step in the whole line.

### 4.2 A request/approve loop inside a routine event — the airport truck

The Warehouse Manager calls `requestAirportTruck`, then waits for the Transport Manager's `dispatchAirportTrip`
before they can scan a single bag onto it. In the demo seed there are three drivers and three trucks and one
warehouse, so the "decision" the TM makes has exactly one sensible answer almost every time. The handshake is
real in production (a human allocates scarce trucks) but it is a **two-person round trip in the middle of a
one-person task**, and it is why rows 5–8 of §3 interleave.

### 4.3 Four actions for one hand-off — the SGS handover

`completeOffload` → `startHandover` → `completeHandover` → `acceptVoucher`. Physically: *the bags came off the
truck, SGS took them, SGS gave us a voucher, the voucher matched.* Four screens
(`#/dep/offload`, `#/dep/handover`, `#/dep/voucher`) with no sense of being one sequence.

### 4.4 Guided flows show every step at once

`checkin-staff/js/views/assignment.js` is the live flow. In the mid-flow state (`Arrived` + identity verified) it
renders **six stacked `.step-card`s simultaneously** — header, identity, bag count, weights, tags, count match —
with no "step 4 of 7" anywhere in the file. Credit where due: the *Count match* card does list its blockers
("2 bag(s) not weighed"), so the disabled **Complete check-in** button is at least explained. But the explanation
is at the bottom of the page, three cards below the step that would clear it.

Same shape in `warehouse-staff/js/views/receiving.js` and `airport-coordinator/js/views/arr-receiving.js`.

### 4.5 Two nav items with the same label and the same icon

`airport-coordinator/js/app.js` `NAV_GROUPS` ships:

```
departure group → { label: 'SGS handover', iconName: 'clipboard-check' }   → #/dep/handover   (v7)
ungrouped      → { label: 'Handover',     iconName: 'clipboard-check' }   → #/handover       (arrival-era)
```

Identical icon, near-identical label, two different code paths (`views/arr-*` runs on the shared store, `views/handover.js`
still runs on the old per-app `api.js`). The same sidebar also shows a departure coordinator three **arrival** items
they will never use. 11 nav items; **7 are relevant to the departure job**, and 4 are noise.

---

## 5. What to change

Four tiers, cheapest and safest first. Tiers A and C are presentation-only and keep `npm run check` green by
construction. Tier B is where the real workflow simplification lives and is the part the existing plan does not
cover. Tier D needs a product decision, not a patch.

### 5.1 Tier A — finish what is already planned and specced

No new analysis needed; the UI plan is right and **Phase 2 is already written down as tests**:
`tests/unit/stages.test.js` and `tests/unit/status.test.js` carry the mapping tables plus 11 `it.todo` contract
markers. Implementing `shared/ui/stages.js` + `shared/ui/status.js` turns those todos green and removes the 40 live
hard-coded chip colours. **1.5 days, highest ratio of comprehension gained to risk taken in the repo.**

Then Phase 3 (the "Do this next" dashboard) and Phase 4 (calm the dense screens), in that order, per the plan.

### 5.2 Tier B — the workflow seam (new; not in the UI plan)

| | Change | Cost | Service change? |
| --- | --- | ---: | --- |
| **B1** | **"Switch role" in the account menu.** Add `shared/ui/roleSwitcher.js`: the 10 departure roles with their demo accounts (the table already exists in `index.html`), opened from `mountAppbar`'s menu; it signs out and deep-links `…/<app>/#/login?as=WM-001` with the demo credentials pre-filled. Make `onLogout` land on `../index.html#roles`. **Turns 6 logins into 6 clicks.** | 0.5 d | none |
| **B2** | **Every completing action names the next actor.** One extra clause in the existing toast: not "5 bag(s) handed to Transport" but "5 bags handed over — the **Transport Manager** picks them up at the Aziziyah pickup point." The data is already in the notification each service sends; this just surfaces it to the person who acted. | 0.5 d | none |
| **B3** | **One button for the three tag actions.** Backend → Tags gets **"Release tags for SV 1821"**, which calls `importTagBatch` + `assignTags` + `releaseTags` in order and reports each ("imported 40 · assigned 14 · released 14"). The three services, the three lifecycle states and the audit trail are untouched; only the number of decisions drops from 3 to 1. Keep the individual actions available behind "Advanced". | 0.5 d | none |
| **B4** | **"Step 4 of 7" headers** on the three long flows, driven by the state the service already returns (`countMatch().blockers` is literally the step list for check-in). Collapse completed cards to a one-line ✓ summary; dim future ones. This is UI-plan Phase 5 — pull it forward, it is the step that makes §4.4 tractable. | 1 d | none |
| **B5** | **A "follow one bag" walkthrough** in `docs/`: the six stages, and for each one the role, the app, the screen and the button. UI-plan Phase 6 promises this last; it should be **first**, because it is the only artefact that explains §3 to a human at all. | 0.5 d | none |

**Tier B total: ~3 days, no service edit, no RBAC edit, no bag-status edit.** B1 and B5 alone remove most of the
"where am I and what now?" problem that no amount of per-screen polish can reach.

### 5.3 Tier C — surface reduction (cheap, mechanical)

| | Change | Cost |
| --- | --- | ---: |
| **C1** | **Move the 12 unimported views to `_legacy/`.** Phase 1 matched only files already *named* `legacy-*.js`, so these were missed: `warehouse-staff/js/views/{gate,outbound,inventory,storage,unloading,incoming,reports}.js` (2,503 lines), `checkin-staff/js/views/{checkin,loading,history,appointments}.js` (1,205), `pilgrim/js/views/login.js` (104). `checkin-staff/js/views/checkin.js` is the largest file in the folder at **679 lines and is dead** — anyone reading `js/views/` to learn the check-in flow reads the wrong file first. | 0.5 h |
| **C2** | **Split the Airport Coordinator's nav.** Drop the duplicate `#/handover` item (§4.5) and put the three `/arr/*` items behind a mode switch or their own group heading. 11 items → 7 for a departure user. | 1 h |
| **C3** | **Audit the other two dual-mode consoles the same way** — `pilgrim` (17 routes, v7 + arrival-demo) and `transport` (two roles in one app). Count how many items each role actually sees. | 2 h |

### 5.4 Tier D — needs a decision, not a patch

**The airport-truck handshake (§4.2).** Options, in increasing boldness:

1. Leave it. It is correct; it only *feels* heavy in a single-warehouse demo.
2. **Auto-dispatch when unambiguous**: if `requestAirportTruck` runs and exactly one driver + truck pair is
   `Available`, dispatch it and notify the Transport Manager, who can still `rerouteTrip`. One-person flow in the
   common case, TM control retained in the contended case. *This is a `transportService` change* — outside the UI
   plan's scope, and the reason it is listed here and not in Tier B.
3. Give the Warehouse Manager the dispatch screen outright. Cheapest for the user, worst for the RBAC story. Not
   recommended.

My recommendation is **(2)**, scoped as its own piece of work with its own tests, after Tier B ships.

---

## 6. What not to do

- **Do not collapse the 13 bag statuses in the services.** They are the chain of custody; `rbac.js` derives
  permissions from them and the e2e test asserts all 13 in order. Collapse them *in the UI*, to six stages, as the
  UI plan already specifies.
- **Do not merge roles.** 10 roles is 10 real jobs in 10 real places. §3's problem is not that there are 10 — it is
  that moving between them is unassisted.
- **Do not merge the five remaining `base.css` / `components.css` pairs** without component-level visual coverage.
  UI-plan §11.3 found 142 + 934 equal-specificity ordering collisions; that case is made and should be respected.
- **Do not build `shared/ui/shell.js` yet.** UI-plan §11.4 is right: all nine shells genuinely differ, and Phases 3
  and 5 change the shape a shared shell would have to serve. B1's role switcher mounts through the existing
  `mountAppbar`, so it does not need the shared shell to exist.
- **Do not touch the arrival apps.** Out of departure scope, their own stores.

---

## 7. Recommended order

| Step | Work | Days | Gate |
| ---: | --- | ---: | --- |
| 1 | **C1 + C2** — dead files out of live folders, duplicate nav item gone | 0.2 | `npm run check` + `build-check` |
| 2 | **B5** — the "follow one bag" walkthrough | 0.5 | read it to someone who has never seen the app |
| 3 | **B1** — role switcher + logout to the launcher | 0.5 | walk §3 end to end without typing a URL |
| 4 | **Tier A / Phase 2** — `stages.js` + `status.js`, chip colours removed | 1.5 | the 11 `it.todo` markers go green |
| 5 | **B2 + B3** — next-actor toasts, one-button tag release | 1.0 | `departure-line.test.js` unchanged and green |
| 6 | **Tier A / Phase 3** — the "Do this next" dashboard, role by role | 3.0 | every home answers "what now" |
| 7 | **B4** — step headers on the three long flows | 1.0 | |
| 8 | **Tier A / Phase 4**, then **D2** as its own piece | 2.5 + | |
| | **To the end of step 7** | **~7.7** | |

Steps 1–3 are **1.2 days and change the beginner experience more than steps 4–8 combined**, because they attack
§3 (the seam) rather than the inside of any one screen.

---

## 8. How we will know it worked

| Measure | Today | Target |
| --- | ---: | ---: |
| Logins to walk one bag end to end | 6 | 1, then 5 clicks |
| URL edits / browser-backs to change role | ≥ 5 | 0 |
| Operator actions, one traveller, 2 bags | 39 | 37 (B3 collapses 3 decisions into 1) |
| Decisions a beginner must order correctly with no prompt | 3 (tag release) | 0 |
| Long flows with a step indicator | 0 of 3 | 3 of 3 |
| Completing actions that name the next actor | 0 | all |
| Unimported files in live `js/views/` | 12 (3,812 lines) | 0 |
| Nav items an Airport Coordinator must ignore | 4 of 11 | 0 of 7 |
| Hard-coded chip colours at call sites | 57 (40 live) | 0 |

---

## 9. Open questions for you

1. **Tier D** — is the warehouse → Transport Manager handshake for an airport truck a real operational control, or
   demo-only friction? That answer decides whether D2 is worth building.
2. **Tier C1** — the 12 dead files: move to `_legacy/` (consistent with the standing rule) or delete now that git
   history holds them?
3. **B1 scope** — should the role switcher exist only in demo mode, or ship as a real feature for staff who hold
   more than one role?
