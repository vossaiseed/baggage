"""Once only: add Check-in staff to the airline data master (docs/rabel-master-excel-plan.md, Phase 1).

    python scripts/airline-master-add-staff.py            # both files in docs/, in place; refuses a file that has it
    python scripts/airline-master-design.py               # then the look, the Arabic and the worked-out results

It adds the Staff sheet and the Master column after Collection time, moves everything after it one place to the right
(formulas, colour rules, lists, filter and print ranges), adds two checks and renames three fields. openpyxl moves cells
but never corrects what points at them, so that is done here.
"""
import re
import sys
from copy import copy
from pathlib import Path

import openpyxl
from openpyxl.cell.rich_text import CellRichText
from openpyxl.formatting.formatting import ConditionalFormattingList
from openpyxl.utils import column_index_from_string as number, get_column_letter as letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
FILES = [ROOT / 'docs/airline-data-master.xlsx', ROOT / 'docs/airline-data-master-example.xlsx']
NEW = 19  # column S, after Collection time
FIRST, LAST, STAFF_LAST = 5, 1004, 204
RENAMED = {'Number of bags allowed': 'Number of bags allotted', 'Leader name': 'Group leader name', 'Terminal area': 'Terminal',
           'Bags allowed': 'Bags allotted', 'Master: Leader name': 'Master: Group leader name', 'Master: Terminal area': 'Master: Terminal'}
EXAMPLE_STAFF = ['Ahmed Saleh', 'Bilal Hamdan', 'Khalid Nasser', 'Majed Omar', 'Rami Zaki', 'Tariq Fahad']  # invented

REF = re.compile(r"((?:'[^']+'|[A-Za-z_]+)!)?(\$?)([A-Z]{1,3})(\$?\d+)(?::(\$?)([A-Z]{1,3})(\$?\d+))?(?![\w(])")


def right(col):
    return letter(number(col) + 1) if number(col) >= NEW else col


def moved(formula, on_master):
    """The formula with every reference to a moved Master column corrected. Texts in quotes are left alone."""
    def one(m):
        sheet = m[1]
        if not (sheet == 'Master!' or (sheet is None and on_master)):
            return m[0]
        out = f'{sheet or ""}{m[2]}{right(m[3])}{m[4]}'
        return out + (f':{m[5]}{right(m[6])}{m[7]}' if m[6] else '')
    parts = re.split(r'("[^"]*")', formula)
    return ''.join(p if p.startswith('"') else re.sub(r'(?<![\w$!\'])' + REF.pattern, one, p) for p in parts)


def style(to, like):
    to._style = copy(like._style)


def english(value):
    return re.split(r'\s*[\u0600-\u06ff\u202b]', str(value or ''))[0].split('\n')[0].strip()


def master(ws):
    width = {c: copy(d) for c, d in ws.column_dimensions.items()}
    ws.insert_cols(NEW)
    for col in range(NEW, NEW + 31):
        old = width.get(letter(col - 1))
        d = ws.column_dimensions[letter(col)]
        d.width, d.hidden, d.outlineLevel = (old.width, old.hidden, old.outlineLevel) if old and col > NEW else (19, False, 0)
        d.min = d.max = col
    for r in range(1, LAST + 1):
        style(ws.cell(r, NEW), ws.cell(r, NEW - 1 if r < FIRST else NEW - 2))
    ws['S3'].value, ws['S4'].value = '●  Rabel', 'Check-in staff'
    for r in (3, 4):  # a name reads from the left, unlike the time beside it
        ws.cell(r, NEW).alignment = copy(ws.cell(r, NEW - 2).alignment)

    for name, col, test in (('Check-in staff missing', 'AX', 'S{r}=""'),
                            ('Not on Staff sheet', 'AY', f'AND(S{{r}}<>"",ISNA(MATCH(TRIM(S{{r}}),Staff!$E${FIRST}:$E${STAFF_LAST},0)))')):
        ws.column_dimensions[col].hidden, ws.column_dimensions[col].width = True, 13
        ws[f'{col}4'].value = name
        style(ws[f'{col}4'], ws['AW4'])
        for r in range(FIRST, LAST + 1):
            style(ws[f'{col}{r}'], ws[f'AW{r}'])
            ws[f'{col}{r}'].value = f'=IF(COUNTA(C{r}:J{r},M{r}:T{r})=0,0,IF({test.format(r=r)},1,0))'
    for r in range(FIRST, LAST + 1):  # the two new checks count for the Rabel part
        for col in ('B', 'AD'):
            c = ws[f'{col}{r}']
            c.value = c.value.replace('$AW$4', '$AY$4').replace(f'AW{r}', f'AY{r}')

    old, ws.conditional_formatting = ws.conditional_formatting, ConditionalFormattingList()
    rank = 0
    for area in old:
        for rule in area.rules:
            where = moved(str(area.sqref), True)
            rule.formula = [moved(f, True) for f in rule.formula]
            rank += 1
            rule.priority = rank
            ws.conditional_formatting.add(where, rule)
            if where == f'R{FIRST}:R{LAST}':
                extra = copy(rule)
                rank += 1
                extra.priority, extra.formula = rank, ['AND($A5<>"",S5="")']
                ws.conditional_formatting.add(f'S{FIRST}:S{LAST}', extra)
    for d in ws.data_validations.dataValidation:
        d.sqref = openpyxl.worksheet.cell_range.MultiCellRange(moved(str(d.sqref), True))
    pick = 'Pick a name from the Staff sheet. Add it there first.'
    staff = DataValidation(type='list', formula1=f'Staff!$A${FIRST}:$A${STAFF_LAST}', allow_blank=True, showErrorMessage=True, showInputMessage=True, error=pick, prompt=pick)
    staff.add(f'S{FIRST}:S{LAST}')
    ws.add_data_validation(staff)
    ws.auto_filter.ref = f'A4:Z{LAST}'


def staff(wb):
    """One line per staff member, in the look of the Groups sheet."""
    groups = wb['Groups']
    ws = wb.create_sheet('Staff', wb.sheetnames.index('Groups') + 1)
    like = {1: 1, 2: 2, 3: 4, 4: 5, 5: 6}  # Staff column -> the Groups column it looks like
    for r in range(1, STAFF_LAST + 1):
        ws.row_dimensions[r].height = groups.row_dimensions[r].height
        for c, g in like.items():
            style(ws.cell(r, c), groups.cell(r, g))
    for c, width in zip('ABCD', (30, 30, 20, 24)):
        ws.column_dimensions[c].width = width
    ws.column_dimensions['E'].hidden = True
    ws['A1'].value = 'Staff'
    ws['A2'].value, ws['C2'].value = 'RESIDENCE COLLECTION', 'STATUS'
    style(ws['C2'], groups['D2'])
    for c, (mark, name) in enumerate([('●  Rabel', 'Staff name'), ('●  Rabel', 'Staff number'), ('ƒ  Automatic', 'Travelers'), ('ƒ  Automatic', 'Status')], 1):
        ws.cell(3, c).value, ws.cell(4, c).value = mark, name
    ws['E4'].value = 'name, without spaces around it'
    for r in range(FIRST, STAFF_LAST + 1):
        ws[f'C{r}'].value = f'=IF(A{r}="","",SUMPRODUCT(--(TRIM(Master!$S${FIRST}:$S${LAST})=E{r})))'
        ws[f'D{r}'].value = (f'=IF(COUNTA(A{r}:B{r})=0,"",IF(A{r}="","Staff name missing",IF(COUNTIF($E${FIRST}:$E${STAFF_LAST},E{r})>1,"Name listed twice",'
                             f'IF(C{r}=0,"No travelers yet","✓ Done"))))')
        ws[f'E{r}'].value = f'=TRIM(A{r})'
    swap = {'E5:E204': ('D5:D204', lambda f: f.replace('E5', 'D5')), 'D5:D204': ('C5:C204', lambda f: f)}
    for area in groups.conditional_formatting:
        for rule in area.rules:
            new, where = copy(rule), str(area.sqref)
            if where in swap:
                to, change = swap[where]
            elif '<>"",A5=""' in rule.formula[0]:  # needed and still empty: the number is optional
                to, change = 'A5:A204', lambda f: f.replace('$E', '$D')
            else:
                to, change = {'A5:C204': 'A5:B204', 'D5:D204': 'C5:C204'}.get(where, 'A5:C204'), lambda f: f.replace('$E', '$D')
            new.formula = [change(f) for f in rule.formula]
            ws.conditional_formatting.add(to, new)
    ws.freeze_panes, ws.auto_filter.ref = 'B5', f'A4:D{STAFF_LAST}'
    ws.print_area, ws.print_title_rows = f'A1:D{STAFF_LAST}', '2:4'
    ws.page_setup, ws.sheet_properties = copy(groups.page_setup), copy(groups.sheet_properties)
    ws.page_margins, ws.print_options = copy(groups.page_margins), copy(groups.print_options)
    ws.HeaderFooter = copy(groups.HeaderFooter)
    ws.sheet_view.showGridLines, ws.sheet_view.zoomScale = groups.sheet_view.showGridLines, groups.sheet_view.zoomScale


def chart_data(ws):
    for r, (name, col) in enumerate([('Check-in staff missing', 'AX'), ('Not on Staff sheet', 'AY')], 23):
        ws[f'S{r}'].value, ws[f'T{r}'].value = name, f'=SUM(Master!${col}${FIRST}:${col}${LAST})'
        ws[f'U{r}'].value = f'=IF(T{r}=0,0,T{r}+1-ROW()/1000)'
    for r, (name, col) in enumerate([('Staff: Travelers', 'C'), ('Staff: Status', 'D')], 21):
        ws[f'W{r}'].value, ws[f'X{r}'].value = name, f'=SUMPRODUCT(1-_xlfn.ISFORMULA(Staff!${col}${FIRST}:${col}${STAFF_LAST}))'
    for row in ws['O4:Q22']:
        for c in row:
            if c.data_type == 'f':
                c.value = re.sub(r'\$([STU])\$22', r'$\1$24', c.value)


def guide(ws):
    """Two instructions' worth of lines pushed in; the merged cells and heights go along."""
    rows = [([(c.value, copy(c._style)) for c in row], ws.row_dimensions[row[0].row].height) for row in ws.iter_rows(max_col=6)]
    wide = {r.min_row for r in ws.merged_cells.ranges}
    for area in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(area))
    lines = [(cells, height, i in wide) for i, (cells, height) in enumerate(rows, 1)]

    def at(name):
        return next(i for i, (cells, _, _) in enumerate(lines) if english(cells[0][0]).removesuffix(' *') == name)

    def add(after, values):
        cells, height, is_wide = lines[at(after)]
        values = values + [None] * (6 - len(values))
        lines.insert(at(after) + 1, ([(v, s) for v, (_, s) in zip(values, cells)], height, is_wide))

    add('3   Groups', ['4   Staff', 'One line per check-in staff member. The Master picks the name from this list.'])
    for old, new in (('5   Status', '6   Status'), ('4   Master', '5   Master')):
        cells, height, is_wide = lines[at(old)]
        lines[at(old)] = ([(new, cells[0][1])] + cells[1:], height, is_wide)
    rabel = lines[at('Collection time')][0][2][0]
    add('Collection time', ['Check-in staff', 'Staff, Master', rabel, 'Who collects the bags at the residence', 'Name from the Staff sheet', EXAMPLE_STAFF[0]])
    add('Check-in staff', ['Staff number *', 'Staff', rabel, 'Employee number. Optional', 'Text', 'CHK-001'])
    for r, (cells, height, is_wide) in enumerate(lines, 1):
        ws.row_dimensions[r].height = height
        for c, (v, s) in enumerate(cells, 1):
            ws.cell(r, c).value, ws.cell(r, c)._style = v, s
        if is_wide:
            ws.merge_cells(f'B{r}:F{r}')


def rename(wb):
    for ws in wb:
        for row in ws.iter_rows(max_row=70 if ws.title == 'Guide' else 45):
            for c in row:
                v = c.value
                if not isinstance(v, (str, CellRichText)):
                    continue
                name, star = english(v).removesuffix(' *'), ' *' if english(v).endswith(' *') else ''
                if name in RENAMED:
                    c.value = RENAMED[name] + star  # the design script writes the Arabic back under it
                elif 'bags allowed' in str(v) or 'tags than allowed' in str(v):
                    text = str(v) if c.data_type == 'f' else english(v)
                    c.value = text.replace('bags allowed', 'bags allotted').replace('tags than allowed', 'tags than allotted')


def example(wb):
    ws = wb['Staff']
    for i, name in enumerate(EXAMPLE_STAFF):
        ws.cell(FIRST + i, 1).value, ws.cell(FIRST + i, 2).value = name, f'CHK-{i + 1:03d}'
    m, last = wb['Master'], None
    for r in range(FIRST, LAST + 1):
        if m[f'D{r}'].value is None and m[f'C{r}'].value is None:
            break
        last = m[f'Q{r}'].value or last  # a line whose building is missing goes with the one above it
        m[f'S{r}'].value = EXAMPLE_STAFF[(int(last.split()[-1]) - 11) % len(EXAMPLE_STAFF)]


def add(path):
    wb = openpyxl.load_workbook(path, rich_text=True)
    if 'Staff' in wb.sheetnames:
        raise SystemExit(f'{path} already has the Staff sheet')
    for ws in wb:
        if ws.title == 'Master':
            continue
        for row in ws.iter_rows():
            for c in row:
                if c.data_type == 'f':
                    c.value = moved(c.value, False)
    for row in wb['Master'].iter_rows():
        for c in row:
            if c.data_type == 'f':
                c.value = moved(c.value, True)
    master(wb['Master'])
    staff(wb)
    chart_data(wb['Chart data'])
    wb['Dashboard']['B43'].value = wb['Dashboard']['B43'].value.replace('X20', 'X22').replace('W20', 'W22')
    guide(wb['Guide'])
    rename(wb)
    if 'example' in Path(path).name:
        example(wb)
    wb.save(path)
    print('added Check-in staff to', path)


for file in map(Path, sys.argv[1:] or FILES):
    add(file)
