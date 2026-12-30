# Phase 5 · Real security

> **Parked (30 Dec 2026): the owner decided a demo does not need this.** Step 1 is built and switched off, on the branch `feat/airline-portal-phase5` only. Steps 2–5 are not built. Until step 4 is live, no real
> airline may use the portal and only test data may be in the database.

## 1 · What is wrong today

The website carries a public key. With it, anyone can call `app_pull` and get **the whole database**: every passenger,
passport, address, phone and staff PIN; and `app_push` changes any of it. Every app works this way, the traveler app
too. The PIN and the roles are checked in the browser only.

So hiding data in the airline portal protects nothing by itself. **The database is safe only when the public key can
no longer read it, and that means every app needs a real sign-in first.**

## 2 · The design

| Who | Signs in with | Reads and changes data through |
| --- | --- | --- |
| Airline | Supabase Auth: e-mail + password | a **server function** that answers with that airline's own fields and runs a short list of actions |
| Staff | Supabase Auth | `app_pull` / `app_push`, which then answer signed-in staff only |
| Traveler | booking + a real one-time code (SMS) | a server function of the same kind, for that one traveler |

- **Who someone is** comes from `app_metadata.staff_id` in Supabase Auth. Only the secret key can write it.
- **The secret key** is in the server function only, given by Supabase. It is never in the website or in git.
- **Uploads run on the server**, through the same services as today, so the checks and refusals are the same.

## 3 · Steps

| Step | What | State |
| --- | --- | --- |
| **1 · Airline server** | `shared/server/`, `supabase/functions/airline/`, the portal's second way of working (`airlineServer` in `shared/config.js`) | **built, off** |
| **2 · Staff sign-in** | the eight staff apps sign in with Supabase Auth and sync with their token; Admin creates, disables and resets accounts through a server function; PINs leave the database | to build |
| **3 · Traveler sign-in** | a traveler server function; a real one-time code | to build; needs an SMS provider |
| **4 · Close the database** | `app_pull` / `app_push` taken from `anon`, and given to `authenticated` only for an active staff account (an airline or traveler token is refused) | to build; last, because it stops every app that does not sign in |
| **5 · Before real pilgrims** | two-step sign-in for Admin and Ops; what each staff role may read, in the database; how long data is kept; an outside check | to plan |

Step 1 alone does **not** make the portal safe: until step 4 an airline's browser could still call `app_pull` itself.

## 4 · Step 1, as built

- `shared/server/airlineGateway.js`: `airlineView` (an allow-list: a field added to a record later stays inside) and the
  eight actions. Not sent: passports, Nusuk IDs (also not inside an id), boarding pass and tag numbers, addresses,
  phones, bag statuses, staff ids, other airlines.
- `shared/server/airlineHandler.js`: checks the token on every request, reads the account from the database (a disabled
  one is stopped at its next request), uses the server's clock, writes only changed rows, and runs the action again
  when somebody saved in between. A fault is logged on the server and never described to the browser.
- The portal keeps the server's answer in memory; the session is for that browser tab only.
- The airline's reminders run on the server when the portal is open.

**Known limit:** each change the server makes, or each view after a change, reads the whole database. Fine for a test
season; before real volumes, read only the flight tables the airline needs.

## 5 · Switching step 1 on (test project)

1. Run `docs/supabase-schema.sql` in the SQL Editor (adds `app_latest`; safe to run again).
2. From the project folder: `supabase functions deploy airline --project-ref <project>`, then
   `supabase secrets set PORTAL_ORIGIN=https://<website> --project-ref <project>`.
3. Supabase → Authentication: turn off **Allow new users to sign up**. Add a user (e-mail + password).
4. Connect it to the account System Admin made, in the SQL Editor:
   ```sql
   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"staff_id": "AIR-001"}'
   where email = 'desk@airline.example';
   ```
   `staff_id` is the account's id in `staff_users`.
5. Set `airlineServer: 'https://<project>.supabase.co/functions/v1/airline'` in `shared/config.js` and publish the site.

To go back: empty `airlineServer`. No data changes shape.

Give the portal its own web address before real use: a browser that once opened another Check In app on the same address
still holds that app's saved copy.

## 6 · Questions for the owner

1. **Staff sign-in:** may every staff member have an e-mail and password? (Suggested: yes. If some have no e-mail, Admin
   creates a sign-in name for them.)
2. **Which SMS provider** sends the traveler's code? Until there is one, may the traveler app be switched off when the
   database is closed? (Suggested: yes.)
3. **A second Supabase project** for testing, so that closing the database is tried there first? (Suggested: yes.)
