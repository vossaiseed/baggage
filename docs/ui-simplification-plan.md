# UI simplification plan — making the departure suite beginner-friendly

**Status:** Phases 0–1 done · **Date:** 2026-12-01 · **Baseline:** v7 complete, 311 unit/e2e tests green, 22 browser checks.

> **Phases 0 and 1 landed.** See [§10](#10-phase-0--what-shipped) and [§11](#11-phase-1--what-shipped).
> Between them they correct three premises in this plan: §2.8's "blank vs zero", §6's assumption that
> the CSS could simply be reconciled, and §6's assumption that the nine `app.js` shells are copies of
> one thing. **Two Phase 1 items are deliberately incomplete** — §11.3 and §11.4 say why.

This plan covers the **presentation layer only**. `shared/services/*`, `shared/rbac.js`, `shared/store.js` and the
13-status bag chain are **not changed**. Every phase must leave `npm run check` green.

---

## 1. The finding in one sentence

The domain is genuinely complex — a 13-step chain of custody across 10 roles — and the UI passes that complexity
straight through to the screen instead of absorbing it.

Nothing is broken. The apps are consistent, the copy is careful, the services are well-factored. The problem is
that **a new user is shown the system's internal model rather than their own next action.**

---

## 2. Evidence

### 2.1 The user meets ~68 distinct status words

| Vocabulary | Count | Example |
| --- | ---: | --- |
| `BAG_STATUSES` | 13 | Loaded to Collection Truck |
| `SIDE_STATUS_LIST` | 3 | Held – Cancelled Flight |
| `ASSIGNMENT_STATUSES` | 8 | Handed to Transport |
| `BAG_TAG_STATUSES` | 6 | Released |
| `TRIP_STATUSES` | 5 | Dispatched |
| `FLIGHT_STATUSES` | 5 | Rebooked |
| `EXCEPTION_STATUSES` | 5 | Escalated |
| `EXCEPTION_TYPES_V7` | 12 | Wrong Flight Tag |
| `EXCEPTION_SEVERITIES` | 4 | Critical |
| `DRIVER_STATUSES` / `TRUCK_STATUSES` | 7 | Rerouting |
| **Total** | **~68** | |

All of them render as the same five chip colours (`chip-blue/green/amber/red/grey`), chosen ad hoc at each call
site. Nothing tells the reader which words belong to the same ladder, which mean "fine", or which mean "stop".

Observed on Backend → Data collection: three adjacent columns — **Source** `Nusuk + flight data`, **Data**
`matched`, **State** `To verify` — are three chips carrying one fact.

### 2.2 Dashboards are counters, not instructions

Every role's home screen is the same shape: a row of KPI tiles, then a list. But the shape is implemented
differently each time and the tiles say nothing about what to do.

| App | Tiles on home | Tiles on its busiest screen | Markup |
| --- | ---: | ---: | --- |
| Backend | 5 | 6 (Data collection) | `.tile > .n/.l` + `.kpi-grid` |
| Warehouse | 4 | — | `.kpi-tile` + `.grid-cols-4` |
| Transport | 4 | — | `.kpi-tile` |
| Ops | 0 (home is a flight list) | 4 (Exceptions) | mixed |

Concrete problems seen on screen:

- **Backend dashboard**: five tiles, three of them `0`. The three zeroes occupy the same space and weight as the
  two real numbers. Nothing says which to open first; nothing names an action. 60% of the viewport is empty
  while the actual work sits behind a nav click.
- **Ops → Exceptions**: four tiles all reading `0`, a search box and two filters — a full screen of chrome in
  front of "Nothing open".
- **Transport → Dispatch**: three area rows all reading `0 bag(s) waiting`, no action, no explanation of what
  would make a number appear. A dead screen with no way forward.
- **Ops → Flights**: no overview at all. The Operations Manager's home is a raw list of five flight cards.

### 2.3 Dense prose where a beginner needs structure

Ops → Flights, one line per card:

> `6 bag(s) · 6 with travelers · 0 in the line · 0 at the airport · 0 on the aircraft · stage: Residence collection`

Ops → Areas & slots, one card:

> `1 check-in · 1 transport · 5 residence(s) · 1 collection(s) to do · 0 bag(s) waiting for pickup · 0 active trip(s)`
> `Slots: 1/90 booked across 15 slot(s)`
> `SV 1821 0/1 · SV 1944 1/1 · GA 981 0/1 · PK 760 0/1 · GA 7005 0/1`

Six to eleven numbers in a run-on sentence, middle-dot separated, no hierarchy. The last line is raw flight
codes with bare fractions — unreadable without knowing the schema.

### 2.4 Action weight is flat

On Ops → Flights, each card carries `Bags & details` · `Edit cut-off` · `Cancel flight` at near-equal weight.
Five cards on screen means **five Cancel-flight buttons visible at once**, each one step from a fan-out that
notifies eight roles and every affected traveller.

On Backend → Data collection, `Verify all matched` (a bulk state change on 7 travellers) sits in the same
undifferentiated toolbar row as the `All flights` filter dropdown.

### 2.5 The primary button is often not the next step

Check-in Staff → Assignments. Each assignment card's only button is **`Open in Maps`**, full width. The actual
next step — *Start route* — is not on the card; you have to discover that the card itself is tappable. The most
prominent control on the field app's home screen is a side errand.

### 2.6 The shell is copied, not shared

| Artefact | Copies | Distinct versions |
| --- | ---: | ---: |
| `js/router.js` | 13 | **1** (byte-identical — pure duplication) |
| `js/ui.js` | 13 | 13 (~4,840 lines; drifted: 337–396 lines each) |
| `css/base.css` | 13 | **9** (drifted) |
| `css/components.css` | 13 | **10** (drifted) |
| `css/tokens.css` | 13 | 13 (correct — only the accent differs) |

`shared/ui/` already proves the pattern works (`appbar.js`, `theme.js`, `scanner.js` are properly shared). The
rest never followed. A chip fix today must be made in up to ten places, and the ten will drift again.

### 2.7 Surface area

**84 routes and 51 nav destinations across 9 departure apps.** Plus ~20 unimported `legacy-*.js` files still
sitting in the live `js/views/` folders, so `ls` does not tell you what is real.

### 2.8 Small confirmed defects found while looking

1. **Missing icon.** `transport/js/app.js:22` uses `iconName: 'id-card'`. The apps pin Lucide **0.344.0**, which
   does not contain `id-card` (added ~0.447). Transport → **Drivers** renders with no icon and reads as an
   indented child of *Staff*. Verified against the pinned bundle; it is the only missing name of the 47 in use.
2. **Shift timer never resets.** `checkin-staff/js/app.js:122` and `warehouse-staff/js/app.js:80` render
   `fmtElapsed(session.startedAt)` from a localStorage session that survives across days — observed showing
   `336h 4m` and `70h 25m`.
3. **Blank vs zero.** Warehouse → Monitor renders an empty cell under *Received* and `0` under *On truck* in the
   same row. Two notations for the same fact.
4. **CDN dependency.** All 13 `index.html` files load Lucide from `unpkg.com`. A "static, zero-build" demo that
   loses every icon offline.
5. **Warehouse default view.** Monitor's only row is a **cancelled** flight's 8 bags, shown green with
   `1m in warehouse`. The default screen leads with the exception case.

---

## 3. The principle this plan follows

> **Absorb the complexity; don't delete it.**

The 13 statuses are correct — they are the chain of custody, and each one is a legal hand-off. Collapsing the
*domain* would break the audit trail, the RBAC derivation and 311 tests.

So every simplification below happens in the **presentation layer**: the same state, told in fewer words, in the
reader's vocabulary, with the next action attached.

Three rules drive every change:

1. **A screen answers "what do I do next", before it answers "what is the state".**
2. **Zero is not news.** A count of zero is hidden, not displayed in a tile.
3. **One primary action per screen.** Everything else is secondary, tertiary, or in an overflow menu.

---

## 4. The two reframings that do most of the work

### 4.1 Thirteen statuses → six places

A beginner cannot hold 13 ordered strings. They can hold **six physical places**, because that is how the real
world works. New module `shared/ui/stages.js`, pure presentation, no service change:

| Stage shown | Statuses it covers |
| --- | --- |
| 1 · **With the traveller** | Declared · Data Verified · Tag Assigned · Checked-in |
| 2 · **Heading to the warehouse** | Loaded to Collection Truck |
| 3 · **At the warehouse** | Received at Warehouse · Screened · Loaded to Airport Truck |
| 4 · **Heading to the airport** | In Transit to Airport |
| 5 · **At the airport** | Received at Airport · Handed to Airport Authority · SGS Voucher Accepted |
| 6 · **On the aircraft** | Loaded on Aircraft |

The three side statuses become a **badge**, not a stage: `On hold` · `Rebooked` · `Returned`.

Lists, tiles and progress bars show the stage. The exact status stays visible on the bag's own timeline, where
someone looking at one bag wants precision. Nobody loses information; most people stop having to parse it.

### 4.2 Five chip colours chosen ad hoc → five named tones

New module `shared/ui/status.js` — one function, one table, one meaning per tone:

| Tone | Means | Used for |
| --- | --- | --- |
| `neutral` | nothing to do | Scheduled, Available, Imported |
| `working` | in progress, on time | En Route, Dispatched, Screened |
| `done` | finished, good | Verified, Collected, Loaded on Aircraft |
| `warn` | needs you soon | amber timer, Mismatch, To verify |
| `stop` | blocked now | Seal Broken, Count Mismatch, Cancelled |

```js
statusChip('bag', bag.status)        // → tone + plain label
statusChip('exception', ex.severity) // → tone + plain label
```

Every call site stops choosing a colour. Colour becomes information.

---

## 5. The dashboard design

One skeleton, used by all ten roles. Same structure, different content.

```
┌──────────────────────────────────────────────────────────────┐
│  Good morning, Khalid                        ● All on time   │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  DO THIS NEXT                                          │  │
│  │                                                        │  │
│  │  Verify 7 travellers for SV 1821                       │  │
│  │  Cut-off in 5h 59m · they can't be collected until     │  │
│  │  you do                                                │  │
│  │                                           [  Open  ]   │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│  Also waiting on you                                         │
│                                                              │
│    1 traveller has no collection area                    →   │
│    2 boarding passes to check                            →   │
│                                                              │
│  ────────────────────────────────────────────────────────    │
│  Everything else is fine. ✓                                  │
└──────────────────────────────────────────────────────────────┘
```

**Rules that make it beginner-friendly:**

| Rule | Why |
| --- | --- |
| Exactly **one** "Do this next" card | Removes the "which tile first?" decision entirely |
| Every item is a **sentence with a verb and a number** | "Verify 7 travellers", not "Data rows pending: 7" |
| Every item says **why it matters** in one clause | "they can't be collected until you do" |
| **Zero-count items are omitted** | The Backend dashboard goes from 5 tiles (3 of them `0`) to 1 card + 2 lines |
| **Max 3 items** above the fold; the rest behind "Show all" | Caps the cognitive load regardless of load |
| An explicit **"Everything else is fine"** | An empty dashboard is a *result*, not a blank page |
| The "Do this next" item is chosen by **deadline, then blocking-ness** | The system does the triage, not the user |

The ranking rule is already computable from existing services — `forecast()`, `computeAlerts()`,
`exceptionSummary()` and each role's queue function already return everything needed. The dashboard becomes a
thin renderer over a new `shared/ui/nextAction.js` that asks each role's existing service for its queue and
sorts it.

**Where the numbers go.** They are not deleted — they move one level down, onto the screen that owns them, where
they have context. A manager who wants the full picture gets a "Full numbers" link.

---

## 6. Phases

Each phase is independently shippable, keeps `npm run check` green, and touches no service.

### Phase 0 — Baseline and guard rails · ~0.5 day — **DONE**

Delivered as described, with three deviations recorded in §10: one §2.8 defect was mis-diagnosed, two
further missing icons were found by auditing all 134 icon names, and vendoring Lucide alone turned out not
to achieve "runs offline" — four more libraries were on CDNs.

### Phase 1 — One shell · ~2 days — **PARTLY DONE** (see §11)

Extract, don't rewrite. The target is subtraction, not new features.

- `shared/ui/router.js` ← the 13 byte-identical copies. Delete the copies.
- `shared/ui/base.css` + `shared/ui/components.css` ← reconcile the 9 + 10 drifted variants into one each. Keep
  `tokens.css` per app (it is correctly per-role).
- `shared/ui/format.js` ← the common half of the 13 `ui.js` files (`esc`, `fmtTime`, `fmtDate`, `fmtRelative`,
  `fmtCountdown`, `icon`, `toast`, `confirmDialog`, `openModal`). App-specific helpers stay local.
- `shared/ui/shell.js` ← the sidebar + topbar + nav + guard wiring repeated in all nine `app.js` files. Each app
  keeps only its `NAV` array and its route table.
- Move every unimported `legacy-*.js` into `js/_legacy/` per app. **Kept, not deleted** — per the standing rule —
  but out of the live folder so the live screens are visible at a glance.

**Expected:** ~4,000 lines removed, ~12 files of divergence collapsed to 4 shared ones, and the Phase 2–4 changes
become one-place edits instead of ten.

### Phase 2 — One status language · ~1.5 days

- Build `shared/ui/stages.js` and `shared/ui/status.js` per §4, with the mapping tables as the single source.
  Unit-test that **every** member of all 11 vocabularies maps to exactly one tone and one plain label — so a new
  status can never be added without a label.
- Replace ad-hoc `chip('…','blue')` calls across all live views with `statusChip(kind, value)`.
- Replace bag-status lists and progress bars with the six-stage renderer; keep the exact status on bag detail.
- Collapse Backend → Data collection's three chip columns (**Source / Data / State**) into one **Status** column
  plus a "why" tooltip.

### Phase 3 — The beginner dashboard · ~3 days

- `shared/ui/nextAction.js` — ranks each role's existing queues by deadline, then blocking-ness.
- `shared/ui/dashboard.js` — the §5 skeleton: greeting, one "Do this next" card, up to 3 "Also waiting" lines,
  an explicit all-clear.
- Roll it out role by role, in this order (simplest domain first, so the pattern is proven before the hard ones):
  **Backend → Transport → Warehouse → Check-in → Airport → Ops → Admin → Window Monitor → Traveller.**
- Give **Ops a real home**. Today its home is a flight list; it becomes the dashboard, with Flights as the second
  nav item.
- Keep every current screen reachable. Nothing is removed — the dashboard is a new front door.

### Phase 4 — Calm the dense screens · ~2.5 days

- **Run-on metric lines → a labelled micro-table.** The six numbers on an Ops flight card become a 3×2 grid with
  labels above values; the stage becomes the six-stage bar.
- **Areas & slots**: drop the raw `SV 1821 0/1 · …` line to a collapsible "Per flight" detail; surface only the
  one number that asks for action.
- **Action weight ladder**, applied everywhere:
  - one `btn-primary` per screen;
  - `Cancel flight`, `Reject`, `Void` and friends move into a `⋯` overflow on the card;
  - bulk actions (`Verify all matched`) get their own row above the filters, with a count in the label
    (`Verify all 7 matched`) and a confirm step.
- **Empty screens get a next step.** Transport → Dispatch's three `0 bag(s) waiting` rows gain one line:
  *"Bags appear here once Check-in Staff hand them over at the pickup point."*
- Filters and search collapse behind a **Filter** button until used.

### Phase 5 — Guided task flows · ~2 days

The long single-page flows (check-in assignment, warehouse receiving, airport offload) are well-built but show
every step at once.

- Add a **"Step 3 of 7"** header with named steps to each flow, driven by the state the service already returns.
- Show the current step expanded, completed steps collapsed to a one-line summary with a ✓, future steps as
  dimmed titles. No logic change — the sections already render conditionally.
- **Check-in Assignments card**: promote `Start route` to the card's primary button; `Open in Maps` becomes a
  secondary icon button. (§2.5)
- Give the field apps (`checkin-staff`, `transport/trips`) a real mobile layout: the sidebar becomes a bottom tab
  bar below 768px, matching `pilgrim`'s existing `tabbar`.

### Phase 6 — Prove it · ~1 day

- Extend `tests/e2e/apps.spec.js`: every departure home renders a "Do this next" card or an explicit all-clear;
  no screen shows more than one `btn-primary`; no zero-valued tile is rendered.
- Add `tests/unit/stages.test.js` exhaustiveness: every status in every vocabulary has a stage and a tone.
- A short **"first ten minutes"** walkthrough per role in `docs/`, replacing the current
  `docs/manual-test-walkthrough.md` as the onboarding path.
- Update `CLAUDE.md` with the new `shared/ui/` contract and the two mapping tables.

---

## 7. Effort and sequencing

| Phase | Work | Days | Independently shippable |
| --- | --- | ---: | --- |
| 0 | Baseline + 5 small fixes | 0.5 | ✓ |
| 1 | One shell (extract + dedupe) | 2 | ✓ |
| 2 | One status language | 1.5 | ✓ |
| 3 | The beginner dashboard | 3 | ✓ (role by role) |
| 4 | Calm the dense screens | 2.5 | ✓ (screen by screen) |
| 5 | Guided task flows | 2 | ✓ (flow by flow) |
| 6 | Tests + docs | 1 | ✓ |
| | **Total** | **12.5** | |

Phases 1 and 2 are prerequisites for 3–5 — doing the dashboard before the shell means building it ten times.
Phase 0 can run in parallel with anything.

**If only three days are available:** Phase 0, then Phase 2 (status language), then Phase 3 for Backend and
Warehouse only. That delivers the single biggest readability win — 13 statuses becoming 6 places, and tiles
becoming instructions — on the two roles a new user meets first.

---

## 8. What this plan deliberately does not do

- **Does not touch any service, RBAC rule, or the bag chain.** All 311 tests must keep passing untouched. If a
  change needs a service edit, it is out of scope for this plan.
- **Does not delete legacy code.** It moves it to `_legacy/` folders, per the standing "hidden, not deleted" rule.
- **Does not touch the arrival apps** (`accommodation-receiving-staff`, `delivery-staff`, `driver`, `/arr/*`).
  They keep their own stores and are out of the departure scope. Phase 1's shared shell is written so they *can*
  adopt it later, but they are not migrated here.
- **Does not reduce the number of roles or screens.** 51 nav destinations is a consequence of 10 real jobs. The
  fix is making each role's own slice obvious, not merging jobs that are genuinely separate.
- **Does not add a framework.** Zero-build, vanilla ES modules, hash router — unchanged.

---

## 9. How we will know it worked

| Measure | Today | Target |
| --- | --- | --- |
| Distinct status words on a typical list screen | 6–8 | ≤ 3 |
| Numbers on a role's home screen | 4–6 tiles, up to 3 reading `0` | 1 action + ≤ 3 lines, none reading `0` |
| Visible `btn-primary` per screen | up to 5 (Ops → Flights) | 1 |
| Duplicated shell files | 12 variants across 4 artefacts | 4 shared |
| Lines in the presentation layer | ~24,000 | ~19,000 |
| "What do I do next?" answered on the home screen | no role | all 10 |


---

## 10. Phase 0 — what shipped

Landed 2026-12-01. `npm run check` and `npm run test:browser` both green; **328 unit/e2e tests
(311 + 17 new) + 11 todo markers, 22 browser checks**. No service, RBAC rule or bag status was touched.

### 10.1 Baseline

| | Before Phase 0 | After |
| --- | ---: | ---: |
| Unit/e2e tests | 311 | 328 (+11 todo) |
| Browser checks | 22 | 22 |
| `build-check` modules / pages | 374 / 14 | 380 / 14 |
| Screenshot baseline | none | 20 (10 roles × light + dark) |

`npm run shots` captures every departure role's home in both themes to `docs/baseline/`
(`npm run shots -- phase3` → `docs/baseline-phase3/`). It is a **before/after record, not a
visual-regression gate** — Phases 3–5 redesign these screens on purpose, so an assertion that they
look unchanged would only produce noise.

### 10.2 Correction to §2.8

**"Blank vs zero" was wrong.** Read back from the running app, Warehouse → Monitor renders a real `8`
under *Received*; there is no blank cell. What the screenshot actually showed is a **cascade
collision**: in `warehouse-staff.css`, `.table-wrap > table thead th` (specificity 0,1,3) sets
`text-align:start` and wins over `th.num` (0,1,1), so numeric **headings** sat left while their
**values** sat right. The same rule, byte-identical, is in `operations-manager.css` and
`system-admin.css`.

Fixed in all three by restating the alignment at matching specificity. This is exactly the class of bug
Phase 1 exists to prevent — one rule, copied three times, silently cancelling another.

### 10.3 Defects fixed

| # | Defect | Fix |
| --- | --- | --- |
| 1 | `id-card` missing from the pinned Lucide 0.344 — Transport → Drivers rendered iconless | → `contact`; icon now renders and the item aligns with its siblings |
| 2 | Shift timer counted from a localStorage session that survives days (`336h 4m`, `70h 25m`) | New `shared/ui/shift.js`; a shift older than `MAX_SHIFT_MS` (12 h) is over and restarts on boot. Now reads `0m` |
| 3 | Numeric table headings misaligned over their values (see §10.2) | Alignment restated at matching specificity in all three stylesheets |
| 4 | All 14 HTML pages loaded Lucide from a CDN | Vendored — **and four more libraries besides**, see §10.4 |
| 5 | Warehouse → Monitor led with a cancelled flight's bags, shown green with a running timer | Live flights first; cancelled rows sit under a divider that says what to do, muted, with no dwell timer |

### 10.4 Two findings beyond the plan

**Three missing icons, not one.** §2.8 checked the 47 nav `iconName` values. Auditing *all* 134 icon
names in the repo — `iconName:`, `icon('…')` and `data-lucide="…"` — found `clock-alert` and
`triangle-alert` missing too. The one in a departure app (`checkin-staff/js/views/handover.js`) is
fixed. **Ten usages remain in `driver/`**, which `CLAUDE.md` says not to touch for departure work — left
alone deliberately, listed here for a decision:

```
driver/js/components/delay-sheet.js · driver/js/components/bag-timeline.js
driver/js/views/{map,count,profile,offload,complete,pretrip,trip-overview}.js · driver/js/app.js
```

**Vendoring Lucide did not achieve "runs offline".** Four more libraries were on CDNs. All are now in
`shared/vendor/` and verified loading from the local origin:

| Library | Pinned | Used by |
| --- | --- | --- |
| `lucide.min.js` | 0.344.0 | all 14 pages |
| `html5-qrcode.min.js` | 2.3.8 | the camera scanner — 7 apps |
| `qrcode.min.js` | 1.0.0 | QR previews — 9 apps |
| `JsBarcode.all.min.js` | 3.11.6 | tag/label previews — 2 apps |
| `leaflet.min.js` + `.css` | 1.9.4 | maps — 3 apps |

`shared/vendor/**` is excluded from `eslint.config.js` and `tsconfig.json` (third-party, minified).

**Still external, by choice:** the Inter webfont from `fonts.googleapis.com` / `fonts.gstatic.com`
(2 requests). It degrades gracefully — `--font` already falls back to
`system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif` — whereas a missing scanner or
barcode library breaks a feature outright. Vendoring the woff2 files is a visual-risk change; **your
call whether Phase 1 should take it on.**

Verified in-browser: `{lucide: object, Html5Qrcode: function, JsBarcode: function, QRCode: function}`,
with the only non-local requests being the two font hosts.

### 10.5 Test scaffolding for Phase 2

- `tests/unit/shift.test.js` — **9 real tests** for the new module, including a guard that
  `fmtShift` can never again render the multi-day count the bug produced.
- `tests/unit/stages.test.js` — the six-stage mapping table as the spec Phase 2 implements against,
  with 5 live guards (every forward status mapped exactly once, all six stages used, stage order
  monotonic with status order, side statuses badged not staged) + 5 `it.todo` contract markers.
- `tests/unit/status.test.js` — the eleven vocabularies and the anchor tones, with 3 live guards +
  6 `it.todo` markers. One of them pins the plan's own arithmetic: the vocabularies really do total
  **68** words.

### 10.6 Files touched

```
new    shared/ui/shift.js · shared/vendor/{lucide,html5-qrcode,qrcode,JsBarcode.all,leaflet}.min.js
       shared/vendor/leaflet.min.css · scripts/capture-homes.mjs
       tests/unit/{shift,stages,status}.test.js · docs/baseline/*.png (20)
edit   transport/js/app.js · checkin-staff/js/{app,api}.js · checkin-staff/js/views/handover.js
       warehouse-staff/js/app.js · warehouse-staff/js/views/monitor.js
       {warehouse-staff,operations-manager,system-admin}/css/*.css
       all 14 index.html (vendored script/link paths)
       eslint.config.js · tsconfig.json · package.json
```

### 10.7 Next

Phase 1 (one shell) is the prerequisite for everything after it, and §10.2 is the argument for doing it:
the numeric-alignment bug existed in triplicate because the stylesheet was copied rather than shared.


---

## 11. Phase 1 — what shipped

Landed 2026-12-01. `npm run check` green — **328 unit/e2e tests + 11 todo**; `npm run test:browser`
green — **22/22**. Verified visually: all 10 role homes re-captured in both themes and pixel-diffed
against the Phase 0 baseline. No service, RBAC rule or bag status touched.

**Net −4,835 lines**: −5,752 from the app copies, +917 in the new shared modules.
(The plan estimated ~4,000.)

### 11.1 One router — done, all 13 apps

`shared/ui/router.js` is now the only hash router. All 13 copies were byte-identical, so the move
was content-preserving.

**Each app keeps a 6-line `js/router.js` that re-exports it**, rather than deleting the file as the
plan said. 99 files import `./router.js`; rewriting those paths would churn 99 files for exactly the
same result. A re-export shim cannot drift — there is nothing in it to drift.

Moving the file into `shared/` put it under eslint and tsc for the first time, which immediately
surfaced **two latent bugs no one could have seen**:

- an unused `catch (e)` binding, and
- a `@type` annotation that had **never matched the code** — it declared `render`, every call site
  has always used `handler`. App folders are not in `tsconfig.json`'s `include`, so the router had
  never been typechecked in its life.

### 11.2 One set of UI helpers — done, all 9 departure apps

`shared/ui/format.js`, 28 exports. Same shim approach (251 files import `../ui.js`).
**3,349 lines of duplicated helpers removed.**

The drift was *not* all accidental, which the plan did not anticipate. Classifying all 24 exports
across 9 apps:

| | Count | Treatment |
| --- | ---: | --- |
| Identical in all 9 apps | 15 | moved verbatim |
| Identical wherever present | 7 | moved verbatim |
| **Divergent — strict superset** | 3 | reconciled to the fuller version |
| **Divergent — real per-app policy** | 2 | became a parameter, not a fork |

The three supersets: `fmtWeight` now guards null everywhere, `openDrawer` honours `opts.large`
everywhere, `playBeep(low)` takes its tone argument everywhere. Callers that passed nothing are
unaffected.

The two real differences are now explicit, and each app states its own policy in its shim:

- **Countdown wording.** Seven apps say `"1 h 20 min"`; the Warehouse says `"04:31"` / `"Passed"`,
  commented in the original as "per this app's countdown micro-copy". Shared exports `fmtDuration`
  and `fmtClock`; each shim aliases the one it wants to `fmtCountdown`.
- **Countdown urgency.** The Warehouse calls a countdown critical at 30 min, the Airport Coordinator
  at 45. Shared exports `makeCountdownClass({criticalMin})`; each shim states its threshold.

Being typechecked for the first time also surfaced **10 latent DOM-typing gaps** here
(`EventTarget` never narrowed to `Element`, `querySelector` results never narrowed to
`HTMLElement`, a thenable union never discriminated, Safari's `webkitAudioContext`). All fixed with
annotations; no runtime behaviour changed.

### 11.3 CSS — done for 4 apps of 9, and **deliberately stopped there**

> **This is a correction to §6.** The plan said "reconcile the 9 + 10 drifted variants into one
> each". That cannot be done safely as a mechanical transform.

Parsing every rule across the 9 departure apps:

| | `base.css` | `components.css` |
| --- | ---: | ---: |
| Distinct selectors | 76 | 233 |
| Identical in all 9 apps | 41 | 56 |
| Used by exactly one app | 11 | 60 |
| **Genuinely divergent** | **10** | **29** |

Merging means **reordering rules**, and CSS resolves equal-specificity conflicts by source order.
A check for "a local rule that used to come *before* a shared rule, where both set the same
property at the same specificity" found **142 such pairs in `base.css` and 934 in
`components.css`**. Most are certainly harmless (`.btn` and `.card` never match the same element),
but the check cannot tell which are real without knowing the live DOM — and the home-screen
screenshots do not exercise drawers, modals, steppers, tabs or toasts.

**What shipped** is the part that is provably safe: `backend-team`, `checkin-staff`, `transport` and
`window-monitor` had **byte-identical** `base.css` and `components.css`, so those now live in
`shared/ui/` — same rules, same order, no cascade change. Confirmed: all four render
**pixel-identical** to the Phase 0 baseline.

**What did not** — `warehouse-staff`, `airport-coordinator`, `operations-manager`, `system-admin`
and `pilgrim` keep their own copies. `pilgrim` in particular is a mobile shell with a tab bar
instead of a sidebar, so its `#app-shell`, `body`, `main#app` and `.topbar` differ for good reason.

**Recommendation:** finish this as its own piece of work with component-level visual coverage
(a page that renders every component in every app, screenshotted and diffed), not as part of a
phase budgeted in hours.

### 11.4 `shared/ui/shell.js` — **not done; the premise was wrong**

> **This is a correction to §6.** The plan assumed "the sidebar + topbar + nav + guard wiring
> repeated in all nine `app.js` files". It is not repeated.

Hashing every function across the nine shells:

```
mountShell             9 apps → 9 different versions
navHtml                7 apps → 6 different versions
wireShellInteractions  3 apps → 3 different versions
registerRoutes         3 apps → 3 different versions
openProfileDropdown    3 apps → 3 different versions
```

**Every single `mountShell` is different**, and the shells range from 76 lines (`backend-team`) to
423 (`airport-coordinator`). They are not nine copies of one shell — they are nine different shells
sharing a vocabulary. The genuinely identical functions (`currentPath`, `renderIcons`,
`scheduleIconRender`, `closeAllDropdowns`, `isUserBusy`, `refreshBell`, `toggleBell`) are one- to
three-line helpers shared by 2–3 apps each; lifting them would add more import noise than it removes.

Building one shell that serves all nine is **a design job, not an extraction** — and doing it now
would mean doing it twice, because:

- **Phase 3 replaces every home screen** with the "Do this next" dashboard, and
- **Phase 5 turns the field apps' sidebar into a bottom tab bar below 768px** — which is what
  `pilgrim` already does, and the main reason its shell differs today.

**Recommendation: resequence `shell.js` to after Phase 3**, when the shape the shared shell has to
serve is actually known.

### 11.5 Legacy screens moved out of the live folders — done

35 unimported `legacy-*.js` files moved from `js/views/` to `js/_legacy/`, each folder carrying a
README explaining the standing "hidden, not deleted" rule. `js/views/` now lists only live screens:

| App | Live | Legacy |
| --- | ---: | ---: |
| `operations-manager` | 8 | 11 |
| `system-admin` | 6 | 14 |
| `warehouse-staff` | 15 | 4 |
| `checkin-staff` | 9 | 2 |
| `airport-coordinator` | 8 | 4 |

(`js/views/` → `js/_legacy/` is the same depth, so their relative imports still resolve;
`build-check` confirms it.)

### 11.6 Where Phase 1 stands

| Item | Status |
| --- | --- |
| `shared/ui/router.js` | done — 13 apps |
| `shared/ui/format.js` | done — 9 departure apps |
| `shared/ui/base.css` + `components.css` | **4 of 9 apps**; 5 deferred (§11.3) |
| `shared/ui/shell.js` | **not done** — resequence after Phase 3 (§11.4) |
| `js/_legacy/` | done — 35 files |

Phase 2 (one status language) is unblocked and can start now: it depends on `format.js`, which
is done.


---

## 12. The action ladder — what shipped

Landed 2026-12-02. `npm run check` green — **328 unit/e2e tests + 11 todo**; `npm run test:browser`
green — **22/22**. No service, RBAC rule or bag status touched.

This is the **buttons-and-forms slice of Phases 4 and 5**, taken out of order because it needs
neither Phase 2's status language nor Phase 3's dashboard. The wizard half of Phase 5 (step
headers, collapsing completed cards) is **not** here and is still open.

### 12.1 Two new shared modules

| | What it is |
| --- | --- |
| `shared/ui/actions.css` | The layout vocabulary: `.action-bar` / `.action-alt`, `.is-current` + `.step-hint`, `.overflow*`, `.form-grid`, `.filter-head` / `.filter-bar`, `.bulk-bar`, `.row-actions`. All tokens, so it needs no dark override of its own. Linked by all nine departure apps **after** the app stylesheet and **before** `theme.css`. |
| `shared/ui/overflow.js` | The ⋯ menu. `overflowHtml({items})` + `mountOverflows(root)`. |

The decision that made the rollout cheap: **an overflow item keeps whatever `data-*` attribute the
view already wires**, so moving a button into a menu is a markup move, not a rewiring job. Falsy
entries are dropped, so a view can write `cond && { label: … }` inline and never guard.

### 12.2 The three rules, and where they bit

1. **One `btn-primary` per screen.** Per-row and per-card actions are never the screen's primary.
2. **Rare and destructive actions live behind a ⋯.** Ops → Flights rendered **five visible
   `Cancel flight` buttons**, each one tap from a fan-out that notifies eight roles and every
   affected traveller. Now: five ⋯.
3. **A bulk state change is not a filter.** It gets its own band, the count in the label
   (`Verify all 7 matched`, not `Verify all matched`), and a confirm step.

### 12.3 Per app

| App | Change |
| --- | --- |
| `checkin-staff` | Assignment cards lead with the **next step as a verb** (`Start route`, `Confirm identity`, `Hand to Transport`); `Open in Maps` demoted to an icon. Mid-flow, only the card you are on carries the primary — `currentStep()` derives it from `countMatch()`, which the view already read. Per-bag re-scan / damaged-tag / leave-with-traveller into a ⋯. Identity fields into a `.form-grid`. |
| `operations-manager` | Flights: one `Bags & details` per card, Edit cut-off + Cancel flight in the ⋯; held bags outrank both and become the card's action. Exceptions: filters behind one **Filters** button carrying an active count; Assign / Add note / Escalate into the ⋯. Areas, Staff, Closure: row actions into the ⋯, action bars. |
| `backend-team` | Data collection: `Sync Nusuk` the one primary, a **bulk band** with the count and a confirm, filters on their own row, one button + ⋯ per table row (`rowActions()` never drops an applicable action — a mismatch that is *also* verifiable from flight data offers both). Tags: Import → Assign → Release stay visible as a sequence; only the step that can run next carries weight. |
| `transport` | Per-row `Dispatch` demoted. The three dead `0 bag(s) waiting` rows gained the Phase 4 line: *"Bags appear here once Check-in Staff hand them over at this area's pickup point."* Staff row actions into the ⋯. |
| `warehouse-staff` | Per-truck and per-bag primaries demoted; each screen's one action keeps the primary, with its explanatory hint moved above the button rather than beside it. |
| `airport-coordinator` | Per-truck / per-flight / per-voucher primaries demoted across incoming, seal, offload, handover, voucher. |
| `system-admin` | Accounts and Integrations row actions into the ⋯. |
| `pilgrim`, `window-monitor` | Almost nothing needed — both were already one-primary-per-screen. The mobile app had the discipline the desk apps lacked. |

### 12.4 Four defects found by clicking

Two were in the new shared component, and only showed up once it was used in anger:

1. **Menus were clipped by `.table-wrap`.** An absolutely-positioned menu is cut off by any
   scrolling ancestor — the last account row lost *Disable account* entirely. The menu is now
   `position: fixed`, placed by JS, flipping above the trigger when there is no room below.
2. **Any scroll closed the menu — including the scroll a click inside it causes.** It now
   *repositions* on scroll and closes only when the trigger leaves the viewport.
3. **The scanner said "All tags scanned ✓" over rows reading `Waiting for Backend tag`.**
   `nextTarget()` returning null meant two different things and the hint assumed the happy one.
4. **Check-in → Handover linked to `#/checkin`**, a route guarded to `#/` by `LEGACY_PATHS`, so it
   silently dumped the user on Assignments.

### 12.5 Test changes

Three browser checks clicked buttons that now live behind a ⋯. The move is intentional, so
`tests/e2e/apps.spec.js` gained a `clickInOverflow()` helper that opens the menu first — as a
person does — rather than weakening the assertion. One gratuitous copy change was reverted so the
spec's wording assertion stays meaningful.

### 12.6 Still open

- **The wizard half of Phase 5**: step headers, one step expanded, completed steps collapsed. The
  long flows still show every card at once — the ladder now says which one to act on, which is as
  far as this pass goes.
- **Phase 3's "zero is not news"**: Ops → Exceptions still shows four tiles reading `0`, and
  Check-in → Handover eight.
- **The 12 unimported view files** (3,812 lines) still sitting in live `js/views/` folders — §11.5
  moved only the files already *named* `legacy-*.js`. Four of them carry the only eslint errors in
  the repo's app folders. See `docs/workflow-simplification-analysis.md` §5.3 C1.
