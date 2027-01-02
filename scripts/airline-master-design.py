"""Put Rabel International's design on the airline data master (docs/airline-master-rabel-design-plan.md).

    python3 -m venv /tmp/v && /tmp/v/bin/pip install openpyxl pillow
    /tmp/v/bin/python scripts/airline-master-design.py            # both files in docs/, in place
    /tmp/v/bin/python scripts/airline-master-design.py --package  # then the folder to send, docs/rabel-package/

It changes the look and the wording "Check In" -> "Rabel", never a formula's logic or a field; only the title bar (row 1)
is laid out here. Fields and columns are added by a script of their own (airline-master-add-staff.py). Running it
again is safe. LibreOffice works the formulas out, and their results are saved in the file: Excel's Protected View and
phone previews show the saved results only.
"""
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from copy import copy
from pathlib import Path
from xml.sax.saxutils import escape

import openpyxl
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.drawing.image import Image
from openpyxl.formatting.formatting import ConditionalFormattingList
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.styles.colors import Color

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / 'shared/brand/rabel-international-light.png'
PACKAGE = ROOT / 'docs/rabel-package'
FILES = [ROOT / 'docs/airline-data-master.xlsx', ROOT / 'docs/airline-data-master-example.xlsx']

TEAL, LIME, MID, GREY = '0B3B40', 'B5D34F', '2F6B70', '4F686B'
HEAD, FREE, BAND, PALE = 'E3EDED', 'EAF2CC', 'F3F7F7', 'A9C9CB'
LINE, SOFT = 'D5E0E0', 'C5D6D7'
# The old colours. Green, red and yellow are status colours and are not here: they stay.
COLORS = {
    **dict.fromkeys(['111C44', '27187E', '2447C6', '475569', 'A21C62', '0E7490', '7E3AA8', '1F2A44'], TEAL),
    **dict.fromkeys(['E3E7F1', 'E4E1F5', 'DEE6FD', 'E2E7EE', 'F8DFEB', 'D6EEF4', 'EEE1F6'], HEAD),
    **dict.fromkeys(['E3A3C4', 'A9B6CC', '9FB2F7', '8FD0DE', 'CDA9E3'], PALE),
    '3D5AFE': MID, '64708A': GREY, '8A96B0': MID, 'B9C6FF': SOFT, 'DDE2EC': LINE, 'F5F7FB': BAND, 'EEF2FF': FREE,
}
CHART_COLORS = {**COLORS, '7E3AA8': MID}
SECTIONS = {
    'Master': ['TRAVELER', 'FLIGHT', 'DOCUMENTS', 'BAGS AND TAGS', 'RESIDENCE COLLECTION', 'HAJJ GROUP', 'ROUTE'],
    'Flights': ['FLIGHT', 'ROUTE', 'BAGS AND TAGS'], 'Groups': ['HAJJ GROUP'],
    'Staff': ['RESIDENCE COLLECTION'],
}
# A section keeps its Master number on every sheet.
NUMBER = {name: f'{i:02d}' for i, name in enumerate(SECTIONS['Master'], 1)}
PANELS = {'B11': ('01', 'B11:E11'), 'G11': ('02', 'G11:M11'), 'B27': ('03', 'B27:E27'), 'G27': ('04', 'G27:J27'), 'L27': ('05', 'L27:M27')}
# Every Arabic word in the file, by its English text. Words on Rabel's own voucher form are used as they are there.
AR_SECTIONS = {
    'STATUS': 'الحالة', 'TRAVELER': 'المسافر', 'FLIGHT': 'الرحلة', 'DOCUMENTS': 'المستندات', 'BAGS AND TAGS': 'الأمتعة والملصقات',
    'RESIDENCE COLLECTION': 'الاستلام', 'HAJJ GROUP': 'مجموعة الحج', 'ROUTE': 'خط السير',
}
AR_FIELDS = {
    'Airline part': 'جزء شركة الطيران', 'Rabel part': 'جزء ربل', 'Passport ID': 'رقم جواز السفر', 'Traveler name': 'اسم المسافر',
    'Nusuk ID': 'رقم نسك', 'Flight number': 'رقم الرحلة', 'Flight date': 'تاريخ الرحلة', 'Boarding pass number': 'رقم بطاقة الصعود',
    'Booking reference': 'رقم الحجز', 'Voucher number': 'رقم السند', 'Number of bags allotted': 'عدد الحقائب المخصصة',
    'Tags assigned': 'عدد الملصقات', 'Tag number 1': 'رقم الملصق 1', 'Tag number 2': 'رقم الملصق 2', 'Tag number 3': 'رقم الملصق 3',
    'Tag number 4': 'رقم الملصق 4', 'Tag number 1 to 4': 'رقم الملصق 1 إلى 4', 'Building number': 'رقم المبنى',
    'Collection time': 'وقت الاستلام', 'Group number': 'رقم المجموعة', 'Group leader name': 'اسم قائد المجموعة',
    'Hajj mission-related country': 'دولة بعثة الحج', 'Departure location': 'مكان المغادرة', 'Intermediate location': 'محطة التوقف',
    'Arrival location': 'مكان الوصول', 'Terminal': 'الصالة', 'Travelers': 'المسافرون',
    'Boarding passes received': 'بطاقات الصعود المستلمة', 'Airline part done': 'اكتمل جزء شركة الطيران', 'Rabel part done': 'اكتمل جزء ربل',
    'Status': 'الحالة', 'Check-in staff': 'موظف تسجيل الأمتعة', 'Staff name': 'اسم الموظف', 'Staff number': 'الرقم الوظيفي',
}
AR_DASHBOARD = {
    'Airline name': 'اسم الشركة', 'Airline code': 'رمز الشركة', 'Travelers': 'المسافرون',
    'Airline part done': 'اكتمل جزء شركة الطيران', 'Rabel part done': 'اكتمل جزء ربل', 'Bag tags': 'ملصقات الأمتعة',
    'Boarding passes': 'بطاقات الصعود', 'Lines to fix': 'أسطر تحتاج إلى تصحيح', 'Is the file ready?': 'هل الملف جاهز؟',
    'Progress by flight': 'التقدم حسب الرحلة', 'What needs fixing': 'ما يحتاج إلى تصحيح', 'Bags by flight': 'الأمتعة حسب الرحلة',
    'Travelers by country': 'المسافرون حسب الدولة',
}
AR_TITLES = {
    'Airline data master': 'سجل بيانات شركة الطيران', 'Master': 'السجل الرئيسي', 'Flights': 'الرحلات', 'Groups': 'المجموعات', 'Staff': 'الموظفون', 'Guide': 'الدليل',
    'Rabel International': 'ربل الدولية', 'EXAMPLE, INVENTED DATA': 'مثال ببيانات غير حقيقية',
}
AR_GUIDE = {
    'How to fill it in': 'طريقة التعبئة', 'Reading the marks': 'معاني العلامات', 'Every field': 'جميع الحقول', 'Color palette': 'الألوان',
    'Contact': 'للتواصل', 'Field': 'الحقل', 'Sheet': 'الورقة', 'Filled by': 'يعبئه', 'What to enter': 'المطلوب إدخاله', 'Format': 'الصيغة',
    'Example': 'مثال',
}
# The Guide's instructions, by the first column of their line.
AR_STEPS = {
    '1   Dashboard': 'اكتب اسم شركة الطيران ورمزها المكوّن من حرفين. كل ملف لشركة طيران واحدة، فلا ترسله إلى شركة أخرى.',
    '2   Flights': 'سطر واحد لكل رحلة مغادرة: خط السير والصالة وعدد الحقائب المخصصة.',
    '3   Groups': 'سطر واحد لكل مجموعة حج: القائد والدولة.',
    '4   Staff': 'سطر واحد لكل موظف تسجيل أمتعة. يُختار الاسم في السجل الرئيسي من هذه القائمة.',
    '5   Master': 'سطر واحد لكل مسافر. السطر الفارغ التالي باللون الأخضر الفاتح. الأعمدة التي عليها علامة Automatic تُملأ تلقائيًا.',
    '6   Status': 'العمودان الأولان يوضحان الناقص. العلامة (+2) تعني وجود مشكلتين أخريين في السطر. ينتهي عمل شركة الطيران عندما تظهر كلمة Done في جزئها.',
    'Pasting': 'استخدم «لصق خاص» ثم «القيم» للحفاظ على الصفر في بداية رقم الملصق.',
    'Folding': 'زرّا + و − فوق أعمدة السجل الرئيسي لإخفاء التفاصيل وإظهارها.',
    'Printing': 'استبعد الأسطر الفارغة بالتصفية في عمود جزء شركة الطيران ثم اطبع، وإلا طُبعت الأسطر الألف كلها.',
    '●  Airline': 'تعبئه شركة الطيران', '●  Rabel': 'يعبئه فريق ربل',
    'ƒ  Automatic': 'معادلة تلقائية، لا تغيّرها. يمكن تعديل عدد الحقائب المخصصة فقط لمسافر معيّن.',
    '✓ Done': 'مكتمل', 'Boarding pass missing': 'يحتاج إلى تصحيح', 'Yellow cell': 'مطلوب ولم يُعبأ بعد',
}
ADDRESS_AR = 'جدة، حي النهضة، طريق الملك عبد العزيز، مركز إيليت الشاطئ، الدور الثاني، مكتب 212'
ADDRESS = 'Office 212, 2nd Floor, Elite Al Shatea Center, King Abdulaziz Road, Al Nahdah, Jeddah'
CONTACT = '920002141  |  info@rabelinternational.com  |  rabelinternational.com'


def fill(rgb):
    return PatternFill('solid', fgColor=rgb)


def swap(color):
    """The new colour for an old one, or None to leave it."""
    rgb = color.rgb if color is not None and color.type == 'rgb' else None
    new = COLORS.get(rgb[-6:]) if isinstance(rgb, str) else None
    return Color(rgb='FF' + new) if new else None


def recolor(cell):
    if (c := swap(cell.font.color)):
        cell.font = cell.font.copy(color=c)
    if cell.fill.fill_type and (c := swap(cell.fill.fgColor)):
        cell.fill = PatternFill('solid', fgColor=c)
    sides = {}
    for name in ('left', 'right', 'top', 'bottom'):
        side = getattr(cell.border, name)
        c = swap(side.color) if side is not None else None
        sides[name] = Side(style=side.style, color=c) if c else side
    if any(sides[n] is not getattr(cell.border, n) for n in sides):
        cell.border = Border(**sides)


def recolor_rules(ws):
    """Rebuilt, because a rule's colours are part of its identity in openpyxl."""
    old, ws.conditional_formatting = ws.conditional_formatting, ConditionalFormattingList()
    for area in old:
        for rule in area.rules:
            if rule.dataBar and (c := swap(rule.dataBar.color)):
                rule.dataBar.color = c
            d = rule.dxf
            if d and d.font and (c := swap(d.font.color)):
                d.font.color = c
            if d and d.fill:
                for key in ('bgColor', 'fgColor'):
                    if (c := swap(getattr(d.fill, key))):
                        setattr(d.fill, key, c)
            if d and d.border:
                for key in ('top', 'bottom', 'left', 'right'):
                    side = getattr(d.border, key)
                    if side is not None and (c := swap(side.color)):
                        side.color = c
            ws.conditional_formatting.add(str(area.sqref), rule)


def numbered(no, text, size):
    """'01  Title' with the number in lime, for a teal bar."""
    return CellRichText(TextBlock(InlineFont(rFont='Arial', sz=size, b=True, color='FF' + LIME), f'{no}   '),
                        TextBlock(InlineFont(rFont='Arial', sz=size, b=True, color='FFFFFFFF'), text))


def plain(value):
    """The English words of a cell, without the number and the Arabic this script added."""
    text = re.split(r'\s*[\u0600-\u06ff\u202b]', str(value or ''))[0]
    return re.sub(r'^\d\d\s+', '', text.split('\n')[0]).rstrip(' |«')


def rtl(arabic):
    """Right-to-left marks, so that an English word or a full stop inside the Arabic stays in its place."""
    return f'\u202b{arabic}\u202c'


def run(text, size, color, bold=True):
    return TextBlock(InlineFont(rFont='Arial', sz=size, b=bold, color='FF' + color), text)


def under(cell, text, arabic, size=None):
    """English, and Arabic below it in the same cell, so that no row has to be added."""
    font, a = cell.font, cell.alignment
    color, size = font.color.rgb[-6:], size or font.sz
    cell.value = CellRichText(run(text, size, color, font.b), run('\n' + rtl(arabic), max(size - 1, 8), color, font.b))
    cell.alignment = Alignment(horizontal=a.horizontal, vertical=a.vertical, indent=a.indent, wrap_text=True, readingOrder=1)


def beside(cell, text, arabic):
    font = cell.font
    cell.value = f'{text}     {arabic}'
    cell.alignment = Alignment(horizontal='left', vertical='center', readingOrder=1)
    cell.font = copy(font)


def corner(cell, arabic, side='right'):
    """A sheet's Arabic title, in a free cell of its title bar."""
    cell.value = arabic
    cell.font = Font(name='Arial', sz=14, b=True, color=LIME)
    cell.alignment = Alignment(horizontal=side, vertical='center', readingOrder=2, indent=1)


def wording(ws):
    for row in ws.iter_rows():
        for cell in row:
            v = cell.value
            if isinstance(v, str) and 'Check In' in v:
                cell.value = v.replace('Check In', 'Rabel')
            if cell.value == '●  Rabel':
                cell.font = Font(name='Arial', sz=cell.font.sz, b=True, color=TEAL)
                cell.fill = fill(LIME)


def logo(ws, width, height, col, left, top):
    image = Image(str(LOGO))
    image.width, image.height = width, height
    image.anchor = openpyxl.drawing.spreadsheet_drawing.OneCellAnchor(
        _from=openpyxl.drawing.spreadsheet_drawing.AnchorMarker(col=col, colOff=left * 9525, row=0, rowOff=top * 9525),
        ext=openpyxl.drawing.xdr.XDRPositiveSize2D(width * 9525, height * 9525))
    ws._images = [image]


# Sheet: the company's name over these cells, the sheet's title, its Arabic title, the last column that shows.
HEADING = {
    'Master': ('C1:D1', 'E1', 'O1', 'Z'), 'Flights': ('C1:D1', 'E1', 'M1', 'M'), 'Groups': ('C1', 'D1', 'E1', 'E'),
    'Staff': ('B1', 'C1', 'D1', 'D'), 'Guide': ('B1:C1', 'D1', 'F1', 'F'),
}
COMPANY = f"Rabel International  |  {AR_TITLES['Rabel International']}"


def heading(ws):
    """Rabel's logo and name on top of a sheet, in row 1, so that no line below it moves. It prints on every page."""
    company, title, arabic, last = HEADING[ws.title]
    text = ws['A1'].value or ws[title].value
    if text == 'Groups     One line per Hajj group.':  # the Guide says it
        text = 'Groups'
    for area in [a for a in ws.merged_cells.ranges if a.min_row == 1]:
        ws.unmerge_cells(str(area))
    for cell in ws[f'A1:{last}1'][0]:
        cell.value, cell.fill, cell.border = None, fill(TEAL), Border(bottom=Side(style='thick', color=LIME))
    ws.row_dimensions[1].height = 54
    logo(ws, 190, 57, 0, 6, 6)
    at = company.split(':')[0]
    ws[at].value = CellRichText(run('RABEL INTERNATIONAL', 11, 'FFFFFF'), run('\n' + rtl(AR_TITLES['Rabel International']), 11, LIME))
    ws[at].alignment = Alignment(horizontal='left', vertical='center', wrap_text=True, readingOrder=1, indent=1)
    if ':' in company:
        ws.merge_cells(company)
    ws[title].value = text
    ws[title].font = Font(name='Arial', sz=14, b=True, color='FFFFFF')
    ws[title].alignment = Alignment(horizontal='left', vertical='center', indent=1)
    corner(ws[arabic], AR_TITLES[ws.title], 'left' if ws.title == 'Master' else 'right')
    ws.print_title_rows = '1:1' if ws.title == 'Guide' else '1:4'


def dashboard(ws, example):
    title = '=IF(K2="","Airline data master","Airline data master · "&K2)'
    ws['C2'].value = ws['C3'].value = None
    ws['E2'].value = title
    ws['E2'].font = Font(name='Arial', sz=17, b=True, color='FFFFFF')
    note = 'EXAMPLE, INVENTED DATA'
    ws['E3'].value = CellRichText(run(AR_TITLES['Airline data master'], 12, 'FFFFFF'),
                                  *([run(f'     {note}  {AR_TITLES[note]}', 8, LIME)] if example else []))
    ws.row_dimensions[3].height, ws.row_dimensions[4].height = 28, 9
    for at in ('J2', 'J3'):
        under(ws[at], plain(ws[at].value), AR_DASHBOARD[plain(ws[at].value)], 9)
    ws.row_dimensions[7].height = 34
    for c in range(2, 13, 2):
        text = plain(ws.cell(7, c).value)
        under(ws.cell(7, c), text, AR_DASHBOARD[text])
    ws['E2'].alignment = ws['E3'].alignment = Alignment(horizontal='left', vertical='center', readingOrder=1)
    for c in range(1, 15):
        ws.cell(4, c).border = Border(bottom=Side(style='thick', color=LIME))
    for c in range(2, 14):
        ws.cell(6, c).fill = fill(LIME)
    for at, (no, area) in PANELS.items():
        text = plain(ws[at].value)
        narrow = at == 'L27'  # only two columns wide, so its Arabic goes on a second line
        if narrow and area not in map(str, ws.merged_cells.ranges):
            ws.merge_cells(area)
        for cell in ws[area][0]:
            cell.fill, cell.border = fill(TEAL), Border()
        ws[at].value = numbered(no, text, 10 if narrow else 12)
        ws[at].alignment = Alignment(horizontal='left', vertical='center', indent=1, wrap_text=narrow, readingOrder=1)
        if narrow:
            ws[at].value.append(run('\n' + AR_DASHBOARD[text], 9, 'FFFFFF'))
            ws.row_dimensions[27].height = 32
        else:
            last = ws[area][0][-1]
            last.value = AR_DASHBOARD[text]
            last.font = Font(name='Arial', sz=11, b=True, color='FFFFFF')
            last.alignment = Alignment(horizontal='right', vertical='center', indent=1, readingOrder=2)

    ws.row_dimensions[1].height = 24
    ws['E1'].value = COMPANY
    ws['E1'].font = Font(name='Arial', sz=11, b=True, color=LIME)
    ws['E1'].alignment = Alignment(horizontal='left', vertical='bottom', readingOrder=1)
    logo(ws, 260, 78, 1, 0, 18)

    # The foot of the company's own form: Arabic, English, contact.
    ws.row_dimensions[44].height = 8
    lines = [(45, ADDRESS_AR, True), (46, ADDRESS, False), (47, CONTACT, True)]
    for r, text, bold in lines:
        ws.row_dimensions[r].height = 17
        if f'B{r}:M{r}' not in map(str, ws.merged_cells.ranges):
            ws.merge_cells(f'B{r}:M{r}')
        ws[f'B{r}'].value = text
        ws[f'B{r}'].font = Font(name='Arial', sz=9, b=bold, color=TEAL)
        ws[f'B{r}'].alignment = Alignment(horizontal='center', vertical='center', readingOrder=2 if r == 45 else 1)
    for c in range(2, 14):
        ws.cell(44, c).border = Border(bottom=Side(style='medium', color=TEAL))
    ws.print_area = 'A1:N47'


def sections(ws):
    for cell in ws[2]:
        name = plain(cell.value)
        if name not in AR_SECTIONS:
            continue
        arabic, no = AR_SECTIONS[name], NUMBER.get(name)
        if cell.coordinate == 'G2' and ws.title == 'Flights':  # one narrow column: Arabic on a second line
            cell.value = numbered(no, name, 8)
            cell.value.append(run('\n' + arabic, 8, 'FFFFFF'))
            cell.alignment = Alignment(horizontal='left', vertical='center', wrap_text=True, readingOrder=1, indent=1)
            ws.row_dimensions[2].height = 28
            continue
        size = 8 if name == 'RESIDENCE COLLECTION' else 9
        cell.value = numbered(no, name, size) if no else CellRichText(run(name, size, 'FFFFFF'))
        cell.value.append(run(f'   {arabic}', size, 'FFFFFF'))
        cell.alignment = Alignment(horizontal='left', vertical='center', readingOrder=1, indent=1)


def fields(ws):
    for cell in ws[4]:
        text = plain(cell.value)
        if text in AR_FIELDS and not ws.column_dimensions[cell.column_letter].hidden:
            under(cell, text, AR_FIELDS[text])
    ws.row_dimensions[4].height = 44 if ws.title in ('Groups', 'Staff') else 56


PALETTE = [
    ('Rabel teal', TEAL, None, 'Title and section bars, text'), ('Rabel lime', LIME, None, 'Section numbers, and the columns Rabel fills in'),
    ('Light teal', HEAD, None, 'Column headers'), ('Light lime', FREE, None, 'The next free line'),
    ('Mid teal', MID, PALE, 'Charts and bars in cells'), ('Grey teal', GREY, None, 'Automatic columns and small text'),
    ('Line', LINE, BAND, 'Lines and every second row'),
]


def guide(ws):
    ws.page_setup.fitToHeight = 2
    line = {plain(ws.cell(r, 1).value): r for r in range(1, ws.max_row + 1)}
    fields_at = line['Every field']
    start = line['Color palette'] + 1
    for r, (name, one, two, use) in enumerate(PALETTE, start):
        ws.cell(r, 1).value, ws.cell(r, 4).value = name, use
        ws.cell(r, 2).fill = fill(one)
        ws.cell(r, 3).fill = fill(two) if two else PatternFill()
        ws.cell(r, 5).value = f'#{one}' + (f'  #{two}' if two else '')
    r = line['Contact']
    ws.cell(r, 1).value = 'Contact'
    ws.cell(r, 1)._style = ws['A3']._style
    for c in range(2, 7):
        ws.cell(r, c)._style = ws.cell(3, c)._style
    ws.row_dimensions[r].height = 26
    for i, (k, v) in enumerate([('Rabel International', ADDRESS), ('Phone, email, web', CONTACT)], r + 1):
        ws.cell(i, 1).value, ws.cell(i, 2).value = k, v
        ws.cell(i, 1)._style, ws.cell(i, 2)._style = ws['A4']._style, ws['B4']._style
        if f'B{i}:F{i}' not in map(str, ws.merged_cells.ranges):
            ws.merge_cells(f'B{i}:F{i}')
        ws.cell(i, 2).alignment = Alignment(horizontal='left', vertical='center', indent=ws['B4'].alignment.indent)
        ws.row_dimensions[i].height = 23
    for r in range(3, ws.max_row + 1):
        text = plain(ws.cell(r, 1).value)
        name = text.removesuffix(' *')
        if name == 'Field':
            for c in range(1, 7):
                head = plain(ws.cell(r, c).value)
                under(ws.cell(r, c), head, AR_GUIDE[head])
        elif name in AR_GUIDE:
            beside(ws.cell(r, 1), text, AR_GUIDE[name])
            continue
        elif name in AR_STEPS and r < fields_at:
            under(ws.cell(r, 2), plain(ws.cell(r, 2).value), AR_STEPS[name], 10)
        elif name in AR_FIELDS and r > fields_at:
            under(ws.cell(r, 1), text, AR_FIELDS[name])
        else:
            continue
        ws.row_dimensions[r].height = 32


def restyle(path, out):
    wb = openpyxl.load_workbook(path, rich_text=True)
    first = wb['Dashboard']
    example = any('EXAMPLE' in str(first[c].value) for c in ('C3', 'E3'))
    for ws in wb:
        for row in ws.iter_rows():
            for cell in row:
                recolor(cell)
        recolor_rules(ws)
        wording(ws)
        if ws.title != 'Chart data':
            ws.sheet_properties.tabColor = LIME if ws.title == 'Dashboard' else TEAL
            ws.oddFooter.left.text = 'Rabel International  |  Airline data master'
        if ws.title in SECTIONS:
            sections(ws)
            fields(ws)
    dashboard(first, example)
    guide(wb['Guide'])
    for name in HEADING:
        heading(wb[name])
    wb.properties.creator = wb.properties.lastModifiedBy = 'Rabel International'
    wb.properties.title = 'Airline data master' + (' (example)' if example else '')
    wb.save(out)


def chart_colors(data):
    return re.sub(r'(srgbClr val=")([0-9A-F]{6})', lambda m: m[1] + CHART_COLORS.get(m[2], m[2]), data.decode()).encode()


def finish(path, out):
    """Chart colours, and the worked-out result of every formula."""
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(['soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo', '--convert-to', 'xlsx:Calc MS Excel 2007 XML',
                        '--outdir', f'{tmp}/calc', str(path)], check=True, capture_output=True)
        calc = openpyxl.load_workbook(Path(tmp) / 'calc' / Path(path).name, data_only=True)
    names = calc.sheetnames

    def with_result(ws):
        def one(m):
            attrs, ref, formula = m[1], m[2], m[3]
            v = ws[ref].value
            attrs = re.sub(r' t="[^"]*"', '', attrs)
            if isinstance(v, bool):
                return f'<c{attrs} t="b">{formula}<v>{int(v)}</v></c>'
            if isinstance(v, (int, float)):
                return f'<c{attrs}>{formula}<v>{v!r}</v></c>'
            if v is not None and not isinstance(v, str):
                raise SystemExit(f'{ws.title}!{ref}: unexpected result {v!r}')
            if str(v or '').startswith('#'):
                raise SystemExit(f'{ws.title}!{ref}: formula error {v}')
            return f'<c{attrs} t="str">{formula}<v>{escape(v or "")}</v></c>'
        return one

    with zipfile.ZipFile(path) as src, zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as dst:
        for item in src.namelist():
            data = src.read(item)
            if (m := re.fullmatch(r'xl/worksheets/sheet(\d+)\.xml', item)):
                ws = calc[names[int(m[1]) - 1]]
                text = re.sub(r'<c((?: [a-z]+="[^"]*")*? r="([A-Z]+\d+)"[^>]*)>(<f>.*?</f>)<v ?/?>(?:[^<]*</v>)?</c>', with_result(ws), data.decode(), flags=re.S)
                if re.search(r'</f><v ?/>', text):
                    raise SystemExit(f'{item}: a formula was left without its result')
                data = text.encode()
            elif item == 'xl/styles.xml':  # openpyxl keeps the styles no cell uses any more
                data = re.sub(r'(rgb="[0-9A-F]{2})([0-9A-F]{6})"', lambda m: f'{m[1]}{COLORS.get(m[2], m[2])}"', data.decode()).encode()
            elif item.startswith('xl/charts/chart'):
                data = chart_colors(data)
            dst.writestr(item, data)


TABLES = [('Titles', AR_TITLES), ('Dashboard', AR_DASHBOARD), ('Sections', AR_SECTIONS), ('Columns', AR_FIELDS),
          ('Guide', AR_GUIDE), ('Guide: instructions', AR_STEPS)]


def package():
    """What is sent to Rabel: both files, a PDF of the example's used pages, and the Arabic words to check."""
    PACKAGE.mkdir(exist_ok=True)
    empty, example = FILES
    shutil.copyfile(empty, PACKAGE / 'Rabel-Airline-Data-Master.xlsx')
    shutil.copyfile(example, PACKAGE / 'Rabel-Airline-Data-Master-Example.xlsx')

    wb = openpyxl.load_workbook(example, rich_text=True)
    for name, key, last in (('Master', 'D', 'Z'), ('Flights', 'A', 'M'), ('Groups', 'A', 'E'), ('Staff', 'A', 'D')):
        ws = wb[name]
        used = max(c.row for c in ws[key] if c.value is not None)
        ws.print_area = f'A1:{last}{used}'  # in this copy only: in the real file it would leave out lines added later
    with tempfile.TemporaryDirectory() as tmp:
        preview = Path(tmp) / 'Rabel-Airline-Data-Master-Preview.xlsx'
        wb.save(preview)
        with zipfile.ZipFile(preview) as src, zipfile.ZipFile(f'{tmp}/c.xlsx', 'w', zipfile.ZIP_DEFLATED) as dst:
            for item in src.namelist():
                data = src.read(item)
                if item.startswith('xl/charts/chart'):
                    data = chart_colors(data)
                elif item.startswith('xl/worksheets/sheet'):  # LibreOffice now and then drops a plain line break while reading
                    data = re.sub(rb'(<t[^>]*>)\n', rb'\1_x000a_', data)
                dst.writestr(item, data)
        shutil.move(f'{tmp}/c.xlsx', preview)
        subprocess.run(['soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo', '--convert-to', 'pdf', '--outdir', str(PACKAGE), str(preview)],
                       check=True, capture_output=True)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Arabic words'
    ws.append(['Where', 'English', 'Arabic', 'Correction / التصحيح'])
    for title, table in TABLES:
        for en, arabic in table.items():
            ws.append([title, en, arabic, None])
    for row in ws.iter_rows():
        for c in row:
            top = c.row == 1
            c.font = Font(name='Arial', sz=10, b=top, color='FFFFFF' if top else TEAL)
            c.fill = fill(TEAL if top else 'FFFFFF' if c.column < 4 else FREE)
            c.border = Border(bottom=Side(style='thin', color=LINE))
            c.alignment = Alignment(vertical='center', wrap_text=True, horizontal='right' if c.column == 3 else 'left', readingOrder=2 if c.column == 3 else 0)
    for col, width in zip('ABCD', (20, 32, 60, 40)):
        ws.column_dimensions[col].width = width
    ws.freeze_panes = 'A2'
    ws.page_setup.orientation, ws.page_setup.paperSize, ws.page_setup.fitToHeight = 'landscape', 9, 0
    ws.sheet_properties.pageSetUpPr = openpyxl.worksheet.properties.PageSetupProperties(fitToPage=True)
    wb.properties.creator = 'Rabel International'
    wb.save(PACKAGE / 'Rabel-Arabic-Words-to-Check.xlsx')


def words():
    """The Arabic for someone at Rabel to check: docs/airline-master-arabic-words.md."""
    out = ['# Arabic words in the airline data master', '', 'Written by Check In and **not yet approved by an Arabic speaker at Rabel**. Correct a word here, then in',
           '`scripts/airline-master-design.py`, and run the script again. This list is made by `airline-master-design.py --words`.']
    for title, table in TABLES:
        out += ['', f'## {title}', '', '| English | Arabic | Correction |', '|---|---|---|'] + [f'| {en} | {ar} | |' for en, ar in table.items()]
    (ROOT / 'docs/airline-master-arabic-words.md').write_text('\n'.join(out) + '\n')


if sys.argv[1:] == ['--words']:
    words()
elif sys.argv[1:] == ['--package']:
    package()
elif __name__ == '__main__':
    for file in map(Path, sys.argv[1:] or FILES):  # one file per call may run side by side
        with tempfile.TemporaryDirectory() as tmp:
            restyle(file, f'{tmp}/{file.name}')
            finish(Path(tmp) / file.name, f'{tmp}/done.xlsx')
            shutil.copyfile(f'{tmp}/done.xlsx', file)
        print('styled', file)
