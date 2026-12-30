#!/usr/bin/env python3
"""
Gives the manual test files a fresh flight date: three days from today (Riyadh).

    python3 docs/test-data/generate.py

Run it on the day you test: a schedule with a past date is refused. It changes only the flight_date column.
"""
import csv
import datetime
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
riyadh = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=3)
DAY = (riyadh + datetime.timedelta(days=3)).date().isoformat()

for path in sorted((HERE / "airline-portal").rglob("*.csv")):
    with path.open(newline="", encoding="utf-8") as f:
        header, *rows = csv.reader(f)
    if "flight_date" not in header:
        continue
    at = header.index("flight_date")
    for row in rows:
        row[at] = DAY
    with path.open("w", newline="", encoding="utf-8") as f:
        csv.writer(f, lineterminator="\n").writerows([header, *rows])
    print(f"{path.relative_to(HERE)}: {DAY}")
