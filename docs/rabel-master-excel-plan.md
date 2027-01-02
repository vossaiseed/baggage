# Rabel International master Excel: implementation plan

> **Status: all three phases are built**, with the three recommended answers in section 8. The files are in `rabel-package/`. Still open: an Arabic speaker at Rabel approves the new words, and a person opens both workbooks once in Microsoft Excel.
>
> - Structure: `scripts/airline-master-add-staff.py` (once only; it refuses a file that already has the Staff sheet). Look and heading: `scripts/airline-master-design.py`.
> - Checked: every result from before is the same except the renamed words; the example still shows 60 travelers, 42 complete, 18 to fix; a missing and an unknown staff name are both caught.
> - A name listed twice on the Staff sheet is marked there.
>
> It extends the workbook built under `airline-master-redesign-plan.md` and `airline-master-rabel-design-plan.md`.

**In one line:** keep the Rabel workbook we already have, add **Check-in staff**, and put the Rabel International heading on every sheet.

## 1 · Your list against the current file

You listed 18 items. Flight number is there twice, so there are **17 fields**. **16 are already in the file; 1 is missing.**

| # | Your field | In the file today | Where it is typed | Filled in by | Change |
|---|---|---|---|---|---|
| 1 | Nusuk ID | Yes | Master | Rabel | None |
| 2 | Passport | Yes | Master | Airline | None |
| 3 | Flight number | Yes | Flights, Master | Airline | None |
| 4 | Departure location | Yes | Flights | Airline | None |
| 5 | Arrival location | Yes | Flights | Airline | None |
| 6 | Intermediate location | Yes | Flights | Airline | None ("Direct" when there is no stop) |
| 7 | Terminal | Yes, as "Terminal area" | Flights | Airline | Rename to **Terminal** |
| 8 | Building number | Yes | Master | Rabel | None |
| 9 | Group No | Yes, as "Group number" | Groups, Master | Rabel | None |
| 10 | Group leader name | Yes, as "Leader name" | Groups | Rabel | Rename to **Group leader name** |
| 11 | **Check-in staff** | **No** | Staff (new), Master | Rabel | **Add** |
| 12 | Hajj mission-related country | Yes | Groups | Rabel | None |
| 13 | Number of bags allotted | Yes, as "Number of bags allowed" | Flights | Airline | Rename to **Number of bags allotted** |
| 14 | Tags assigned | Yes | Master | Automatic, counted from the tag numbers | None |
| 15 | Boarding pass number | Yes | Master | Airline | None |
| 16 | Voucher number | Yes | Master | Airline | Depends on question 1 |
| 17 | Collection time | Yes | Master | Rabel | None |

**Four extra fields stay**, because the file cannot work without the first three:

| Extra field | Why |
|---|---|
| Traveler name | To recognise the person and compare with the passport |
| Flight date | The same flight number flies on several dates |
| Tag numbers 1 to 4 | "Tags assigned" is counted from them |
| Booking reference | Optional; helps the airline find the traveler |

## 2 · Structure: each fact is typed once

A route belongs to a flight and a leader belongs to a group. They are typed once on their own sheet, and the Master fills them in.

```
Flights  (flight + date)  ── route, terminal, bags allotted ──┐
Groups   (group number)   ── leader, country ─────────────────┼──►  Master: one line per traveler  ──►  Dashboard
Staff    (name)           ── drop-down list ──────────────────┘
```

| Sheet | One line is | Change |
|---|---|---|
| Dashboard | – | None to the cards and charts |
| **Master** | One traveler | New column, new heading |
| Flights | One departure | New heading, two renames |
| Groups | One Hajj group | New heading, one rename |
| **Staff** | One check-in staff member | **New sheet** |
| Guide | – | New heading, new field, new steps |

## 3 · Master: columns in order

| Section | Columns |
|---|---|
| Status | A Airline part · B Rabel part |
| 01 Traveler | C Passport · D Traveler name · E Nusuk ID |
| 02 Flight | F Flight number · G Flight date |
| 03 Documents | H Boarding pass number · I Booking reference · J Voucher number |
| 04 Bags and tags | K Number of bags allotted · L Tags assigned · M to P Tag numbers 1 to 4 |
| 05 Residence collection | Q Building number · R Collection time · **S Check-in staff (new)** |
| 06 Hajj group | T Group number · U Group leader name · V Hajj mission-related country |
| 07 Route | W Departure · X Intermediate · Y Arrival · Z Terminal |

Check-in staff sits beside building and time because the three answer one question: who collects where, and when.

## 4 · The Rabel International heading

Today the logo is on the **Dashboard only**. The Master, Flights and Groups have a plain teal bar that does not name Rabel, so a printed Master does not show whose it is.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ RABEL LOGO   RABEL INTERNATIONAL              Master · Saudia    60 travelers │ teal
│              ربل الدولية                       السجل الرئيسي                  │
├━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┤ lime
```

- The same heading goes on Master, Flights, Groups, Staff and Guide. The Dashboard gets the company name beside its logo.
- It uses **row 1, made taller**. No row is added, so the lines still start at row 5.
- It repeats at the top of every printed page (today only rows 2 to 4 repeat, so row 1 is added to them).
- Colors, logo and Arabic stay as in the current design.

## 5 · Check-in staff: how it works

**Staff sheet**

| Column | Filled in by |
|---|---|
| Staff name | Rabel |
| Staff number, for example CHK-001 | Rabel, optional |
| Travelers assigned | Automatic |
| Status | Automatic |

- No phone numbers: the file goes to the airline too.
- On the Master, the name is chosen from a drop-down list, so it is always spelled the same way.
- It counts toward **Rabel part** only. The airline can finish its part without it.

**Two new checks** (19 become 21)

| Problem shown | When |
|---|---|
| Check-in staff missing | The line is in use and has no staff name |
| Not on Staff sheet | The name was pasted and is not in the list |

Two people with the same name must be told apart on the Staff sheet, for example "Ahmed Ali (2)".

## 6 · Build order

| Phase | Work | Finished when |
|---|---|---|
| **1 · Structure** | Staff sheet, new Master column, two checks, three renames | With every staff name filled in, the example still shows **60 travelers, 42 complete, 18 to fix**. Planting one missing and one unknown name gives exactly those two problems |
| **2 · Heading** | Logo and company name on every sheet, repeated in print | Every sheet and printed page names Rabel International, and no text is cut off |
| **3 · Package** | Guide, example, preview PDF, Arabic words list, covering message | All files in `rabel-package/` match, and a person has opened both workbooks in **Microsoft Excel** |

**Main risk: the new column.** It moves everything after column R one place to the right. Formulas on the Master, Flights, Groups and the Dashboard's chart data read those columns, and the Python library we use does not correct them by itself.

- The move is a separate, one-time script. It rewrites the formulas, color rules, drop-down lists, filters and print ranges together.
- Afterwards every result in the example is compared with the file from before.
- `scripts/airline-master-design.py` stays the place for the look only. It learns the new sheet, heading and Arabic words.

New Arabic words need the same approval by an Arabic speaker at Rabel as the others: Check-in staff, Staff name, Staff number, Group leader name, Rabel International.

## 7 · Not included

- **Filling the Excel from the app, or importing it.** The app takes CSV files. It holds no intermediate stop, terminal, group leader or mission country today, so an export would have empty columns. That is a separate piece of work.
- Macros and locked sheets, for the reasons in the earlier plan.

## 8 · Questions

| # | Question | Recommendation |
|---|---|---|
| 1 | **Which voucher is the "Voucher number"?** Today it is the airline's baggage voucher, typed by the airline and optional. Rabel's own Transport voucher (`TRV-…`) is one per truck, and is known only after loading | Keep the airline's voucher. If you mean the Transport voucher, the column moves to the Rabel part and stays optional |
| 2 | **One file per airline, or one for all airlines?** | One per airline, as now. A shared file shows each airline the others' passport numbers |
| 3 | **Must a line have check-in staff before it is "Done"?** | Yes. Otherwise a missing name is not noticed |

Only question 1 can change a column. Phases 1 and 2 can start with the recommendations.
