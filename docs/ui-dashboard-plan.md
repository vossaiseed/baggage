# Dashboard UI/UX plan — consistency, collapsible sidebar, button alignment, mobile

Status: **built (phases A–F) on branch `feat/ui-dashboard-shell`, not yet merged.** Decisions taken: bottom tab bar + More on phones · rail by default on 1024–1279 px laptops · "Do this next" built · Check-in and Airport included, Traveler later. Written after measuring every role's home at 1440 px (desktop), 900 px (tablet) and 390 px (phone) with demo data.
Builds on `docs/ui-simplification-plan.md` (Phases 2–5, still open) and `docs/sidebar-production-readiness.md` (§3.4, §4, §5). It does not change a service, an RBAC rule or a bag status — presentation only, `npm run check` green at every phase.

## 1. What was measured

Eight apps (Backend, Check-in, Transport, Warehouse, Airport, Ops, Monitor, Admin) × three widths. Horizontal overflow is **0 px everywhere** — the earlier mobile work holds. The problems are elsewhere.

| # | Finding | Where | Evidence |
|---|---|---|---|
| F1 | **Airport phone top bar is broken.** "End shift" sits on top of the Departure/Arrival/Both switch; DEMO, JED badge and the clock stack in a column | Airport, ≤480 px | screenshot `airport-coordinator-phone.png` |
| F2 | **Check-in phone top bar wraps badly.** DEMO badge is clipped, "All areas" breaks over two lines, three controls squeezed in | Check-in, ≤480 px | `checkin-staff-phone.png` |
| F3 | **No sidebar collapse button anywhere.** Width decides everything: ≥1024 full (240 px), 768–1023 icon rail, ≤767 a horizontal strip. A desktop user cannot get the space back; a tablet user cannot see the labels | all | no toggle element exists (`sidebar-production-readiness.md` §5.3) |
| F4 | **Phone nav strip is clipped with no hint it scrolls.** Only 2–3 of 5–8 items are visible; "Tags", "Seal c…" are cut mid-word. No fade, no "More" | all except Monitor | `backend-team-phone.png`, `airport-coordinator-phone.png` |
| F5 | **Icon rail has no labels or tooltips for sighted users** (accessible names exist, tooltips do not). Eight identical-looking icons on Transport | ≤1023 px | `transport-rail.png` |
| F6 | **Sidebar width drift**: 240 px in 7 apps, **250 px in Airport**; top-bar row 56 vs 64 px; nav item height **36 px** (target 44 on touch) | Airport; all | measured `sidebarW`, `navItemH` |
| F7 | **Page-header action alignment differs by app and by width.** Ops "New flight": top-right on desktop, left under the subtitle on phone. Other screens put the action below the title at every width | Ops vs rest | `operations-manager-desktop/phone.png` |
| F8 | **Card actions are misaligned.** "Bags & details" is a 200 px outlined button at the left and the **⋯ menu is 1100 px away at the far right** (desktop); on phone the button goes full width and ⋯ is centred underneath. The ⋯ is not visually tied to the button | Ops flight cards | same |
| F9 | **Form rows are stacked and full-width.** Dispatch: two full-width selects then a small *secondary-looking* "Send truck to selected" — the one action that matters is the quietest thing on the card | Transport | `transport-rail.png` |
| F10 | **Segmented controls and chips are under touch size**: Live/Cancelled/Closed/All and Departure/Arrival/Both measure < 40 px high (Ops: 4, Airport: 3 controls) | Ops, Airport | `under40`, `tiny` in the audit |
| F11 | **Tiles show zeros as if they were news.** Airport has six tiles all "0"; Backend shows "Manifest gaps 0" in green next to real work. Tile grids also orphan: 4 + 2 leaves a blank half-row | Airport, Backend | `airport-coordinator-desktop.png` |
| F12 | **No "what do I do next?"** Home screens are numbers and lists; the plan's §5 "Do this next" card is not built | all | `ui-simplification-plan.md` §5 |
| F13 | Brand lockup disappears on phone (`.brand{display:none}`), so the only identity cue is a DEMO badge | all ≤767 px | `backend-team-phone.png` |
| F14 | Breakpoint code is copy-pasted: five different ≤767 blocks, `navHtml` ×6 variants, `mountShell` ×9 (`sidebar-production-readiness.md` §5.4) | CSS/JS | — |

## 2. Design rules (the whole plan in six lines)

1. **One shell.** One sidebar/top-bar contract (`shared/ui/sidebar.css` + `nav.js`), identical dimensions, in every app. Apps differ only in accent and menu items.
2. **The user controls the sidebar.** Collapse/expand button, remembered per device. Width only sets the *default*.
3. **Phone gets a bottom tab bar**, not a scrolling strip: four primary destinations + **More**.
4. **One page-header, one action row.** Title left, the single primary action right (desktop) / full-width and last (phone). Secondary actions sit **next to** the primary, never across the page.
5. **Every tap target ≥ 44 × 44 px on touch**, ≥ 36 px on desktop; one button height scale for the whole suite.
6. **Home = the next action.** Counts that are zero are quiet; counts that need someone are loud and clickable.

## 3. The plan, in phases

Each phase ships on its own branch, passes `npm run check` + `npm run test:browser`, and gets before/after screenshots (`npm run shots`).

### Phase A — Fix what is broken today (small, low risk, do first)
* **F1/F2:** top bar contract on phone: `.topbar-identity` shows **one** line (badge + context, truncated with ellipsis); the shift clock, mode switch (Departure/Arrival/Both), End shift and DEMO badge move into the **account menu** at ≤480 px. Nothing may overlap — enforced by a test (§5).
* **F6:** one sidebar width (240 px) and one top-bar height (56 px) as CSS variables `--sidebar-w`, `--topbar-h`, `--rail-w: 72px`; Airport's 250/64 removed.
* **F10:** `.segmented` and `.chip-btn` min-height 40 px (44 px on `pointer: coarse`).
* Nav item height 36 → 40 px desktop, 44 px coarse; `100dvh` instead of `100vh` for the sidebar.
* **Files:** `shared/ui/base.css`, `appbar.css`, each app's `tokens.css`/shell CSS for Airport and Check-in; `tests/e2e/sidebar.spec.js`.

### Phase B — Collapsible sidebar (the button you asked for)
* **Toggle button** at the top of the sidebar, next to the logo: `‹` collapses to the 72 px icon rail, `›` expands. `aria-expanded`, `aria-controls`, visible label "Collapse menu" as tooltip; keyboard shortcut `[`.
* **Defaults by width:** ≥1280 expanded · 768–1279 collapsed (rail) · both overridable by the user. The choice is saved in its **own** key `rabel_nav` (`'expanded' | 'collapsed'`), not in `rabel_v7`, so "Reset demo data" cannot change it (same reason as `rabel_theme`).
* **Rail that is readable (F5):** every icon keeps its native `title` tooltip for the mouse, and a styled label appears on keyboard focus, the active item keeps its accent bar, and nav **count badges** show on the icon (e.g. Exceptions 3).
* **Tablet overlay:** on 768–1023 px, expanding the rail opens the full menu **over** the content (with a scrim, Esc closes) so the page does not reflow under the user's hands.
* **Smooth, not jumpy:** 180 ms width transition on `grid-template-columns`; honours `prefers-reduced-motion`.
* **Files (new):** `shared/ui/sidebar.css` (single source of truth for sidebar/rail/overlay), `shared/ui/nav.js` (`mountNav({items, storageKey})`: renders `<ul>/<li>`, toggle, tooltips, badges, `aria-current`, focus handling). Each app's `navHtml()` becomes a one-line call. `mountShell` is **not** rewritten (plan §11.4 says it is a design job) — only its sidebar markup moves.

### Phase C — Phone navigation (F4, F13)
* **≤767 px: bottom tab bar**, fixed, safe-area aware, 56 px high: the first **four** menu items + **More** (opens a bottom sheet with the rest, labelled and grouped). Active tab filled with the accent. This follows `sidebar-production-readiness.md` §3.4.
* Page content gets matching bottom padding so nothing hides behind the bar; toasts move above it.
* The **logo + "Check In"** return to the phone top bar (mark only, 28 px), so people know where they are (F13).
* Per-role choice of the four: Backend (Dashboard, Data collection, Tags, Boarding pass | More: Manifest) · Check-in (Assignments, Exceptions, Handover | More) · Transport (Dispatch, Collection trips, Airport trips, Drivers | More: Trucks, Window board, Reports) · Warehouse (Monitor, Receiving, Screening, Loading | More: Upcoming, Holding, Exceptions) · Airport (Dashboard, Incoming trucks, Offload, SGS handover | More: Seal check, Voucher, Exceptions, Handover) · Ops (Flights, Forecast, Exceptions, Areas | More: Staff, Reports, Closure) · Admin (Accounts, Roles, Integrations, Audit | More: Airline policy). Declared as data in each app's nav list (`primary: true`), not in CSS.
* Window Monitor is unchanged (it has no sidebar by design).

### Phase D — One button and page-header system (F7, F8, F9)
* **`.page-head`**: `[title + subtitle] … [actions]`. Desktop: actions right, baseline-aligned with the title. ≤767 px: actions wrap under the subtitle, the primary **full width**; secondary actions become a ⋯ at the end of the same row.
* **`.card-actions`**: primary and secondary buttons **grouped together at the right** of the card footer (desktop) and as a full-width row (phone); the ⋯ is the **last item of that same group**, 40 × 40, never floating alone (fixes the 1100 px gap).
* **`.form-row`**: label + control pairs align on a grid (2 columns ≥768 px, 1 column on phone); the submit button is **`btn-primary`** and sits at the end of the row. Dispatch's "Send truck to selected" becomes the card's primary action and is **disabled with a reason** until at least one stop is ticked ("Tick a building first").
* **Button scale** (tokens in `shared/ui/actions.css`): `--btn-h: 40px` / `44px` coarse; small `32px` only inside tables; icon buttons are square at that height; one corner radius; same padding. Destructive stays behind ⋯ or a confirm (existing rule).
* **Sticky action bar on phone** for long forms (check-in weights, dispatch): the primary stays visible above the tab bar.
* The existing action-ladder rules (one `btn-primary` per screen, ⋯ for rare, bulk bar) stay — this phase only fixes *where* they sit.

### Phase E — Dashboards that guide (F11, F12; engagement)
This is `ui-simplification-plan.md` Phase 3, scoped to what the audit found.
* **"Do this next" card** at the top of every role's home: one sentence + one button, computed from data the services already expose (e.g. Backend: "10 travelers wait to be verified → **Match & verify**"; Airport: "SV 1821 truck arrives in 40 min → **Prepare seal check**"; nothing to do → "You're all caught up" with the next expected event/time).
* **Tiles are links.** Clicking a tile opens the list behind it, pre-filtered. **Zero is quiet** (grey, no colour, no tile border emphasis) and tiles at zero collapse into one line "Nothing waiting: En route 0 · Seal check 0 · …" — fixes Airport's six zeros and the orphan half-row. Colour = needs action only (amber/red), green only for "done".
* **Empty states say what happens next** ("No trucks on the way. Trucks appear here when the Transport Manager departs a run.") with a link to the relevant screen.
* **Progress that feels alive:** per-flight progress bar already exists on Ops; add the same "x of y done" ring to Check-in and Warehouse homes; success toast with the *next* step after each completed action ("Receiving complete — 12 bags ready for screening → Screen now").
* **Nav badges** (Phase B hook): Exceptions, Handover, Receiving show open counts — tells a user where to go without opening each screen.
* **Loading:** skeleton rows instead of blank space while a screen renders (cheap, avoids layout jump).
* Not in this phase: the wizard half of Phase 5, 13 statuses → 6 places and 5 tones (`ui-simplification-plan.md` Phase 2). Recommended **after** this plan, because it touches every status chip.

### Phase F — Tests, docs, screenshots
* `tests/e2e/sidebar.spec.js` extended (see §5); `npm run shots` re-run into `docs/baseline-ui/` for before/after.
* CLAUDE.md "Shell chrome" section: the new contract (`sidebar.css`, `nav.js`, `rabel_nav`, tab bar, `.page-head`, `.card-actions`, `.form-row`, button scale).
* `docs/sidebar-production-readiness.md` §5.3 marked done; `docs/ui-simplification-plan.md` §12.6 updated.

## 4. Order, size and risk

| Phase | What the user sees | Size | Risk |
|---|---|---|---|
| A | Phone top bars stop breaking; consistent widths | S (~1 day) | Low |
| B | Collapse button, readable rail, badges | M (~2 days) | Medium: 8 shells share the markup; Check-in/Airport/Pilgrim keep their own dropdowns |
| C | Bottom tab bar + More on phones | M (~2 days) | Medium: body padding, toasts, keyboard overlap on iOS |
| D | Aligned buttons and headers everywhere | M–L (~3 days) | Medium: touches many views; do per app, one app per commit |
| E | "Do this next", quiet zeros, clickable tiles | L (~3–4 days) | Medium: needs a "next action" rule per role |
| F | Tests + docs | S | Low |

Recommended order: **A → B → C → D → E → F**. A can ship alone today; B+C answer the sidebar and mobile asks; D answers button alignment; E is the engagement work.

## 5. How it will be verified (so it cannot regress)
Playwright, per app, at 1440 / 900 / 390 px:
* no horizontal overflow (exists);
* **no two interactive elements in the top bar overlap** (bounding boxes) — would have caught F1/F2;
* toggle exists on ≥768 px, changes the width 240 ↔ 72, survives reload (`rabel_nav`), and the choice does not change when "Reset demo data" runs;
* rail items have a tooltip and an accessible name; focus order and `aria-expanded` correct; Esc closes the tablet overlay;
* phone: tab bar visible, four tabs + More, **every** menu item reachable, last content row not hidden behind the bar;
* every visible button/tab ≥ 44 px on a coarse-pointer context, ≥ 36 px otherwise;
* in a `.page-head` and `.card-actions` the primary button is the right-most/last element, and the ⋯ is within 16 px of its sibling button;
* screenshots light + dark.
Unit tests untouched (no service changes); `npm run check` stays green throughout.

## 6. Decisions needed before building
1. **Phone navigation:** bottom tab bar + More (recommended; thumb-reachable, no clipping) — or keep the scrolling strip and only add a fade + scroll hint?
2. **Default sidebar state on laptops (1024–1279 px):** collapsed rail (more room for tables, recommended) or expanded?
3. **Scope of Phase E:** build the "Do this next" card and quiet zeros now, or stop after A–D and do status language (Phase 2 of the simplification plan) first?
4. **Apps with their own dropdown shells** (Check-in, Airport, Traveler): include them in the shared nav/tab bar now (recommended — they are where the worst phone bugs are), or leave Traveler for later?
