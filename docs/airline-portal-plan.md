# Airline portal: plan

> **Status (30 Dec 2026): Phases 1 and 2 are built and on `main`; Phase 2b (the fixes from the review, §12) Phase 3 (messages) and Phase 4 (the printed pack) are built.** Next: the owner runs the SQL (§12.1, now with `airline_messages`; Phase 4 adds none), then Phase 5, real security.
> Not ready for real airlines until Phase 5 (§9). Decided by the owner: **Backend stays the receiver** of the airline's
> boarding passes and tags; Ops follows up when they are late. Open questions are in §11.

**In one line:** each airline gets its own login and one screen, **My flights**, where it uploads its schedule, its
passenger list and its boarding passes + tags, sees at once what was refused and why, and is reminded before the
48 h deadline. Check In's checks stay exactly as they are; only who presses "Import" changes.

## 1 · Why

Today the airline sends its files by some outside channel (e-mail, WhatsApp, a USB stick), and a Check In user imports
them: Ops the schedule, Backend the passenger list and the documents file. That has three problems:

| Problem | Effect |
| --- | --- |
| The airline never sees the result | A refused line ("Tag 0654000102 is already on file") reaches the airline only if someone calls them |
| Nobody reminds the airline before the deadline | The first signal is the 48 h alert, when it is already late |
| Follow-up happens on the phone | Nothing is recorded: who asked, who promised what, when |

## 2 · What stays the same

* The files and their checks: `flightService.importFlightSchedule`, `backendService.importAirlineFile`,
  `airlineDocsService.importAirlineDocsFile`. The portal calls the **same** functions, so a line refused in the portal
  is refused for the same reason as on Backend's screen.
* **Backend receives** the documents: the board on Backend → Tags & boarding pass → **From the airline** stays the
  place where Backend sees every flight. Backend can still import a file itself (for an airline that does not use
  the portal).
* **Ops owns the schedule**: a schedule uploaded by an airline waits for Ops to accept it (§5.1).
* The 48 h deadline (`getConfig().airlineDocsLeadHours`) and the alert to Ops + Backend (`warnMissingAirlineDocs`).
* Nusuk and Hajj Mission stay with Backend. The airline never sees Nusuk or Hajj Mission data.
* The old `airline-ground-handler/` app (outside the departure flow, its own store) is **not touched**.

## 3 · The workflow

```
Airline (portal)                  Check In                                   Who is told
────────────────                  ────────                                   ───────────
1 uploads its schedule ─────────▶ waits for Ops: Accept / Refuse            Ops
                                  accepted → flights made (as today)        airline, Backend
2 uploads its passenger list ───▶ checked, imported (as Backend's import)   Backend
3 uploads boarding passes + tags ▶ checked line by line, imported           Backend; Ops when short
  sees refused lines, fixes, uploads again
                                  T−72 h  reminder                          airline
                                  T−48 h  deadline: alert                   Ops + Backend + airline
                                  T−36 h  escalation: Ops must call         Ops (warning) + airline
4 sends the printed pack ───────▶ Backend ticks "Printed pack received"     Ops, airline
```

T = the flight's baggage cut-off. A **provisional** cut-off never starts the clock (as today).

## 4 · The airline account

* **New login role `airline`**, prefix `AIR-`; the username names the airline (`AIR-SV`, then `AIR-SV-2` after a disabled one; accounts from before keep `AIR-001`). The account carries `airline_code: 'SV'`.
  One active account per airline, like the other roles while `singleAccountPerRole` is on (a second SV account is
  refused; another airline's is fine).
* **New scope `airline`** in `shared/rbac.js` `SCOPE_RULES`: `flights` and `airlineSubmissions` match on `airline_code`.
  *Built differently from the first draft:* travelers, bags and tags are **not** in the scope at all (`scopeFilter` gives the
  airline none of them); `airlinePortalService` reads them itself and hands back names, booking refs and counts only. The airline sees **only its own** flights, passengers and tags. It never sees: Nusuk
  IDs, Hajj Mission data, residences and addresses, phones, bags' places in the line, exceptions, other airlines.
  `flights` leaves `GLOBAL_READ` for this scope (an airline must not read other airlines' flights).
* Managed by System Admin on **Airlines**, beside the airline's baggage rules (*changed after the first build, which used
  Accounts → New account*): **Create login**, **Reset password**, **Disable / Enable login**, and per airline whether it has
  signed in. It signs in with a **password** (8 characters or more). It is made up (or typed by Admin) and shown once.
  The airline keeps using it; changing it is optional, from the account menu (*the forced change at the first sign-in was
  removed at the owner's request*). Accounts only lists airline logins.
* Permissions (a new preset `ROLE.AIRLINE`):
  `airline_portal:read` · `airline_schedule:submit` · `airline_file:submit` · `airline_docs:submit` ·
  `airline_thread:write`. **Not** `flight:create`, `tag:import`, `airline_docs:receive`: the portal service checks
  the airline's own permission and then runs the import in Check In's name (§6), so the airline can never call an
  import directly on another airline's data.

## 5 · The portal app (`airline-portal/`)

A new slim app on the shared store, like `transport/` and `backend-team/`: `js/session.js`, `js/data.js`, login via
`authenticate` (accepts `AIR-` only), the shared shell (`nav.js`, `appbar.js`, `bell.js`), theme, Riyadh time.
URL `/airline`. Menu: **My flights** `/` · **Uploads** · **Messages**. English only for now (see §11).

### 5.1 My flights (home)

One row per live departure of this airline, earliest cut-off first. "Do this next" names the most urgent gap.

| Column | From |
| --- | --- |
| Flight | `flightLabel(flight)` |
| Cut-off · documents due | `cut_off_at`, `docsDueAt(flight)` (cut-off − 48 h) |
| Passengers | travelers on the flight (count only) |
| Boarding passes | received / expected (`docsRow`) |
| Tags | on file / expected |
| Printed pack | not sent · sent · received (§7) |
| Status | *Due in …* · **Overdue** · **Some still missing** · **Received** · **Received late** (the same words as Backend's board) |
| Action | **Upload documents** · **Message Check In** |

Opening a flight shows **what is missing, by passenger**: "Huda Mansour (SV6011): 1 of 2 tags; no boarding pass".
Name and booking ref only: the airline already has them. This list is what makes follow-up cheap.

### 5.2 Uploads

Three upload cards, each with a blank file to download, file or paste, and the same column note as Check In's screens:

1. **Flight schedule** — `flight, flight_date, departure_time, baggage_cutoff_time, airport`. **Does not make flights
   by itself:** it is saved as a *submission* and Ops gets "SV sent a flight schedule (5 lines)". Ops → Flights →
   **Schedules from airlines** → **Accept** runs `importFlightSchedule` (all-or-nothing, as today) or **Refuse** with
   a reason the airline sees. Lines for another airline's code are refused at upload.
2. **Passenger list** — the airline file (`booking_ref, passport, name, flight, flight_date, boarding_pass_no`).
   Imported at once (`importAirlineFile`); Backend is told. Matching still needs Nusuk and the Hajj Mission.
3. **Boarding passes + tags** — the documents file. Imported at once (`importAirlineDocsFile`); the result is shown to
   the airline as it is to Backend today: accepted, already on file, and the **refused lines with why**.

Every upload is kept as a record (`airlineSubmissions`): who, when, file name, kind, rows, result, refused lines.
The airline sees its own history; Backend and Ops see all of them. A file is never deleted; uploading again is how
a mistake is fixed (lines already on file count as "already", as today).

### 5.3 Messages

One thread per flight between the airline and Check In (Backend and Ops on the Check In side). Plain text, no
attachments in phase 1. Each message has who, role, when. New messages show on the bell of the other side. The
system's own reminders and alerts are written into the thread too, so the thread is the whole story of that flight's
documents.

## 6 · Services

* **`shared/services/airlinePortalService.js`** — the only place portal data changes:
  * `myFlights(state, user, now)` — the §5.1 rows, scoped by `airline_code`; reuses `docsRow` / `docsBoard`.
  * `missingByPassenger(state, user, flightId)` — the per-passenger gaps.
  * `submitSchedule(state, csv, ctx)` → a pending submission (no flight changes). `acceptSchedule` /
    `refuseSchedule(state, submissionId, reason, ctx)` for Ops (`flight:create` + `flight:update`).
  * `submitAirlineFile(state, csv, ctx)` and `submitDocuments(state, csv, ctx)` — check the airline's permission and
    that **every line names a flight of its own airline** (else the line is refused), then call the existing import
    with a Check In system actor (`ctx.user` = the airline account, `ctx.onBehalfOf = 'backend'`), so the audit says
    "AIR-SV-001 via the airline portal". Return the import's own result.
  * `postMessage(state, flightId, text, ctx)` / `threadFor(state, user, flightId)`.
  * `markPackSent` (airline) / `receivePack(state, flightId, ctx)` (Backend, `airline_docs:receive`).
* **`airlineDocsService`** gains the timeline (§8) — *built as one function*, `airlineDocsTimeline(state, ctx)`, that
  runs every step once per flight and cut-off (`flight.airline_docs_announced_for`, `_reminded_for`, `_warned_for`,
  `_short_warned_for`, `_escalated_for`; `warnMissingAirlineDocs` is its 48 h step). It is still the only writer of
  `flight.airline_docs*`.
* **Notifications to one airline:** `notify` gains `airline_code`; `notificationsFor` shows an `airline` user only
  rows with its own code. (A message to role `airline` with no code reaches nobody.)

## 7 · Data and paper

The upload brings the **numbers**. The airline still delivers the **printed** boarding passes and tags to Backend.

| Tick | Set by | Means |
| --- | --- | --- |
| Data received | the documents upload (automatic) | every boarding pass and tag number is on file |
| Printed pack sent | the airline, **Mark pack sent** (optional) | it is on its way |
| Printed pack received | Backend, **Mark received** in its board's Printed pack column | the box is in Backend's hands |

A flight's documents are **complete** only when the data is received **and** the printed pack is received. The
48 h deadline applies to both. Nothing is blocked by the pack tick: a bag still moves once its tag is on file, and the
collector cannot scan a tag that is not physically there anyway.

## 8 · Follow-up timeline

| When (before cut-off) | Condition | Message | To |
| --- | --- | --- | --- |
| Flight added to the schedule | — | "SV 1821 · 1 Jan: documents due 30 Dec 12:00" | airline |
| **72 h** | data or pack not complete | "Documents due in 24 h: N boarding pass(es), N tag(s) missing" | airline |
| **48 h** (built) | nothing received | "No airline documents yet: <flight>" | Ops + Backend; now also the airline |
| **48 h** | something received, still short | "Airline documents short: <flight>" | Ops + Backend + airline |
| **36 h** | still not complete | "Call the airline: <flight> documents 12 h overdue" (warning) | Ops + airline |
| **24 h** | still not complete | the flight shows **At risk** on Ops → Forecast, reason "airline documents missing" | Ops, Backend |

Each message once per flight and cut-off (moving the cut-off can send them again; a provisional one never does).
The hours are settings: `getConfig().airlineDocs = { leadHours: 48, remindHours: 72, escalateHours: 36 }`
(`airlineDocsLeadHours` stays as an alias). The Backend, Ops and portal apps call the timeline every 15 s, as today.

## 9 · Security: read before real use

Today the website's key lets anyone who opens the site read and change everything (CLAUDE.md, "Demo security only").
That is acceptable for internal testers, **not for outside airline accounts**: a curious airline user could read other
airlines' passengers from the browser. Before any airline logs in for real:

1. Real sign-in (Supabase Auth or similar) instead of the demo PIN check in the browser.
2. Row-level security in the database: an airline account reads only rows with its `airline_code`, writes only
   submissions and messages. The portal's uploads go through a server function that runs the import, not through
   the browser.

Phases 1–3 below can be built and tested in the demo as it is; this step is what turns it into something an airline
may use.

## 10 · Phases

**Phase 1 is built** (see CLAUDE.md "The airline portal"): role `airline` + scope, Admin → Accounts makes one account
per airline, the app `airline-portal/` (My flights · a flight's gaps by passenger · Uploads with history), the three
submit functions, Ops → Flights → **Schedules from airlines** (Review → Accept and import / Refuse with a reason), and
`notify({ airline_code })` so a message reaches one airline only. Test data: `docs/test-data/five-airlines/`.

**Phase 2 is built**: `airlineDocsTimeline` (the schedule notice, 72 h reminder, 48 h warnings — nothing received or
short — and the 36 h escalation, each once per flight and cut-off; a flight first seen late gets only the latest), the
airline on the 48 h alert and on the "short" message, the portal app running the timeline for its own flights, and
**At risk** on the Forecast from 24 h ("airline documents missing: …"). The hours are settings (`airlineDocs`); 72 / 48
/ 36 stay until the owner answers question 3.

**Phase 3 is built**: `airlineMessageService` and one page, `shared/ui/airlineMessages.js`, in the portal (**Messages**),
Backend (From the airline → **Messages with airlines**) and Ops (Flights → **Airline messages**). Each reader has its own
read mark; an answer from Backend or Ops clears it for both. The automatic messages to the airline, and "Documents
complete", are kept in the thread; what only Check In is told never is. No attachments, no editing, no deleting.

**Phase 4 is built**: `markPackSent` / `receivePack` and an undo for each, in `airlineDocsService`. Two flight fields
(`airline_pack_sent`, `airline_pack_received`), so no new table. A new status between short and complete, *Printed pack to
come · on its way · overdue*. The timeline and the Forecast name the pack when only it is missing, and "Documents
complete" is written once both are in. Backend may receive a pack the airline never marked as sent.

Each phase ends with `npm run check` and the browser tests green, CLAUDE.md and the guides updated.

| Phase | What | Tests |
| --- | --- | --- |
| **1 · Portal and uploads** — **built** | role, scope, preset, account in Admin; the app with My flights + Uploads; `airlinePortalService` submit functions; schedule submissions and Ops' **Schedules from airlines** (Accept / Refuse); upload history | unit: scope (an SV account never sees GA rows; never Nusuk/Hajj Mission fields), a line for another airline refused, the same refusals as Backend's import, Ops accept/refuse; browser: sign in, upload a documents file, see refused lines; `apps.spec.js` boots the new app with no console errors |
| **2 · Reminders and escalation** — **built** | T−72 h and T−36 h, airline-scoped notifications, the airline on the 48 h alert, **At risk** on Forecast | unit: each message once per cut-off, never on a provisional cut-off, never to another airline |
| **3 · Messages** — **built** | one thread per flight, bell on both sides, system messages in the thread | unit: scope, who may post; browser: airline posts, Backend answers |
| **4 · Printed pack** — **built** | the two ticks, "complete" = data + pack, Backend's board column | unit: complete only with both |
| **5 · Real security** (§9) | real sign-in, row-level security, server-side import | to be planned with the database work |
| Later | the airline's API pushing the same data (the `airlineFeed` adapter), Arabic | — |

Test data: `docs/test-data/five-airlines/` (five airlines, so the scope can be seen), made by `generate.py`.

## 11 · Open questions for the owner

1. ~~Schedule from the airline: does Ops accept it or does it apply at once?~~ **Answered: Ops accepts it** (built in Phase 1).
2. ~~May the airline see bag progress?~~ **Answered: no**, only its documents (built in Phase 1).
3. **Reminder hours:** 72 h / 48 h / 36 h as above, or other numbers? (Built with these as settings: `getConfig().airlineDocs`.)
4. **E-mail too?** The plan sends messages inside the portal only. E-mail or SMS to the airline's contact would need
   an address per airline and the e-mail adapter.
5. **Arabic** for the portal now, or later?

## 12 · Review of Phases 1–2 and what to build next (30 Dec 2026)

`npm run check` (759 tests) and the portal's browser tests pass. The problems below are cases those tests do not cover.
Each one marked *run* was reproduced on an in-memory store.

### 12.1 Before anything else: the live database

**Update, Phase 3:** the file now also makes `airline_messages`. This matters more than before: Backend and Ops write the
reminders into it on a timer, so without the table every device stops sharing its changes, not only one using the portal.
Run the file **before** Phase 3 is deployed.

`airline_submissions` and `prohibited_items` do not exist in the live Supabase database (checked 30 Dec: "table not
found"). `app_push` refuses a whole save that names an unknown table, so on the shared site the first portal upload stops
that device's changes from being shared. **Run `docs/supabase-schema.sql` in the SQL Editor.**

### 12.2 Phase 2b · Fixes (built)

All eight are built, each with a test. F4 differs from the table in one case: a waiting schedule that also names flights
the new file does not have is **not** replaced (those flights would be lost); Ops must accept or refuse it first.

| # | Problem | Fix |
| --- | --- | --- |
| F1 | **One airline can take over another's passenger** (*run*). A Saudia list line with a Garuda passenger's passport, or only the same booking ref, moves that passenger to the Saudia flight. Nothing is refused, and Garuda loses the passenger | `submitAirlineFile` refuses a line whose passenger is on another airline's flight and tells Backend. `upsertFromAirline` matches a booking ref only within the same airline (Backend's own import has the same fault) |
| F2 | **The airline reading its bell marks the message read for Ops and Backend** (*run*): they share one notification | A separate notification for the airline |
| F3 | The airline gets text written for Check In ("Call the airline: …", "Its documents file has not been imported yet") (*run*) | Airline wording in F2's own message: "Your documents for SV 1821 are overdue: 2 tags missing" |
| F4 | **An old schedule can overwrite a newer one** (*run*): both wait for Ops, and accepting the older one last puts the old cut-off back | A new schedule replaces the airline's waiting ones on the same departures (new status *Replaced*); Ops sees only the latest |
| F5 | Late documents show as **Received on time** (*run*): one tag before the deadline and the rest 40 h after it | `late` is judged by when the documents became complete |
| F6 | A passenger line with no name, passport or booking ref creates an empty traveler (*run*) | Refuse that line with its reason; keep the rest |
| F7 | A CSV saved with semicolons (Excel in many regions) is refused with "needs a flight column" (*run*) | Read `;` as well as `,` |
| F8 | Backend and Ops may read every upload, but no screen shows them the history | An **Uploads** list on Backend → From the airline (Ops: a link from Flights) |

Tests: one unit test per row, F1 in both directions; browser: Backend sees the upload and its refused lines.

### 12.3 Order

1. **Database** (12.1): the owner runs the SQL.
2. **Phase 2b**: the fixes. **Built.**
3. **Phase 3 · Messages** (§5.3). **Built**: new collection and table `airline_messages`, so the SQL is run once more. The airline's
   side, Backend → From the airline and Ops → Flights open the same thread. The timeline writes its reminders into it.
4. **Phase 4 · Printed pack** (§7): *Mark pack sent* (airline), *Printed pack received* (Backend), and "complete" = data +
   pack on every screen that shows the status, the timeline and the Forecast. **Built.**
5. **Phase 5 · Real security** (§9): before the first real airline signs in. Today the airline's browser downloads the whole
   database, including other airlines' passengers and staff PINs; the portal only hides them. A new account also starts
   with PIN `1234`.

### 12.4 More questions for the owner

6. **A passenger missing from a newer list** stays on the flight and is still counted as missing documents (*run*). Should
   the airline be able to mark "not travelling", or only Backend? (Suggested: the airline asks, Backend confirms.)
7. **A wrong tag number already on file** cannot be corrected by the airline: once the passenger has the allowed number of
   tags, the right one is refused as one too many (*run*). May the airline replace a tag no one has scanned yet?
8. **A family on one booking reference**: passengers of one airline who share a booking reference and are matched only by it
   overwrite each other. Do the airlines send one reference per person or per family?
9. **Excel upload:** the airline master is an Excel file, but the portal takes only CSV. Is CSV enough?
