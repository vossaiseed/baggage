# Airline data master: redesign plan

> **Status: all three phases are built**, one file per airline (question 1), English only (question 2). Still open: the owner's check in Excel.
>
> **Built differently from this plan:**
> - The charts show the **8** flights with most lines to fix, not 10.
> - The Master does **not** print only the lines in use. An automatic print area could not be proven safe in Excel, so the Guide says to filter out the blanks first.
> - Unfolded, the Master is still about 2,900 px wide (about 2,030 px folded). What the airline must type now comes first, within about 1,550 px.
> - Added: the airline's name and code on the Dashboard. A flight number of another airline is marked as a mistake.

**In one line:** keep the data and the checks, and turn the file into a real dashboard with live charts, a Master that can be read
without endless scrolling, and colors that always mean the same thing.

## 1 · What the current file is like

Measured in the file on `main`.

| Found | Effect |
|---|---|
| **No charts.** The only visual is a progress bar made of text characters | The Overview is mostly lists, and looks bare until data arrives |
| The Master is **24 columns, about 2,990 px wide** | Roughly one and a half full-HD screens. The tag and boarding pass columns, which the airline must fill, are off screen |
| **622 px are frozen** on the left, and the headers take 189 px at the top | On a small laptop, close to half the width never moves |
| **One status for two teams** | A line the airline has finished stays red until Check In adds the Nusuk ID |
| Row check names only the **first** problem | Fix one, and the next one appears |
| Bags is amber beside the yellow "needed" cells; Residence is teal beside the green "Complete" | Section colors look like status colors |
| About 11,000 formulas on the Master and **no warning when one is typed over** | A pasted column can silently break the route or the counts |
| It prints **29 pages when empty** | Not usable as a handout |

**Worth keeping:** one line per traveler, flights and groups entered once, all the error checks, the field guide, the brand colors.

## 2 · The new structure

| # | Sheet | Job | Main visual |
|---|---|---|---|
| 1 | **Dashboard** | Where are we, and what is wrong? | Number cards and 5 charts |
| 2 | **Master** | One line per traveler | Section colors, status marks |
| 3 | **Flights** | One line per departure | Bars inside the cells |
| 4 | **Groups** | One line per Hajj group | Bars inside the cells |
| 5 | **Guide** | How to fill it in, field meanings, colors | Color swatches |
| – | *Chart data* (hidden) | Feeds the charts | – |

The Field guide and Color palette become one Guide sheet, and the instructions move there, so the Dashboard shows only results.

## 3 · Dashboard

```
┌──────────────────────────────────────────────────────────────────────────┐
│ LOGO  Airline data master            Airline: ______      Master Flights… │
├────────────┬────────────┬────────────┬────────────┬────────────┬─────────┤
│ Travelers  │ Airline    │ Check In   │ Bag tags   │ Boarding   │ To fix  │
│            │ part done  │ part done  │            │ passes     │         │
├────────────┴──────┬─────┴────────────┴────────────┴────────────┴─────────┤
│ 1 READY           │ 2 PROGRESS BY FLIGHT                                 │
│   ring: complete  │   one bar per flight: complete | to fix              │
│   against to fix  │   the 10 flights with most lines to fix come first   │
├───────────────────┼──────────────────────────────┬───────────────────────┤
│ 3 WHAT TO FIX     │ 4 BAGS BY FLIGHT             │ 5 TRAVELERS BY COUNTRY│
│   bars, largest   │   tags received against      │   bars, largest first │
│   problem first   │   bags allowed               │                       │
└───────────────────┴──────────────────────────────┴───────────────────────┘
```

- These are real Excel charts and update as data is entered.
- Each chart answers one question. No 3D, no decoration, and values are written on the bars.
- With no data yet, a line of text says what will appear there, so the empty file still looks finished.
- Fewer tags than bags allowed is **not** an error (a traveler may bring fewer), so chart 4 never uses red.

## 4 · Master

**Two status columns instead of one**

| Column | Covers |
|---|---|
| **Airline part** | Passport, name, flight and date, tag numbers, boarding pass |
| **Check In part** | Nusuk ID, building, collection time, group |

Each shows `✓ Done`, or the first problem and how many more there are, for example `Boarding pass missing (+1)`. The airline is finished
when its own column is green. The voucher number stays optional in both.

**Less scrolling**
- Sections fold with the **+ / −** buttons above the columns. The automatic ones (route, leader and country) can be folded away in one click.
- What people type comes first; what fills in by itself comes after it.
- Only the two statuses, passport and name stay frozen, in narrower columns.
- The title bar becomes one row, so more travelers fit on the screen.

**Easier to read**
- Light banding on lines in use, and a stronger line where the flight changes.
- Empty lines stay plain white, so the sheet does not look like a wall of grid.
- All 16 requested fields stay, with the same names.

## 5 · Colors: one meaning each

| Use | Color | Code |
|---|---|---|
| Titles | Navy | `#111C44` |
| Traveler | Indigo | `#27187E` |
| Flight | Blue | `#2447C6` |
| Residence collection | Cyan (was teal) | `#0E7490` |
| Hajj group | Purple | `#7E3AA8` |
| Bags and tags | Magenta (was amber) | `#A21C62` |
| Documents | Slate | `#475569` |
| **Complete** | Green | `#0B6B47` on `#DDF5EA` |
| **To fix** | Red | `#B42318` on `#FDE5E3` |
| **Needed, still empty** | Yellow | `#FFE08A` |

1. Green, red and yellow are for **status only**, never for a section.
2. Section colors appear in the headers and in that section's chart, not across the data.
3. A status always has a word or a mark as well, so it works in black and white and for color-blind readers.

## 6 · Flights, Groups and printing

- **Flights:** bars inside the cells for Ready, tags and boarding passes, with the same two statuses.
- **Groups:** travelers per group as a bar, and a warning when a leader or country is missing.
- **Printing:** the Dashboard on one page and the Master only for lines in use.

## 7 · Protection against mistakes

- The Dashboard counts formulas that were typed over and names the column.
- The bag allowance may still be typed over for one traveler; that is allowed and not counted.
- The sheets are **not locked**: locking would stop the airline from sorting and makes pasting harder.

## 8 · Build order

| Phase | Work | Finished when |
|---|---|---|
| **1 · Structure and colors** | New sheet order, two statuses, folding sections, new colors, Guide | Every planted mistake is still caught, and a line finished by the airline is green without a Nusuk ID |
| **2 · Dashboard** | Cards, chart data, 5 charts, texts for the empty file | Chart numbers equal a separate count of the example data |
| **3 · Finish** | Bars in cells, typed-over warning, printing, filled example | No formula errors, every sheet checked as a picture, and both files opened once in Excel by the owner |

Charts can look slightly different in Excel and LibreOffice. Only LibreOffice is available here, so the check in Excel needs a person.

**Left out on purpose:** macros (airlines often block them), slicers and pivot tables (they need refreshing by hand), and importing this
file into the app, which still takes CSV files.

## 9 · Questions for the owner

1. **One file per airline, or one file for all?** Recommended: one per airline. A shared file would show each airline the passport numbers
   of the others' travelers. The Dashboard then carries that airline's name.
2. **Arabic as well as English?** Recommended: English now, with Arabic under each header later if an airline asks for it.
