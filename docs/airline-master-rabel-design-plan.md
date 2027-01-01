# Airline data master in Rabel International's design: plan

> **Status: all three phases are built.** The folder to send is `rabel-package/`. The Arabic still needs approval by an Arabic speaker at Rabel: the words are listed in `airline-master-arabic-words.md`. Both files still have to be opened once in Microsoft Excel. Question 1 is answered: "Check In" became **Rabel**.
>
> **Built differently from this plan:**
> - The logo is on the left and the airline boxes stay on the right: many formulas read those boxes, so they do not move.
> - Columns that Rabel fills in have a lime mark above them. Lime still never shows a status.
> - The next free line is a slightly stronger light lime (`#EAF2CC`), so it does not look like the banding. Small grey text is darker (`#4F686B`) to read well on the headers.
> - Arabic is also under every instruction in the Guide. Status texts ("Boarding pass missing"), chart labels, the small "Airline / Rabel / Automatic" marks and the small notes stay in English.
>
> - The real files still print their empty lines. Cutting the printout at a fixed line would silently leave out lines added later, so only the preview PDF is cut. The Guide prints on two pages.
> - The package also has the Arabic words as an Excel sheet with a column for corrections.
>
> To apply it again (new logo, color or Arabic word): `scripts/airline-master-design.py`, then the same with `--package`. It needs LibreOffice and Python's `openpyxl`.
>
> It follows `airline-master-redesign-plan.md` (built): that one set the structure, this one changes the look and prepares the file for sending.

**In one line:** the workbook keeps its sheets, fields and checks, and gets the look of Rabel's Transport Voucher form: dark teal bars, lime numbers, the Rabel logo, Arabic beside English.

## 1 · What the file is like today

Both files were opened and printed to PDF: the empty one and the filled example.

| Found | Effect when Rabel opens it |
|---|---|
| Check In's logo and name on a navy bar. Rabel is not named anywhere | It does not look like Rabel's file |
| Six section colors (indigo, blue, slate, magenta, cyan, purple) | None of them is a Rabel color |
| English only | Rabel's form is in Arabic and English |
| No address, phone or email | Every Rabel form carries them at the foot |
| Prints **27 pages**, about 20 of them with headers and empty lines only | Poor as a handout |
| The file's properties name the author as "openpyxl" | Looks unfinished |

**Already good, and kept:** the five sheets, every field, all 19 checks, the five charts, the two status columns, the folding columns.

## 2 · What "Rabel's design" means here

| Source | What we take from it |
|---|---|
| **Transport Voucher form** (already rebuilt in the app) | The main model: bars, numbered sections, two languages, address at the foot |
| **Logo on rabelinternational.com** | White and lime, made for a dark background, 789 × 237. Sharper than the 303 × 106 cut-out we use now |
| Flight manifest in Excel | Nothing. It carries a **red and gold** logo, which differs from the form and the website |
| Departure flights update in Excel | Nothing. It is a plain black grid |

## 3 · Colors

| Use | Color | Code |
|---|---|---|
| Title bar, section bars, main text | Rabel teal | `#0B3B40` |
| Section numbers, thin lines under titles | Rabel lime | `#B5D34F` |
| Column headers | Light teal | `#E3EDED` |
| Next free line | Light lime | `#EAF2CC` |
| Second color in charts | Mid teal | `#2F6B70` |
| Small grey text | Grey teal | `#4F686B` |
| Done · To fix · Needed | Green · red · yellow | as today |

1. **Lime is never a status.** It sits close to the green of "Done", so it appears only in bars, numbers, lines and the "Rabel" column marks.
2. **Lime is never text on white**, where it cannot be read (contrast 1.7 to 1). Dark teal on lime is clear (7.2 to 1).
3. Sections are told apart by **number and name**, as on the form, and no longer by six colors.

## 4 · Sheet by sheet

**Dashboard**

```
┌────────────────────────────────────────────────────────────────────────┐
│ RABEL LOGO     Airline data master · Saudia    Airline name [ Saudia ] │ teal
│                سجل بيانات شركة الطيران          Airline code [ SV     ] │
├━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┤ lime line
│ Travelers │ Airline part │ Rabel part │ Bag tags │ Passes │ To fix     │
├────────────────────────────────────────────────────────────────────────┤
│ 01 Is the file ready?      │ 02 Progress by flight                     │
│ 03 What needs fixing       │ 04 Bags by flight   │ 05 By country       │
├────────────────────────────────────────────────────────────────────────┤
│ Address in Arabic and English   │ 920002141 │ email │ website          │
└────────────────────────────────────────────────────────────────────────┘
```

- Complete / To fix charts stay green and red. Bags and countries become teal.

**Master:** teal section bars with lime numbers: `01` Traveler · `02` Flight · `03` Documents · `04` Bags and tags · `05` Residence collection · `06` Hajj group · `07` Route. The Arabic name goes **inside the same header cell**, under the English one.

**Flights and Groups:** the same bars, numbers and headers. The bars inside the cells become teal.

**Guide:** the new colors, Arabic field names beside the English ones, and Rabel's contact details.

**All sheets:** teal tabs and Arial, which every computer has and which includes Arabic. The sheets still read left to right.

## 5 · What must not change

- **No column or row moves.** That is why Arabic shares the header cell: a new row would shift about 35,000 formulas.
- Field names, checks, problem texts, drop-down lists and the 1,000 lines stay as they are.
- One file per airline, no macros, sheets not locked.
- The text "Check In part" changes only if question 1 is answered yes.

## 6 · What is sent to Rabel

| File | For |
|---|---|
| `Rabel-Airline-Data-Master.xlsx` | The empty file to use |
| `Rabel-Airline-Data-Master-Example.xlsx` | Filled in, marked **EXAMPLE, INVENTED DATA** |
| `Rabel-Airline-Data-Master-Preview.pdf` | The used pages only, to look at on a phone |
| `Rabel-Arabic-Words-to-Check.xlsx` | Every Arabic word, with a column for corrections |
| `Covering-message.txt` (Arabic and English) | What it is, what to check, and the questions Rabel must answer |

The files keep their filter-then-print step, explained in the Guide.

## 7 · Build order

| Phase | Work | Finished when |
|---|---|---|
| **1 · Look** | Logo, colors, numbered bars, charts, address, file properties, on both files | No old color or Check In logo is left, and every formula not meant to change is identical to before |
| **2 · Arabic** | Titles, section names, headers, Guide | No text is cut off, and an Arabic speaker at Rabel has approved the words |
| **3 · Package** | Printing, preview PDF, covering message | The example still shows 60 travelers, 42 complete and 18 to fix, and both files were opened once in **Microsoft Excel** |

- The restyling is done by a script kept in the repo, so a new logo or color is one change and not hand work. The script is `scripts/airline-master-design.py`.
- Only LibreOffice is available here. The check in Excel needs a person, and it matters most for the charts and the Arabic.

## 8 · Questions

| # | Question | Who | Recommendation |
|---|---|---|---|
| 1 | Rename "Check In part" and "● Check In" to **Rabel**? | Owner | Yes: the airline should see one company name. "Check In" can stay small at the foot |
| 2 | Is **teal and lime** the current brand, not red and gold? | Rabel | Yes: the website and the voucher form both use it |
| 3 | Can Rabel send the **original logo** (SVG or large PNG)? | Rabel | Start with the website's logo and replace it later |
| 4 | Should it also hold **departure time, seat and gender**? Rabel's own sheets have them, this file does not | Rabel | Not in this version: it changes the structure, so agree the design first |

Question 1 is answered (yes). The others do not hold up the work.
