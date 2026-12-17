# The sidebar — what it needs to be production-ready

> Analysis, 2026-12-10. Measured against the running apps at three viewports, not read off the CSS.
> Scope: the **primary navigation** of the 7 departure apps that have a sidebar. `pilgrim` (bottom
> tab bar) and `window-monitor` (no nav, one board) are in scope only as precedent.
>
> This is a **presentation-layer** plan: no service, RBAC rule or bag status is touched, and
> `npm run check` must stay green at every step — the same contract as
> [`ui-simplification-plan.md`](./ui-simplification-plan.md), whose §11.4 this extends.

---

## 1. The finding in one sentence

The sidebar is fine on a 1440px desktop and **structurally broken below 1024px** — the responsive
rules were written against markup that does not exist, so on a phone the nav is a 309px vertical
block above the content instead of the horizontal strip the CSS intends, and in two apps it drags
the whole page into horizontal overflow.

Everything else on this list is polish. Section 3 is not.

---

## 2. What was measured

Four apps driven through a real Chrome at 1440×900, 900×800 and 390×844, signed in, on their
home route. Numbers below are from that run.

| | desktop 1440 | tablet 900 | phone 390 |
| --- | --- | --- | --- |
| Sidebar width | 240px (250 in `airport-coordinator`) | **72px icon rail** | 390–**784px** |
| Nav labels | shown | **hidden** | shown |
| Accessible name when labels hidden | — | **none** (no `title`, no `aria-label`) | — |
| Nav item height | 36px | 36px | 36px |
| Nav markup | `<div>` of `<a>` — **not a list** | same | same |
| Content starts at y= | 64px | 64px | **285–378px** |
| Horizontal page overflow | no | no | **yes in 2 of 7 apps** |

Per app at 390×844 (`document.scrollWidth` vs a 390px viewport):

| App | doc width | sidebar width | content top | overflows |
| --- | ---: | ---: | ---: | :--: |
| `operations-manager` | 390 | 390 | 378 | no |
| `transport` | 390 | 390 | 338 | no |
| `backend-team` | 390 | 390 | 338 | no |
| `system-admin` | **624** | 624 | 285 | **yes** |
| `warehouse-staff` | **784** | 784 | 370 | **yes** |

---

## 3. P0 — broken, and cheap to fix

### 3.1 The mobile nav strip has never worked

`@media (max-width:767px)` turns `.sidebar` into `flex-direction:row` so the nav becomes a
horizontal scrolling strip. It cannot work, because `.sidebar` has only **two** children:

```html
<nav class="sidebar">
  <div class="brand">…</div>
  <div class="stack gap-1" id="nav-list"> <a class="nav-item">…</a> ×7 </div>
</nav>
```

Making `.sidebar` a row puts *the brand beside the nav list*. The seven links stay in
`#nav-list`, which is still `.stack` — a **column**. So on a phone a Warehouse Manager gets the
brand on the left and a 7-item vertical menu on the right, 309px tall, before any content.

**Fix.** The rule has to target the list, not its container:

```css
@media (max-width:767px){
  .sidebar{flex-direction:row;align-items:center;gap:var(--s3);overflow-x:auto;…}
  .sidebar .brand{display:none}              /* the topbar already says who/where you are */
  .sidebar #nav-list{flex-direction:row;gap:var(--s2)}
}
```

One line of CSS per app today — or zero, if 3.4 lands instead.

### 3.2 Two apps overflow the viewport horizontally

`shared/ui/appbar.css` pins `.topbar{flex-wrap:nowrap}` with `.topbar-actions{flex:0 0 auto}`
(deliberately — it is what holds the action cluster to the right edge at every width). Combined
with a grid item's default `min-width:auto`, the topbar's **min-content** width becomes the floor
for the whole single-column shell: 784px in `warehouse-staff` (warehouse badge + shift timer +
bell + theme + chip), 624px in `system-admin`.

**Fix**, in `shared/ui/base.css` and the four forked copies:

```css
#app-shell > *{min-width:0}                        /* a grid item may be narrower than its content */
@media (max-width:767px){ .topbar{flex-wrap:wrap;row-gap:var(--s2)} }
```

The `nowrap` rule earns its keep above 768px, which is the width the markup contract in
`CLAUDE.md` was written for. Below that, wrapping is the correct behaviour and the contract
should say so.

### 3.3 The 72–1023px icon rail has no accessible name

Between 768px and 1023px — tablet landscape, and any half-screen window on a laptop — labels are
`display:none` and **nothing replaces them**: no `title`, no `aria-label`, no tooltip. A Warehouse
Manager sees seven unlabelled glyphs, two of which (Receiving / Loading) are near-identical boxes.
A screen-reader user hears the icon's absence, i.e. nothing.

This is the one item on this page that is a straightforward accessibility defect rather than a
judgement call.

**Fix.** Whichever collapse survives §3.4, every collapsed item needs its label as an accessible
name and a visible tooltip:

```js
`<a class="nav-item" href="${hash}" title="${label}" aria-label="${label}">`
```

`title` alone is not enough (no keyboard, no touch); `aria-label` alone is not enough (sighted
mouse users). Both, or don't collapse.

### 3.4 Recommended: stop collapsing, start tab-barring

The plan already intends this (§11.4: *"Phase 5 turns the field apps' sidebar into a bottom tab
bar below 768px — which is what `pilgrim` already does"*). Doing it now resolves 3.1 and 3.3
together and deletes the breakpoint that causes both:

| Width | Nav |
| --- | --- |
| ≥ 1024px | sidebar, 240px, labels shown |
| 768–1023px | sidebar, 240px, labels shown — **no icon rail** (the content area loses 168px it can afford) |
| ≤ 767px | **bottom tab bar**, thumb-reachable, labels under icons |

A bottom tab bar comfortably carries 3–5 items, so apps with more need a "More" item — which is
the same decision the action ladder already made for `⋯` overflows, and `shared/ui/overflow.js`
can be reused rather than rebuilt.

---

## 4. P1 — production hygiene

| # | Issue | Why it matters | Fix |
| --- | --- | --- | --- |
| 4.1 | Nav is a `<div>` of `<a>`, not `<ul>/<li>` | A screen reader cannot say "list, 7 items", and nothing announces position | `<ul class="nav-list"><li><a class="nav-item">` — CSS unchanged except `list-style:none` |
| 4.2 | Nav items are **36px** tall | Below the 44px touch target every mobile HIG asks for. The roles that work on a phone or a gloved tablet (check-in, warehouse) are exactly the ones this hurts | `min-height:44px` at `≤1023px`; keep 36px on desktop pointer |
| 4.3 | `.sidebar{height:100vh}` | On mobile Safari/Chrome `100vh` excludes the collapsing URL bar, so the sidebar is taller than the screen | `height:100dvh` with a `100vh` fallback line above it |
| 4.4 | `#nav-list.innerHTML = navHtml()` on **every** route change | Rebuilds 7 DOM nodes and re-runs `lucide.createIcons()` to change one attribute | Toggle `aria-current` in place. *Not a focus bug today* — `shared/ui/router.js:97` moves focus to `main#app` on navigation — but it is why icons flash on fast nav |
| 4.5 | `.brand-ar` means two different things | It is an Arabic subtitle in `checkin-staff` / `airport-coordinator` / `pilgrim`, and an **English role name** ("Backend Team", "Transport", "Operations") in the other six — same class, 10px either way | Two classes: `.brand-sub` (role, `--fs-xs`) and `.brand-ar` (Arabic, `--fs-xs`, `lang="ar"` `dir="rtl"`). 10px is below the legibility floor for either |
| 4.6 | No `lang`/`dir` on the Arabic string | A screen reader reads Arabic with an English voice | `<span class="brand-ar" lang="ar" dir="rtl">` |
| 4.7 | No focus-visible style distinct from hover | `.nav-item:hover` and keyboard focus look identical | `.nav-item:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}` |

---

## 5. P2 — the design job

These change what the sidebar *says*, not whether it works. They belong with Phase 3/5, when the
"Do this next" home screens land and the shape of the shell is actually known.

### 5.1 The sidebar shows no workload

Seven labels, no numbers. The Ops Manager cannot see from the nav that **Exceptions** has 4 open;
the Warehouse Manager cannot see that **Receiving** has a truck at the gate. Every production ops
console puts the count in the nav, because the nav is the thing that is always on screen.

The read models to drive it already exist and are already called by the home screens —
`exceptionSummary`, `receivingQueue`, `screeningQueue`, `loadingQueue`, `holdingQueue`. The work
is a `count` on the nav item and a refresh on the same 15s poll the shells already run.

Guardrail: a count is a number, not a dot. Use the five named tones from Phase 2 — a red
Exceptions badge must mean the same thing as a red chip in the table.

### 5.2 Eleven flat items in `airport-coordinator`

Its `NAV_GROUPS` already carries the grouping (`departure` / `arrival` / ungrouped) and already
filters by the focus switch — but renders the groups **flattened, with no headings**. The data
is there; only the `<li role="presentation">`-style group label is missing. Ops (7), Transport
(7) and Warehouse (7) would also read better as 2–3 titled groups than one list.

### 5.3 No user-controlled collapse — **DONE** (see `docs/ui-dashboard-plan.md` Phase B: `shared/ui/nav.js`, key `rabel_nav`)

Collapse is width-driven only. A dispatcher on a 1280px laptop who wants more table width cannot
get it. If §3.4 removes the automatic rail, an explicit toggle (persisted in its own
`rabel_nav` key, *not* `rabel_v7` — same reasoning as `rabel_theme` in `CLAUDE.md`) becomes the
way to get a rail, and then the rail is a deliberate choice with tooltips rather than an ambush.

### 5.4 Drift between the seven copies

| Thing | Versions |
| --- | ---: |
| `#app-shell` sidebar column | 240px ×6, **250px** ×1 |
| `#app-shell` topbar row | `minmax(56px,auto)` ×5, `minmax(64px,auto)` ×2 |
| The `@media (max-width:767px)` block | **5 different versions** of the same 6 lines |
| `navHtml()` | 7 apps, 6 versions |
| `mountShell()` | 9 apps, 9 versions |

The ≤767px block is the one that matters: `system-admin` pins the topbar row to a fixed `56px`
(everyone else `auto`), `warehouse-staff` and `airport-coordinator` dropped
`.topbar{height:auto}`, `operations-manager` dropped `main#app{padding}`. **Every one of those
is an accidental deletion during the fork, not a decision** — and 3.2 is the bug they produced.

---

## 6. What to build, and in what order

The plan's §11.4 is right that **`shared/ui/shell.js` is a design job, not an extraction**, and
nothing here changes that. But the *nav list* is not the shell — it is the one part that really
is near-identical across six of the seven apps, and it is where every defect above lives.

### Step 1 — `shared/ui/sidebar.css` (P0 + P1 CSS)

One stylesheet linked by the seven sidebar apps **after** their own `base.css`, exactly as
`actions.css` already is. It carries only the nav: the shell grid stays where it is. This is the
§11.3-safe move — it adds rules at the end of the cascade instead of reordering 934 colliding
ones.

Fixes 3.1, 3.2, 4.2, 4.3, 4.7 and freezes 5.4 for the nav. No JS change, no markup change.

### Step 2 — `shared/ui/nav.js` (P0 a11y + P1 semantics)

```js
navListHtml(items, { path, counts })   // <ul><li><a class="nav-item" …>
markCurrent(root, path)                // toggles aria-current in place, no innerHTML
```

Six `navHtml()` implementations collapse into six one-line calls. `airport-coordinator` keeps its
group filter by passing the already-filtered items — *the difference is a parameter, not a fork*,
the same rule `format.js` and `makeCountdownClass` already follow. Fixes 3.3, 4.1, 4.4 and makes
5.1 a one-field change later.

### Step 3 — the bottom tab bar at ≤767px (3.4)

Lands with Phase 5 as already sequenced. `pilgrim`'s `.tabbar` is the reference implementation and
should move into `sidebar.css` rather than be rewritten.

### Step 4 — counts and groups (5.1, 5.2)

After Phase 3, when the home screens have settled what each role's "next action" is — a nav count
that disagrees with the home card is worse than no count.

### Explicitly not now

* `shared/ui/shell.js` — unchanged from §11.4.
* Merging the five forked `base.css`/`components.css` — unchanged from §11.3. Step 1 is additive
  precisely so it does not need that merge.

---

## 7. How to know it worked

* `npm run check` green at every step — the existing contract.
* `npm run shots` before and after. It is a **record, not a gate**, so add real assertions:
* Three new browser checks in `tests/e2e/apps.spec.js`, one per failure this analysis found:
  1. at 390×844, `document.scrollWidth === window.innerWidth` for all seven apps;
  2. at 390×844, `main#app` starts above y=200 (the nav is a strip, not a block);
  3. at 900×800, every `.nav-item` has a non-empty accessible name.

Those three are the difference between "the sidebar looks fixed" and "the sidebar cannot silently
re-break", which is the actual definition of production-ready here.
