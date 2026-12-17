# One account per role — plan

**Goal.** For testing, every login role has exactly **one** staff account, so a tester signs in as `CHK-001`, `TM-001`,
`WM-001`, `BE-001`, `APC-001`, `MON-001`, `OPS-001` or `ADM-001` and never has to ask "which Check-in user do I use?".
Nothing is deleted: the extra accounts are disabled, because bags, scans, trips and the audit trail name them.

Status: **built** with decisions 1 (all-areas `CHK-001`) and 2 (second-account block on). Decision 3 (switch role from the account menu) is not built.

---

## 1 · What exists today (checked in the code and the live database)

| Role | Seeded accounts | Why there is more than one | Needed for testing? |
| --- | --- | --- | --- |
| Check-in Staff | `CHK-001` Aziziyah · `CHK-002` Al-Awali · `CHK-003` Shisha | Check-in is **scoped to one collection area** (`rbac.js` scope `area`, matched on `user.area_id`) | **This is the only real problem** — see section 2 |
| Warehouse Manager | `WM-001`, `WM-002` | Both at `WH-MAKKAH`; `WM-002` adds nothing but the "two managers share a warehouse" test | No |
| Airport Coordinator | `APC-001` (JED), `APC-002` (MED) | `MED` has no flights; every bag is booked with airport `JED` | No |
| Transport Manager | `TM-001` (+ `TS-001`, `TS-002`, already Disabled) | Transport Staff was retired | Already done |
| Backend, Window Monitor, Ops, Admin | one each | — | Already done |

Two facts that shape the plan:

* **Staff accounts are not stored in the database until someone changes one.** The live `staff_users` table is empty;
  every browser builds the accounts from `BASE_USERS` (`shared/seed/baseAccounts.js`) and keeps them in its own saved
  copy. So the change has to reach **old saved copies through a migration**, not only through the seed.
* The live database has **1 collection assigned to `CHK-003`**. It must move to the one remaining check-in account.

## 2 · The one design question: check-in is area-scoped

With a single check-in account, an area-scoped user would see **one** of the three areas and the other two areas' travelers
could never be checked in. Three ways out:

| Option | What it is | Verdict |
| --- | --- | --- |
| **A — one account covers all areas** (flag `all_areas` on the user) | The check-in screens show every area's flights. `ROLE_PRESETS` is unchanged; per-area staff stays possible for a real deployment | **Recommended** |
| B — keep `CHK-001` on Aziziyah and put every demo traveler in Aziziyah | No code change, but travelers in other areas can never be tested and Ops → Areas stops being meaningful | Rejected |
| C — keep three accounts | Does not meet the goal | Rejected |

## 3 · Target state

| Login | Account | Scope |
| --- | --- | --- |
| Backend Team | `BE-001` Khalid | all |
| Check-in Staff | `CHK-001` Omar | **all areas** (`all_areas: true`, `area_id: null`) |
| Transport Manager | `TM-001` Rashid | all |
| Warehouse Manager | `WM-001` Faisal | `WH-MAKKAH` |
| Airport Coordinator | `APC-001` Salman | `JED` |
| Window Monitor | `MON-001` Noor | all, read-only |
| Ops Manager | `OPS-001` Layla | all |
| System Admin | `ADM-001` Zaid | all |
| Traveler | not an account — signs in with a Nusuk ID or booking ref + passport | own |

Disabled, with reason "Merged into … for testing": `CHK-002`, `CHK-003`, `WM-002`, `APC-002`. PIN stays `1234`, 2FA `123456`.

## 4 · Build, in order

**Phase 1 — the all-areas rule** (`shared/rbac.js`)
* In `scopePredicate`, a user of an `area`-scoped role with `all_areas: true` gets `() => true` for the collections that
  `SCOPE_RULES.area` already lists. Nothing else widens: a collection that is not in that list stays hidden.
* Warehouse and airport scoping are **not touched**.

**Phase 2 — everything that picks "my area" from `user.area_id`**
* `travelerService.bookCollection` — choose the collector among staff whose `area_id` matches **or** who have `all_areas`.
* `checkinService.listAssignments` — the route order uses one area centre; compute it **per group from the assignment's own
  area**, not from the user's.
* `checkin-staff/js/api.js` (session `areaName`) and `views/dashboard.js` (subtitle) — show "All areas".
* `staffService.createStaff` / `moveArea` — a check-in account needs an area **or** `all_areas`.
* `areaService.listAreas` (`checkinStaff` count) and Ops → Staff area column — an all-areas account counts in every area.

**Phase 3 — seed and migration**
* `BASE_USERS`: drop `CHK-002`, `CHK-003`, `WM-002`, `APC-002`; `CHK-001` gets `all_areas: true` and no `area_id`.
* New append-only migration `006-single-account-per-role.js` (same pattern as `004`): idempotent; disables the four accounts
  with a reason; sets `CHK-001.all_areas = true` and clears its `area_id`; repoints `check_in_staff_id` on assignments (and
  any other record that names a disabled account as the *current* owner) to `CHK-001`. Old scans, audit rows and status
  history keep their actor.
* Every device makes the same edit, so two devices migrating at once merge without a clash.

**Phase 4 — keep it from coming back** (optional, decision 2)
* Config `singleAccountPerRole` (default **on**, in `shared/config.js`). `createStaff` and `enableStaff` refuse a second
  **active** account in a role and say why. Off = today's behaviour, for a real deployment.
* `seed/validate.js` gets the invariant "at most one active account per login role" when the flag is on.

**Phase 5 — screens**
* Admin → Accounts and Ops → Staff: Disabled accounts hidden behind **Show disabled (n)**.
* The login screens keep offering no demo accounts (project rule); the IDs live in the guides.

## 5 · Tests

* **Unchanged:** everything that uses `CHK-001`, `WM-001`, `APC-001` (almost all of the suite — only 9 lines in 5 files name
  an account that goes away: `helpers.js`, `checkin.test.js`, `transportService.test.js`, `staffService.test.js`,
  `statusMigration.test.js`).
* **Rewritten:** tests that need isolation (area scope, "other area is refused", warehouse isolation) build their extra user
  **inside the fixture** with a small helper, so the area / warehouse / airport scoping is still tested even though the demo
  no longer ships a second account.
* **New:** one check-in account lists assignments from all three areas · booking in any area assigns `CHK-001` · an
  all-areas user still cannot read collections outside `SCOPE_RULES.area` · migration 006 is idempotent, disables the four,
  reassigns the live-style assignment, and keeps old scan actors · the guard refuses a second active account and allows it
  when the flag is off · `validate.js` invariant.
* **Browser:** one sign-in as `CHK-001` shows flights from two areas; Ops → Areas still lists three areas.
* Gate: `npm run check` and `npm run test:browser` both green before anything is pushed.

## 6 · Documents

`CLAUDE.md` (the `WM-001`/`WM-002` line, a "one account per role" note under Roles), `docs/testing-guide-by-role.md`
(case W11 "two warehouse managers", the area-isolation cases, the accounts table), `docs/testing-guide.md` and
`docs/workflow-guide-by-role.md` (accounts table), then rebuild the two PDFs. The workflow guide already runs end to end as
`CHK-001`, so its steps do not change.

## 7 · Rollout

One branch, one commit, merge, push (Cloudflare redeploys). **No SQL and no new table**: `all_areas` lives inside the user's
`data jsonb`. Testers hard-reload once; the migration runs on that load. Reset-demo is not required.

## 8 · Risks

| Risk | Handling |
| --- | --- |
| A real deployment still wants one check-in staff per area | Area-scoped accounts keep working; `all_areas` is an addition and `singleAccountPerRole` is a switch |
| History names `CHK-002` / `CHK-003` | They are disabled, never deleted |
| One shared account means audit can't tell two testers apart | Accepted for testing; say so in the guide |
| Two testers on `CHK-001` at once | Works — the assignment is stamped with the account when the route starts; they should not open the same customer |
| The arrival apps have their own accounts | **Out of scope** — project rule: arrival apps are not touched |

Effort: about half a day including tests, guides and PDFs.

## 9 · Decisions needed

1. **Check-in coverage** — Option A (one account covers all areas). *Recommended.*
2. **Block a second active account per role?** — yes (Phase 4) or leave Admin/Ops free to add accounts.
3. **Sign in once and switch role from the account menu?** — this would be a larger change (each app keeps its own session
   today) and is **not** in this plan; with one account per role plus the same PIN, signing in is one ID.
