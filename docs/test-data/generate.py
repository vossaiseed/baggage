#!/usr/bin/env python3
"""
Builds the test CSV files in docs/test-data/ (main run + edge cases).

    python3 docs/test-data/generate.py

Every traveler is one entry in TRAVELERS below. A traveler's `case` says what the run should show for them;
the `nusuk` / `airline` / `mission` fields say what each file holds (None = left out of that file), so a
mismatch is just a different value in one source. Edit the list and re-run to make more data.

Test data only: names, passports, Nusuk IDs, phones and booking refs are made up.
"""
import csv
import datetime
import os

HERE = os.path.dirname(os.path.abspath(__file__))
MAIN = os.path.join(HERE, "main")
EDGE = os.path.join(HERE, "edge")

# ─────────────────────────────── airline policy ───────────────────────────────
POLICY_COLS = ["code", "name", "btic_codes", "bags_allowed", "extra_bags_max", "max_bag_weight_kg", "data_feed_status"]
POLICY = [
    # code, name, btic, bags, extra, max kg, feed
    ("SV", "Saudia", "065", 2, 2, 23, "Connected"),
    ("GA", "Garuda Indonesia", "126", 2, 1, 20, "Connected"),
    ("PK", "Pakistan International Airlines", "214", 2, 1, 23, "Connected"),
    ("MH", "Malaysia Airlines", "232", 2, 0, 23, "Connected"),
    ("BG", "Biman Bangladesh Airlines", "997", 2, 1, 23, "Connected"),
    ("6E", "IndiGo", "312", 1, 1, 15, "Not connected"),   # feed off: manifest cannot be confirmed
    ("XY", "flynas", "593", 1, 0, 20, "Connected"),        # strict: 1 bag, no extra
    ("TK", "Turkish Airlines", "235 236", 3, 1, 32, "Connected"),  # two BTIC issuer codes
]

# ─────────────────────────────── travelers ───────────────────────────────
# Areas the empty start has: Aziziyah, Al-Awali, Shisha. "Misfalah" is deliberately unmapped.
def T(nid, name, passport, flight, building, flat, street, district, phone, landmark, group, case,
      booking=None, bp=None, airline=True, mission=True, a_name=None, a_pass=None, a_flight=None, n_flight=None, m_name=None):
    return dict(nid=nid, name=name, passport=passport, flight=flight, building=building, flat=flat, street=street,
                district=district, phone=phone, landmark=landmark, group=group, case=case, booking=booking, bp=bp,
                airline=airline, mission=mission, a_name=a_name, a_pass=a_pass, a_flight=a_flight, n_flight=n_flight, m_name=m_name)

AZ, AW, SH = "Aziziyah", "Al-Awali", "Shisha"
TRAVELERS = [
    # ── SV 1821 · Saudia · Indonesia · Aziziyah ──
    T("2100000001", "Siti Rahayu", "A1234567", "SV 1821", "Burj Al Noor", "402", "King Fahd Rd", AZ, "+966500100001", "next to the pharmacy", "G-ID-12", "matched · same-address group (Burj Al Noor on SV 1821: 7 people — 3 clean + the 4 problem rows below)"),
    T("2100000002", "Budi Santoso", "A2345678", "SV 1821", "Burj Al Noor", "405", "King Fahd Rd", AZ, "+966500100002", "", "G-ID-12", "matched · same building, other flat → same stop"),
    T("2100000003", "Nur Aini", "A3456789", "SV 1821", "burj al-noor", "610", "", AZ, "+966500100003", "", "G-ID-12", "matched · building typed with hyphen/lowercase → still the same stop"),
    T("2100000004", "Agus Wijaya", "A4567890", "SV 1944", "Burj Al Noor", "702", "King Fahd Rd", AZ, "+966500100004", "", "G-ID-13", "matched · same building, same airline, OTHER flight → offered, not ticked"),
    T("2100000005", "Rina Kartika", "A5678901", "SV 1944", "Burj Al Noor", "703", "King Fahd Rd", AZ, "+966500100005", "", "G-ID-13", "matched · SV 1944"),
    T("2100000006", "Hendra Gunawan", "A6789012", "SV 1821", "Al Safwa Hotel", "12", "Ibrahim Al Khalil St", AZ, "+966500100006", "", "G-ID-12", "matched · Al Safwa Hotel"),
    T("2100000007", "Wulan Sari", "A7890123", "SV 1821", "Al-Safwah Hotel", "14", "Ibrahim Al Khalil St", AZ, "+966500100007", "", "G-ID-12", "matched · spelling 'Al-Safwah' ≠ 'Al Safwa' → separate stop (never guessed)"),
    T("2100000008", "Bambang Hartono", "A8901234", "SV 1821", "Al Safwa Hotel", "15", "", AZ, "+966500100008", "", "G-ID-12", "matched · Nusuk flight typed 'sv1821' → lands on SV 1821", n_flight="sv1821"),
    T("2100000009", "Ahmad Yusuf", "A9012345", "SV 1821", "Al Safwa Hotel", "16", "", AZ, "+966500100009", "", "G-ID-12", "mismatch · name (airline: 'Ahmed Yusof')", a_name="Ahmed Yusof"),
    T("2100000010", "Fitri Handayani", "A0123456", "SV 1821", "Burj Al Noor", "408", "", AZ, "+966500100010", "", "G-ID-12", "mismatch · passport (airline: A0123465, digits swapped)", a_pass="A0123465"),
    T("2100000011", "Joko Prasetyo", "B1122334", "SV 1821", "Burj Al Noor", "409", "", AZ, "+966500100011", "", "G-ID-12", "mismatch · flight (airline books him on SV 1944)", a_flight="SV 1944"),
    T("2100000012", "Lestari Wahyuni", "B2233445", "SV 1821", "Burj Al Noor", "410", "", AZ, "+966500100012", "", "G-ID-12", "missing · not in Hajj Mission", mission=False),
    T("2100000013", "Yanto Saputra", "B3344556", "SV 1821", "Burj Al Noor", "411", "", AZ, "+966500100013", "", "G-ID-12", "missing · not in airline file (Awaiting flight data)", airline=False),

    # ── GA 981 · Garuda · Indonesia · Aziziyah (20 kg limit: weigh 21 kg to see repack) ──
    T("2100000014", "Dewi Lestari", "B4455667", "GA 981", "Dar Al Salam", "11", "Al Hijrah Rd", AZ, "+966500100014", "opposite the clinic", "G-ID-14", "matched · same-address group (Dar Al Salam, 3)"),
    T("2100000015", "Rudi Hermawan", "B5566778", "GA 981", "Dar Al Salam", "12", "Al Hijrah Rd", AZ, "+966500100015", "", "G-ID-14", "matched"),
    T("2100000016", "Sri Mulyani", "B6677889", "GA 981", "Dar Al Salam", "14", "Al Hijrah Rd", AZ, "+966500100016", "", "G-ID-14", "matched"),
    T("2100000017", "Eko Purnomo", "B7788990", "GA 981", "Makkah Towers Residence", "301", "Ajyad St", AZ, "+966500100017", "", "G-ID-14", "matched · single at Makkah Towers (6E travelers there are another airline → not grouped)"),

    # ── PK 760 · PIA · Pakistan · Al-Awali ──
    T("2100000018", "Rizwan Ahmed", "PK1234567", "PK 760", "Awali Pearl Residence", "101", "Al Awali Rd", AW, "+966500100018", "", "G-PK-03", "matched · same-address group (Awali Pearl, 3)"),
    T("2100000019", "Mariam Khan", "PK2345678", "PK 760", "Awali Pearl Residence", "102", "Al Awali Rd", AW, "+966500100019", "", "G-PK-03", "matched"),
    T("2100000020", "Usman Tariq", "PK3456789", "PK 760", "Awali Pearl Residence", "103", "Al Awali Rd", AW, "+966500100020", "", "G-PK-03", "matched"),
    T("2100000021", "Aisha Bibi", "PK4567890", "PK 760", "Al Marwa Inn", "5", "", AW, "+966500100021", "", "G-PK-03", "matched · airline wrote 'AISHA  BIBI' (caps, double space) → still equal", a_name="AISHA  BIBI"),
    T("2100000022", "Muhammad Bilal", "PK5678901", "PK 760", "Al Marwa Inn", "6", "", "al-awali", "+966500100022", "", "G-PK-03", "matched · district typed 'al-awali' → still maps to Al-Awali"),

    # ── MH 151 · Malaysia Airlines · Shisha (0 extra bags) ──
    T("2100000023", "Nurul Huda", "MY1234567", "MH 151", "Shisha Garden Hotel", "21", "Shisha Rd", SH, "+966500100023", "", "G-MY-05", "matched · same-address group (Shisha Garden, MH, 3)"),
    T("2100000024", "Ahmad Faizal", "MY2345678", "MH 151", "Shisha Garden Hotel", "22", "Shisha Rd", SH, "+966500100024", "", "G-MY-05", "matched"),
    T("2100000025", "Siti Aminah", "MY3456789", "MH 151", "Shisha Garden Hotel", "23", "Shisha Rd", SH, "+966500100025", "", "G-MY-05", "matched"),
    T("2100000026", "Zulkifli Hassan", "MY4567890", "MH 151", "", "", "Shisha Rd", SH, "+966500100026", "white gate, ground floor", "G-MY-05", "matched · no building name → single visit, never grouped"),

    # ── BG 3011 · Biman · Bangladesh · Shisha (large group at one building) ──
    T("2100000027", "Abdul Mannan", "BD1000001", "BG 3011", "Al Hidaya Residence", "1", "Al Hidaya St", SH, "+966500100027", "", "G-BD-07", "matched · large group (Al Hidaya, 8)"),
    T("2100000028", "Rahima Begum", "BD1000002", "BG 3011", "Al Hidaya Residence", "2", "Al Hidaya St", SH, "+966500100028", "", "G-BD-07", "matched"),
    T("2100000029", "Mohammad Hossain", "BD1000003", "BG 3011", "Al Hidaya Residence", "3", "Al Hidaya St", SH, "+966500100029", "", "G-BD-07", "matched"),
    T("2100000030", "Shirin Akter", "BD1000004", "BG 3011", "Al Hidaya Residence", "4", "Al Hidaya St", SH, "+966500100030", "", "G-BD-07", "matched"),
    T("2100000031", "Abul Kalam", "BD1000005", "BG 3011", "Al Hidaya Residence", "5", "Al Hidaya St", SH, "+966500100031", "", "G-BD-07", "matched"),
    T("2100000032", "Nasima Khatun", "BD1000006", "BG 3011", "Al Hidaya Residence", "6", "Al Hidaya St", SH, "+966500100032", "", "G-BD-07", "matched"),
    T("2100000033", "Jamal Uddin", "BD1000007", "BG 3011", "Al Hidaya Residence", "7", "Al Hidaya St", SH, "+966500100033", "", "G-BD-07", "matched"),
    T("2100000034", "Rokeya Sultana", "BD1000008", "BG 3011", "Al Hidaya Residence", "8", "Al Hidaya St", SH, "+966500100034", "", "G-BD-07", "matched"),
    T("2100000035", "Abdul Karim", "BD1000009", "BG 3011", "Misfalah Tower", "3", "Misfalah Rd", "Misfalah", "+966500100035", "", "G-BD-07", "matched · district 'Misfalah' is no collection area → Unmapped address"),

    # ── 6E 61 · IndiGo · India (Kerala) · Aziziyah · feed NOT connected, 1 bag, 15 kg ──
    T("2100000036", "Mohammed Shafi", "N1234567", "6E 61", "Makkah Towers Residence", "1102", "Ajyad St", AZ, "+966500100036", "", "G-IN-09", "matched · airline feed Not connected → manifest cannot confirm"),
    T("2100000037", "Fathima Beevi", "N2345678", "6E 61", "Makkah Towers Residence", "1103", "Ajyad St", AZ, "+966500100037", "", "G-IN-09", "matched · 1 bag allowed, 15 kg"),
    T("2100000038", "Abdul Rahman, Haji", "N3456789", "6E 61", "Makkah Towers Residence", "1104", "Ajyad St", AZ, "+966500100038", "lift B, \"Tower 2\"", "G-IN-09", "matched · comma in name + quotes in landmark → CSV quoting"),

    # ── XY 401 · flynas · Egypt · Al-Awali (1 bag, no extra) ──
    T("2100000039", "Omar Farouk", "EG1234567", "XY 401", "Al Marwa Inn", "7", "", AW, "+966500100039", "", "G-EG-02", "matched · flynas 1 bag, no extra (same building as PK travelers, other airline → separate)"),
    T("2100000040", "Hoda Mahmoud", "EG2345678", "XY 401", "Al Marwa Inn", "8", "", AW, "+966500100040", "", "G-EG-02", "matched"),

    # ── TK 95 · Turkish · Türkiye · Shisha (3 bags, 32 kg, two issuer codes) ──
    T("2100000041", "Mehmet Yilmaz", "TR1234567", "TK 95", "Shisha Garden Hotel", "31", "Shisha Rd", SH, "+966500100041", "", "G-TR-01", "matched · 3 bags, 32 kg (same building as MH, other airline → separate)"),
    T("2100000042", "Ayse Demir", "TR2345678", "TK 95", "Shisha Garden Hotel", "32", "Shisha Rd", SH, "+966500100042", "", "G-TR-01", "matched"),
]

# In the airline file only (no Nusuk record): stays "missing · not in Nusuk".
AIRLINE_ONLY = [("PKZH01", "PK6789012", "Zainab Hussain", "PK 760", "BP0760099")]
# In the Hajj Mission file only: names nobody → counted as unmatched.
MISSION_ONLY = [("IN9999999", "Hamid Ansari", "G-IN-09")]


def booking_ref(t, i):
    return t["booking"] or f"{t['flight'][:2]}{t['nid'][-4:]}"

def bp_no(t, i):
    num = t["flight"].split()[1].zfill(4)
    return t["bp"] or f"BP{num}{t['nid'][-3:]}"


def write(path, cols, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(cols)
        w.writerows(rows)


# ─────────────── the airline's flight schedule (Ops) and documents file (Backend) ───────────────
# Ops uploads the schedule first: it is what makes the flights. The dates are counted from the day this script runs
# (Riyadh), so re-run it on the day you test: a schedule with a past date is refused. Three days out, the cut-off
# is 48–72 h away, so the airline documents are not yet due when the run starts.
SCHEDULE_COLS = ["flight", "flight_date", "departure_time", "baggage_cutoff_time", "airport"]
DOCS_COLS = ["booking_ref", "passport", "flight", "flight_date", "boarding_pass_no", "tag_no"]


def flight_day(days=3):
    riyadh = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=3)
    return (riyadh + datetime.timedelta(days=days)).date().isoformat()


def schedule(folder, flights, days=3):
    """One line per flight: departs 18:00, bags cut off at 12:00 (Riyadh), `days` from today, from JED."""
    write(os.path.join(folder, "01b-flight-schedule.csv"), SCHEDULE_COLS,
          [[f, flight_day(days), "18:00", "12:00", "JED"] for f in flights])


def btic(code):
    return next(p[2] for p in POLICY if p[0] == code).split()[0]


def bags_allowed(code):
    return next(p[3] for p in POLICY if p[0] == code)


def tag_no(flight, set_no, n, bag):
    """The airline's 10-digit tag: its BTIC code (3) + the set (1) + the traveler (4) + the bag (2)."""
    return f"{btic(flight[:2])}{set_no}{n:04d}{bag:02d}"


def doc_rows(people, set_no, extra=None):
    """people: (n, booking_ref, passport, flight, boarding_pass). One row per tag, as many as the airline allows."""
    rows = []
    for n, ref, passport, flight, bp in people:
        for bag in range(1, bags_allowed(flight[:2]) + (extra or {}).get(n, 0) + 1):
            rows.append([ref, passport, flight, "", bp, tag_no(flight, set_no, n, bag)])
    return rows


def main():
    write(os.path.join(MAIN, "01-airline-policy.csv"), POLICY_COLS, POLICY)

    write(os.path.join(MAIN, "02-nusuk.csv"),
          ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"],
          [[t["nid"], t["name"], t["passport"], t["n_flight"] or t["flight"], t["building"], t["flat"], t["street"],
            t["district"], t["phone"], t["landmark"]] for t in TRAVELERS])

    air = [[booking_ref(t, i), t["a_pass"] or t["passport"], t["a_name"] or t["name"], t["a_flight"] or t["flight"], bp_no(t, i)]
           for i, t in enumerate(TRAVELERS) if t["airline"]]
    air += [list(r) for r in AIRLINE_ONLY]
    write(os.path.join(MAIN, "03-airline.csv"), ["booking_ref", "passport", "name", "flight", "boarding_pass_no"], air)

    mis = [[t["passport"], t["m_name"] or t["name"], t["group"]] for t in TRAVELERS if t["mission"]]
    mis += [[p, n, "G-PK-03"] for _, p, n, _, _ in AIRLINE_ONLY]
    mis += [list(r) for r in MISSION_ONLY]
    write(os.path.join(MAIN, "04-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    schedule(MAIN, sorted({t["flight"] for t in TRAVELERS}))
    # the airline's documents: only for travelers whose data matches (the others are not verified)
    clean = [(i + 1, booking_ref(t, i), t["passport"], t["flight"], bp_no(t, i))
             for i, t in enumerate(TRAVELERS) if t["case"].startswith("matched")]
    write(os.path.join(MAIN, "05-airline-documents.csv"), DOCS_COLS, doc_rows(clean, 1))

    # traveler cheat sheet: who is who, and what the run should show
    write(os.path.join(MAIN, "travelers-expected.csv"),
          ["nusuk_id", "name", "passport", "flight", "area", "building", "in_nusuk", "in_airline", "in_mission", "expected"],
          [[t["nid"], t["name"], t["passport"], t["flight"], t["district"], t["building"] or "—", "yes",
            "yes" if t["airline"] else "no", "yes" if t["mission"] else "no", t["case"]] for t in TRAVELERS]
          + [["—", n, p, f, "—", "—", "no", "yes", "yes", "missing · not in Nusuk (airline + mission only)"] for _, p, n, f, _ in AIRLINE_ONLY]
          + [["—", n, p, "—", "—", "—", "no", "no", "yes", "names nobody → counted as unmatched"] for p, n, _ in MISSION_ONLY])

    # ─────────────── edge cases: each file is imported on its own ───────────────
    E = lambda name, cols, rows: write(os.path.join(EDGE, name), cols, rows)
    P = POLICY_COLS
    E("policy-bad-btic.csv", P, [["SV", "Saudia", "65", 2, 2, 23, "Connected"]])
    E("policy-duplicate-code.csv", P, [["SV", "Saudia", "065", 2, 2, 23, "Connected"], ["SV", "Saudia", "065", 1, 0, 20, "Connected"]])
    E("policy-missing-column.csv", ["code", "name", "bags_allowed"], [["SV", "Saudia", 2]])
    E("policy-header-only.csv", P, [])
    E("policy-bad-feed-status.csv", P, [["SV", "Saudia", "065", 2, 2, 23, "connected"]])
    E("policy-weight-too-high.csv", P, [["SV", "Saudia", "065", 2, 2, 55, "Connected"]])
    E("policy-bags-not-whole.csv", P, [["SV", "Saudia", "065", 1.5, 2, 23, "Connected"]])
    E("policy-bad-code.csv", P, [["SVA", "Saudia", "065", 2, 2, 23, "Connected"]])
    E("policy-good-then-bad.csv", P, [["QR", "Qatar Airways", "157", 2, 1, 23, "Connected"], ["EK", "Emirates", "17", 2, 1, 30, "Connected"]])
    E("policy-update-blank-cells.csv", P, [["SV", "Saudia", "065", 1, "", "", ""]])
    N = ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"]
    E("nusuk-bad-id.csv", N, [["210000001", "Short Id", "Z1111111", "SV 1821", "Burj Al Noor", "1", "", AZ, "", ""]])
    E("nusuk-blank-passport.csv", N, [["2100000901", "No Passport", "", "SV 1821", "Burj Al Noor", "1", "", AZ, "", ""]])
    E("nusuk-missing-column.csv", ["nusuk_id", "name", "passport"], [["2100000902", "No Flight Col", "Z2222222"]])
    E("nusuk-unknown-airline.csv", N, [["2100000903", "Khalid Mansour", "AE1234567", "EK 2", "Burj Al Noor", "1", "", AZ, "", ""],
                                       ["2100000904", "Laila Hamdan", "AE2345678", "SV 1821", "Burj Al Noor", "2", "", AZ, "", ""]])
    E("airline-missing-column.csv", ["booking_ref", "passport", "name"], [["SVX001", "A1234567", "Siti Rahayu"]])
    E("mission-header-only.csv", ["passport", "name", "group_no"], [])
    E("mission-blank-name.csv", ["passport", "name", "group_no"], [["A1234567", "", "G-ID-12"]])
    E("schedule-unknown-airline.csv", SCHEDULE_COLS, [["SV 1821", flight_day(), "18:00", "12:00", "JED"], ["EK 2", flight_day(), "18:00", "12:00", "JED"]])
    E("schedule-bad-time.csv", SCHEDULE_COLS, [["SV 1821", flight_day(), "18:00", "25:00", "JED"]])
    E("schedule-past-date.csv", SCHEDULE_COLS, [["SV 1821", "2025-05-20", "18:00", "12:00", "JED"]])
    E("schedule-duplicate.csv", SCHEDULE_COLS, [["SV 1821", flight_day(), "18:00", "12:00", "JED"], ["SV 1821", flight_day(), "19:00", "13:00", "JED"]])
    E("schedule-unknown-airport.csv", SCHEDULE_COLS, [["SV 1821", flight_day(), "18:00", "12:00", "XXX"]])
    E("schedule-missing-column.csv", ["flight", "flight_date", "departure_time"], [["SV 1821", flight_day(), "18:00"]])


# ─────────────── three-flights/: 3 flights × 6 travelers, 2 per area, all clean ───────────────
THREE = os.path.join(HERE, "three-flights")
THREE_FLIGHTS = [
    # flight, policy row, mission group, travelers: (name, passport) ×6 → 2 Aziziyah, 2 Al-Awali, 2 Shisha
    ("SV 1821", POLICY[0], "G-ID-21", [("Siti Rahayu", "C1000001"), ("Budi Santoso", "C1000002"), ("Nur Aini", "C1000003"),
                                       ("Hendra Gunawan", "C1000004"), ("Wulan Sari", "C1000005"), ("Agus Wijaya", "C1000006"),
                                       ("Yanto Saputra", "C1000007"), ("Fitri Handayani", "C1000008"), ("Joko Prasetyo", "C1000009"),
                                       ("Lestari Wahyuni", "C1000010"), ("Ahmad Yusuf", "C1000011"), ("Ratna Dewi", "C1000012")]),
    ("GA 981", POLICY[1], "G-ID-22", [("Dewi Lestari", "C2000001"), ("Rudi Hermawan", "C2000002"), ("Sri Mulyani", "C2000003"),
                                      ("Eko Purnomo", "C2000004"), ("Rina Kartika", "C2000005"), ("Bambang Hartono", "C2000006"),
                                      ("Andi Wibowo", "C2000007"), ("Putri Ayu", "C2000008"), ("Dedi Kurniawan", "C2000009"),
                                      ("Sari Indah", "C2000010"), ("Teguh Santoso", "C2000011"), ("Maya Anggraini", "C2000012")]),
    ("PK 760", POLICY[2], "G-PK-23", [("Rizwan Ahmed", "C3000001"), ("Mariam Khan", "C3000002"), ("Usman Tariq", "C3000003"),
                                      ("Aisha Bibi", "C3000004"), ("Muhammad Bilal", "C3000005"), ("Zainab Hussain", "C3000006"),
                                      ("Imran Shah", "C3000007"), ("Fatima Noor", "C3000008"), ("Hamza Ali", "C3000009"),
                                      ("Sana Iqbal", "C3000010"), ("Kashif Raza", "C3000011"), ("Nadia Perveen", "C3000012")]),
]
# Travelers 1–6 of a flight: 2 per area in the first building. Travelers 7–12: 2 per area in a second building.
# So each flight has 2 stops in every area.
THREE_BUILDINGS = {
    "SV 1821": [("Burj Al Noor", "King Fahd Rd", AZ), ("Awali Pearl Residence", "Al Awali Rd", AW), ("Shisha Garden Hotel", "Shisha Rd", SH),
                ("Al Rawda Tower", "King Fahd Rd", AZ), ("Awali Gardens", "Al Awali Rd", AW), ("Shisha Crescent Hotel", "Shisha Rd", SH)],
    "GA 981": [("Dar Al Salam", "Al Hijrah Rd", AZ), ("Al Marwa Inn", "Al Awali Rd", AW), ("Al Hidaya Residence", "Al Hidaya St", SH),
               ("Al Fajr Residence", "Al Hijrah Rd", AZ), ("Al Marwa Tower", "Al Awali Rd", AW), ("Al Hidaya Annex", "Al Hidaya St", SH)],
    "PK 760": [("Makkah Towers Residence", "Ajyad St", AZ), ("Al Noor Suites", "Al Awali Rd", AW), ("Shisha Plaza Hotel", "Shisha Rd", SH),
               ("Zamzam Residency", "Ajyad St", AZ), ("Awali Heights", "Al Awali Rd", AW), ("Shisha Palm Inn", "Shisha Rd", SH)],
}


def three_flights():
    nusuk, air, mis, cheat, docs = [], [], [], [], []
    first = sum(min(len(p), 6) for *_, p in THREE_FLIGHTS)  # travelers 1–6 of each flight keep IDs 01–18
    for f, (flight, _, group, people) in enumerate(THREE_FLIGHTS):
        for i, (name, passport) in enumerate(people):
            n = f * 6 + i + 1 if i < 6 else first + f * 6 + (i - 6) + 1
            nid = f"22000000{n:02d}"
            building, street, district = THREE_BUILDINGS[flight][i // 2]
            flat = str(101 + i)
            num = flight.split()[1].zfill(4)
            ref = f"{flight[:2]}{nid[-4:]}"
            nusuk.append([nid, name, passport, flight, building, flat, street, district, f"+9665002{n:05d}", ""])
            air.append([ref, passport, name, flight, f"BP{num}{n:03d}"])
            mis.append([passport, name, group])
            cheat.append([nid, passport, name, flight, district, building, flat, ref])
            docs.append((n, ref, passport, flight, f"BP{num}{n:03d}"))
    schedule(THREE, [f[0] for f in THREE_FLIGHTS])
    write(os.path.join(THREE, "05-airline-documents.csv"), DOCS_COLS, doc_rows(docs, 2))
    write(os.path.join(THREE, "01-airline-policy.csv"), POLICY_COLS, [f[1] for f in THREE_FLIGHTS])
    write(os.path.join(THREE, "02-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    write(os.path.join(THREE, "03-airline.csv"), ["booking_ref", "passport", "name", "flight", "boarding_pass_no"], air)
    write(os.path.join(THREE, "04-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    write(os.path.join(THREE, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "area", "building", "flat_no", "booking_ref"], cheat)


# ─────────────── five-flights/: 5 airlines × 1 flight × 10 travelers, all clean ───────────────
FIVE = os.path.join(HERE, "five-flights")
FIVE_FLIGHTS = [
    # flight, policy row, mission group, passport prefix, 10 travelers
    ("SV 1821", POLICY[0], "G-EG-31", "E", ["Mahmoud Hassan", "Amira Farouk", "Khaled Mostafa", "Heba Saeed", "Tarek Nabil",
                                           "Mona Ibrahim", "Youssef Adel", "Dina Samir", "Omar Fathy", "Laila Mansour"]),
    ("GA 981", POLICY[1], "G-ID-32", "F", ["Siti Nurhaliza", "Bayu Pratama", "Intan Permata", "Rizky Ramadhan", "Dewi Kusuma",
                                          "Fajar Nugroho", "Ayu Lestari", "Hadi Susanto", "Nia Rahmawati", "Irfan Hakim"]),
    ("PK 760", POLICY[2], "G-PK-33", "G", ["Abdul Rehman", "Saima Akhtar", "Farhan Qureshi", "Rabia Siddiqui", "Asif Mehmood",
                                          "Hina Javed", "Waqas Anwar", "Amna Riaz", "Tahir Hussain", "Shazia Malik"]),
    ("MH 151", POLICY[3], "G-MY-34", "H", ["Mohd Azlan", "Nur Aisyah", "Hafiz Ismail", "Siti Zubaidah", "Amirul Hakim",
                                          "Farah Nadia", "Zulkifli Omar", "Aminah Yusof", "Khairul Anuar", "Rosnah Abdullah"]),
    ("BG 3011", POLICY[4], "G-BD-35", "K", ["Rafiqul Islam", "Nasrin Akter", "Mizanur Rahman", "Shirin Sultana", "Kamal Hossain",
                                           "Taslima Begum", "Jahangir Alam", "Rokeya Khatun", "Shahidul Haque", "Parvin Ahmed"]),
]
# Each flight: 4 in Aziziyah (2 buildings × 2), 3 in Al-Awali (1 building), 3 in Shisha (1 building) → 4 stops per flight.
FIVE_PLACES = [0, 0, 1, 1, 2, 2, 2, 3, 3, 3]
FIVE_BUILDINGS = {
    "SV 1821": [("Burj Al Noor", "King Fahd Rd", AZ), ("Al Rawda Tower", "King Fahd Rd", AZ),
                ("Awali Pearl Residence", "Al Awali Rd", AW), ("Shisha Garden Hotel", "Shisha Rd", SH)],
    "GA 981": [("Dar Al Salam", "Al Hijrah Rd", AZ), ("Al Fajr Residence", "Al Hijrah Rd", AZ),
               ("Al Marwa Inn", "Al Awali Rd", AW), ("Al Hidaya Residence", "Al Hidaya St", SH)],
    "PK 760": [("Makkah Towers Residence", "Ajyad St", AZ), ("Zamzam Residency", "Ajyad St", AZ),
               ("Al Noor Suites", "Al Awali Rd", AW), ("Shisha Plaza Hotel", "Shisha Rd", SH)],
    "MH 151": [("Al Safa Tower", "King Abdulaziz Rd", AZ), ("Al Kawthar Residence", "King Abdulaziz Rd", AZ),
               ("Awali Gardens", "Al Awali Rd", AW), ("Shisha Crescent Hotel", "Shisha Rd", SH)],
    "BG 3011": [("Al Huda Residence", "Ibrahim Al Khalil St", AZ), ("Al Iman Tower", "Ibrahim Al Khalil St", AZ),
                ("Awali Heights", "Al Awali Rd", AW), ("Shisha Palm Inn", "Shisha Rd", SH)],
}


def five_flights():
    nusuk, air, mis, cheat, docs = [], [], [], [], []
    for f, (flight, _, group, prefix, people) in enumerate(FIVE_FLIGHTS):
        for i, name in enumerate(people):
            n = f * 10 + i + 1
            nid = f"23000000{n:02d}"
            passport = f"{prefix}{f + 1}{i + 1:06d}"
            building, street, district = FIVE_BUILDINGS[flight][FIVE_PLACES[i]]
            flat = str(201 + i)
            code, num = flight.split()
            ref = f"{code}5{n:03d}"
            nusuk.append([nid, name, passport, flight, building, flat, street, district, f"+9665003{n:05d}", ""])
            air.append([ref, passport, name, flight, f"BP{num.zfill(4)}5{n:02d}"])
            mis.append([passport, name, group])
            cheat.append([nid, passport, name, flight, district, building, flat, ref])
            docs.append((n, ref, passport, flight, f"BP{num.zfill(4)}5{n:02d}"))
    schedule(FIVE, [f[0] for f in FIVE_FLIGHTS])
    write(os.path.join(FIVE, "05-airline-documents.csv"), DOCS_COLS, doc_rows(docs, 3))
    write(os.path.join(FIVE, "01-airline-policy.csv"), POLICY_COLS, [f[1] for f in FIVE_FLIGHTS])
    write(os.path.join(FIVE, "02-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    write(os.path.join(FIVE, "03-airline.csv"), ["booking_ref", "passport", "name", "flight", "boarding_pass_no"], air)
    write(os.path.join(FIVE, "04-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    write(os.path.join(FIVE, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "area", "building", "flat_no", "booking_ref"], cheat)


# ───────────── airline documents + door checks (`airline-docs/`): 2 flights × 11 travelers ─────────────
# Tests the boarding pass and tag workflow: Backend records the airline's pre-printed boarding passes and tags
# (From the airline), Check-in scans the Nusuk ID card (or types it), then the boarding pass, then tags and weighs each bag.
DOCS = os.path.join(HERE, "airline-docs")
DOCS_FLIGHTS = [("SV 1821", POLICY[0], "G-EG-41", "L"), ("GA 981", POLICY[1], "G-ID-42", "M")]
# flight, name, building, street, district, flat, has boarding pass, what this traveler tests
DOCS_PEOPLE = [
    ("SV 1821", "Layla Haddad", "Burj Al Noor", "King Fahd Rd", AZ, "301", True, "normal; the Nusuk ID is typed with Manual entry"),
    ("SV 1821", "Yusuf Karim", "Burj Al Noor", "King Fahd Rd", AZ, "302", True, "same building as Layla: one stop, but his own ID and pass"),
    ("SV 1821", "Rania Fawzi", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "105", True, "wrong ID then wrong pass are refused (use Layla's)"),
    ("SV 1821", "Mona Saleh", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "12", True, "the boarding pass typed with spaces"),
    ("SV 1821", "Tariq Aziz", "Shisha Garden Hotel", "Shisha Rd", SH, "7", False, "the airline gave NO boarding pass: check-in is not held"),
    ("GA 981", "Dewi Anggraini", "Dar Al Salam", "Al Hijrah Rd", AZ, "11", True, "normal"),
    ("GA 981", "Budi Hartono", "Dar Al Salam", "Al Hijrah Rd", AZ, "12", True, "same building as Dewi"),
    ("GA 981", "Siti Nurhaliza", "Al Marwa Inn", "Al-Awali Main Rd", AW, "4", True, "three wrong Nusuk IDs raise a High Data Mismatch"),
    ("GA 981", "Ahmad Fauzi", "Al Hidaya Residence", "Shisha Rd", SH, "9", True, "normal"),
    ("SV 1821", "Nabil Qasim", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "106", True, "brings 1 bag of the 2 allowed: the left-over tag is Unused and goes back to Backend"),
    ("SV 1821", "Huda Mansour", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "14", True, "brings 3 bags: the extra bag waits for a tag from Backend"),
]


def airline_docs():
    nusuk, air, mis, cheat, docs = [], [], [], [], []
    for n, (flight, name, building, street, district, flat, has_bp, case) in enumerate(DOCS_PEOPLE, start=1):
        f = next(i for i, x in enumerate(DOCS_FLIGHTS) if x[0] == flight)
        _, _, group, prefix = DOCS_FLIGHTS[f]
        nid = f"24000000{n:02d}"
        passport = f"{prefix}{f + 1}{n:06d}"
        code, num = flight.split()
        ref = f"{code}6{n:03d}"
        bp = f"BP{num.zfill(4)}6{n:02d}" if has_bp else ""
        nusuk.append([nid, name, passport, flight, building, flat, street, district, f"+9665004{n:05d}", ""])
        air.append([ref, passport, name, flight, bp])
        mis.append([passport, name, group])
        cheat.append([nid, passport, name, flight, district, building, flat, ref, bp or "(none)", case])
        docs.append((n, ref, passport, flight, bp))
    schedule(DOCS, [x[0] for x in DOCS_FLIGHTS])
    # The airline's file comes in two parts: Mona Saleh's (n 4) arrives late. Huda Mansour (n 11) gets a spare third tag
    # for the extra bag she brings to the door.
    rows = doc_rows(docs, 4, extra={11: 1})
    mona = [r for r in rows if r[0] == "SV6004"]
    write(os.path.join(DOCS, "05-airline-documents-part1.csv"), DOCS_COLS, [r for r in rows if r[0] != "SV6004"])
    write(os.path.join(DOCS, "06-airline-documents-part2.csv"), DOCS_COLS, mona)
    by_ref = {d[1]: d for d in docs}
    lay, yus, rania, tariq = by_ref["SV6001"], by_ref["SV6002"], by_ref["SV6003"], by_ref["SV6005"]
    write(os.path.join(DOCS, "07-airline-documents-refused.csv"), DOCS_COLS, [
        ["SV6001", lay[2], "SV 1821", "", lay[4], tag_no("SV 1821", 4, 1, 1)],                 # already on file: counted, not refused
        ["SV6099", "L9999999", "SV 1821", "", "", tag_no("SV 1821", 4, 99, 1)],                # nobody on the flight
        ["SV6001", lay[2], "SV 1899", "", lay[4], tag_no("SV 1821", 4, 1, 9)],                 # flight not in the schedule
        ["SV6002", yus[2], "SV 1821", "", lay[4], tag_no("SV 1821", 4, 2, 9)],                 # someone else's boarding pass
        ["SV6003", rania[2], "SV 1821", "", rania[4], tag_no("SV 1821", 4, 1, 2)],             # Layla's tag, already on file
        ["SV6003", rania[2], "SV 1821", "", rania[4], f"126{4}{3:04d}09"],                      # a Garuda tag on a Saudia flight
        ["SV6005", tariq[2], "SV 1821", "", "", tag_no("SV 1821", 4, 5, 3)],                   # Tariq's 3rd and 4th: allowed (2 + 2)
        ["SV6005", tariq[2], "SV 1821", "", "", tag_no("SV 1821", 4, 5, 4)],
        ["SV6005", tariq[2], "SV 1821", "", "", tag_no("SV 1821", 4, 5, 5)],                   # his 5th: one too many
        ["SV6010", by_ref["SV6010"][2], "SV 1821", "", by_ref["SV6010"][4], tag_no("SV 1821", 4, 10, 3)],  # Nabil's 3rd: allowed
        ["SV6010", by_ref["SV6010"][2], "SV 1821", "", by_ref["SV6010"][4], tag_no("SV 1821", 4, 10, 3)],  # the same tag again
    ])
    write(os.path.join(DOCS, "01-airline-policy.csv"), POLICY_COLS, [x[1] for x in DOCS_FLIGHTS])
    write(os.path.join(DOCS, "02-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    write(os.path.join(DOCS, "03-airline.csv"), ["booking_ref", "passport", "name", "flight", "boarding_pass_no"], air)
    write(os.path.join(DOCS, "04-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    write(os.path.join(DOCS, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "area", "building", "flat_no", "booking_ref", "boarding_pass_no", "tests"], cheat)


# ───────────── prohibited items at screening (`prohibited-items/`): 2 flights × 10 travelers ─────────────
# Each traveler is one case for the Warehouse Manager at screening. The four import files bring them in as usual;
# cases.csv says, per traveler and bag, what to record, where the item goes, and how the bag ends.
# The witness is always a second member of staff, never the person signed in (WM-001, Faisal).
ITEMS = os.path.join(HERE, "prohibited-items")
ITEMS_FLIGHTS = [("SV 1821", POLICY[0], "G-EG-51", "R"), ("PK 760", POLICY[2], "G-PK-52", "Q")]
W = "Omar Saleh"
# flight, name, building, street, district, flat, [ (bag, item type, qty, description, outcome, proof, witness) ], bag ends, what it tests
ITEMS_PEOPLE = [
    ("SV 1821", "Karim Nasser", "Burj Al Noor", "King Fahd Rd", AZ, "501", [],
     "Clear bag 1 with the note 'Alarm at the X-ray, nothing inside' (Nothing found)", "a bag set aside where nothing is found: a note is required to clear it"),
    ("SV 1821", "Salma Idris", "Burj Al Noor", "King Fahd Rd", AZ, "502",
     [(1, "Power bank or loose battery", 2, "black 20000 mAh", "Kept in store", "shelf B-3", W)],
     "Clear bag 1; later Warehouse -> Prohibited items -> Give back to 'Salma Idris' (ID checked)", "stored item, then given back to its owner; the traveler is told at Clear"),
    ("SV 1821", "Hamza Rauf", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "201",
     [(1, "Lighter or matches", 1, "", "Destroyed", "note: emptied and put in the fire bin", "Faisal")],
     "First try the witness 'Faisal' (refused: that is you), then 'Omar Saleh'; clear bag 1", "the witness must be someone else"),
    ("SV 1821", "Amina Yusuf", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "202",
     [(2, "Liquid (for example Zamzam water)", 1, "5 litre can", "Given to the traveler", "given to: Bilal Yusuf (son), ID checked", W)],
     "Clear bag 2; bag 1 goes on untouched", "item given to a relative; only one of her two bags is set aside"),
    ("SV 1821", "Farid Haddad", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "21",
     [(1, "Aerosol or gas can", 3, "insect spray", "Kept in store", "shelf B-4", W),
      (1, "Sharp object", 1, "kitchen knife", "Destroyed", "note: cut and put in the sharps box", W)],
     "Clear bag 1 only after BOTH items are removed (Clear is refused while one is still Found)", "two items in one bag; add 3 photos, a 4th is refused"),
    ("PK 760", "Imran Qureshi", "Shisha Garden Hotel", "Shisha Rd", SH, "8",
     [(1, "Fuel or flammable liquid", 1, "1 litre petrol bottle", "Handed to the authorities", "officer: Lt. Saad Harbi · ref: MKK-2027-0415", W)],
     "Clear bag 1. The traveler is never told; Ops gets a warning", "dangerous item: only 'Handed to the authorities' is accepted (try 'Destroyed' first)"),
    ("PK 760", "Tahir Mahmood", "Shisha Garden Hotel", "Shisha Rd", SH, "9",
     [(1, "Weapon", 1, "folding knife, 20 cm blade", "(stays in the bag)", "", "")],
     "Refuse bag 1 (reason 'Weapon found', kept at 'Cage 1'), then Hand to authorities (Lt. Saad Harbi, MKK-2027-0416). Bag 2 flies", "refused bag with a dangerous item: it cannot go back to the traveler; the flight can still close"),
    ("PK 760", "Nadia Aslam", "Al Hidaya Residence", "Shisha Rd", SH, "3",
     [(1, "Other", 1, "large gas cylinder for cooking", "(stays in the bag)", "", "")],
     "Refuse bag 1 (reason 'Cylinder too big to remove', kept at 'Cage 2'), then Return to traveler (ID checked, signature 'Nadia Aslam')", "refused bag returned to the traveler; 'Other' needs a description"),
    ("PK 760", "Zubair Khan", "Al Hidaya Residence", "Shisha Rd", SH, "4",
     [(2, "Sharp object", 1, "scissors", "(mark as mistake)", "reason: 'It was a plastic comb'", "")],
     "Record it, then Mark as a mistake ('It was a plastic comb'); the record stays. Clear bag 2 with Nothing found and a note", "a wrong record is kept, marked, never deleted"),
    ("PK 760", "Saima Riaz", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "22",
     [(1, "Power bank or loose battery", 1, "white", "Kept in store", "shelf C-1", W)],
     "In the scan dialog, open 'The tag cannot be scanned', type 'Saima' in the box 'Tag number, its last 4 digits, or the traveler's name' and tap Use this bag (logged MANUAL); then record, remove, clear bag 1", "unreadable tag: the bag is found by name"),
]


def prohibited_items():
    nusuk, air, mis, cheat, cases, docs = [], [], [], [], [], []
    for n, (flight, name, building, street, district, flat, items, ends, tests) in enumerate(ITEMS_PEOPLE, start=1):
        f = next(i for i, x in enumerate(ITEMS_FLIGHTS) if x[0] == flight)
        _, _, group, prefix = ITEMS_FLIGHTS[f]
        nid = f"25000000{n:02d}"
        passport = f"{prefix}{f + 1}{n:06d}"
        code, num = flight.split()
        ref = f"{code}7{n:03d}"
        bp = f"BP{num.zfill(4)}7{n:02d}"
        nusuk.append([nid, name, passport, flight, building, flat, street, district, f"+9665005{n:05d}", ""])
        air.append([ref, passport, name, flight, bp])
        mis.append([passport, name, group])
        cheat.append([nid, passport, name, flight, district, building, flat, bp, tests])
        docs.append((n, ref, passport, flight, bp))
        rows = items or [(1, "(none)", "", "", "", "", "")]
        for bag, kind, qty, desc, outcome, proof, witness in rows:
            cases.append([n, name, flight, bag, kind, qty, desc, outcome, proof, witness, ends])
    schedule(ITEMS, [x[0] for x in ITEMS_FLIGHTS])
    write(os.path.join(ITEMS, "05-airline-documents.csv"), DOCS_COLS, doc_rows(docs, 5))
    write(os.path.join(ITEMS, "01-airline-policy.csv"), POLICY_COLS, [x[1] for x in ITEMS_FLIGHTS])
    write(os.path.join(ITEMS, "02-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    write(os.path.join(ITEMS, "03-airline.csv"), ["booking_ref", "passport", "name", "flight", "boarding_pass_no"], air)
    write(os.path.join(ITEMS, "04-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    write(os.path.join(ITEMS, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "area", "building", "flat_no", "boarding_pass_no", "tests"], cheat)
    write(os.path.join(ITEMS, "cases.csv"), ["case", "traveler", "flight", "bag", "item_type", "quantity", "description", "where_it_goes", "proof", "witness", "then"], cases)


# ───────────── transport voucher for the airport truck (`transport-voucher/`): 2 flights × 10 travelers ─────────────
# Three airport truck runs from WH-MAKKAH, with the fleet every empty start has (TRK-001..003, DRV-001..003).
# cases.csv is the script, one line per step, in order: who does it, what to type, what they should see.
VOUCH = os.path.join(HERE, "transport-voucher")
VOUCH_FLIGHTS = [("SV 1821", POLICY[0], "G-EG-61", "T"), ("GA 981", POLICY[1], "G-ID-62", "U")]
# flight, name, building, street, district, flat, airport run
VOUCH_PEOPLE = [
    ("SV 1821", "Adel Mansour", "Burj Al Noor", "King Fahd Rd", AZ, "601", 1),
    ("SV 1821", "Rasha Kamal", "Burj Al Noor", "King Fahd Rd", AZ, "602", 1),
    ("SV 1821", "Hisham Darwish", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "301", 1),
    ("SV 1821", "Lina Barakat", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "302", "1 (bag 2 is taken off, goes on run 2)"),
    ("SV 1821", "Omar Shafik", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "31", 2),
    ("SV 1821", "Dalia Nour", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "32", 2),
    ("GA 981", "Rizky Pratama", "Dar Al Salam", "Al Hijrah Rd", AZ, "21", 3),
    ("GA 981", "Putri Ayu", "Dar Al Salam", "Al Hijrah Rd", AZ, "22", 3),
    ("GA 981", "Fajar Nugroho", "Shisha Garden Hotel", "Shisha Rd", SH, "11", 3),
    ("GA 981", "Intan Permata", "Shisha Garden Hotel", "Shisha Rd", SH, "12", 3),
]
WM, TM, APC, OPS = "Warehouse (WM-001)", "Transport (TM-001)", "Airport (APC-001)", "Ops (OPS-001)"
# run, who, do, type, you should see
VOUCH_STEPS = [
    ("1", TM, "Dispatch -> Airport runs -> send an airport truck to WH-MAKKAH", "truck TRK-002, driver Idris Mwangi (DRV-002)", "the run is open at the warehouse"),
    ("1", WM, "Loading -> scan the airport truck QR (Manual entry)", "TRK-002", "the truck is accepted"),
    ("1", WM, "tick the 8 SV 1821 bags of Adel, Rasha, Hisham and Lina -> type the count -> Load the picked bags", "8", "8 bags Loaded to Airport Truck"),
    ("1", WM, "Issue transport voucher with the seal box empty", "", "Type the seal number fitted to the truck door."),
    ("1", WM, "type the seal, leave 'Driver's ID checked' unticked", "SEAL-1001", "Check the driver's ID."),
    ("1", WM, "tick the ID -> Issue", "SEAL-1001", "voucher TRV-<trip no.> issued; Transport and Airport are told 8 bag(s), SV 1821"),
    ("1", WM, "the voucher's menu -> Cancel voucher with a short reason, then a real one", "no / Wrong bag loaded", "Write why the voucher is cancelled.; then the load is open again"),
    ("1", WM, "Lina Barakat's bag 2 -> menu -> Take off the truck", "", "the bag is Screened again; 7 on the truck"),
    ("1", WM, "Issue transport voucher with the old seal", "SEAL-1001", "The doors were opened after seal SEAL-1001. Fit a new seal and type its number."),
    ("1", WM, "Issue with a new seal, ID ticked", "SEAL-1002", "voucher TRV-<trip no.>-2, 7 bags"),
    ("1", TM, "Airport trips -> the run -> Depart -> Arrived", "", "the bags are In Transit to Airport, then the truck is at the gate"),
    ("1", APC, "Transport voucher of the truck before the seal check", "", "no seal number and no Print button"),
    ("1", APC, "Seal check -> type the seal on the door", "SEAL-1002", "Seal SEAL-1002 matches - start the offload."),
    ("1", APC, "Offload -> scan the truck -> type the count", "TRK-002 / 7", "7 bags Received at Airport; the voucher reads Received 7 of 7"),
    ("2", TM, "send the next airport truck", "truck TRK-003, driver Tariq Siddiqui (DRV-003)", "the run is open"),
    ("2", WM, "scan TRK-003, tick the 5 bags left (Omar, Dalia, and Lina's bag 2), count, load", "TRK-003 / 5", "5 bags Loaded to Airport Truck"),
    ("2", WM, "Issue transport voucher", "SEAL-2001", "voucher TRV-<trip no.>"),
    ("2", TM, "before it leaves: Reroute -> another driver, with a reason", "Hamza Qureshi (DRV-001) / Driver unwell", "a message 'Transport voucher TRV-<trip no.> cancelled': Driver changed: Driver unwell. TRK-003 cannot leave until the warehouse issues a new one."),
    ("2", TM, "Depart", "", "The warehouse must issue the transport voucher first."),
    ("2", WM, "Issue again with the SAME seal (the doors were not opened)", "SEAL-2001", "accepted: voucher TRV-<trip no.>-2 names Hamza Qureshi"),
    ("2", TM, "Depart -> on the road: Reroute -> another truck, with the new truck's seal", "TRK-001 / Truck broke down / SEAL-2002", "the voucher is NOT cancelled; it carries 'Changed on the road to truck TRK-001: Truck broke down.' TRK-003 goes Off duty"),
    ("2", APC, "Seal check", "SEAL-2002", "Seal SEAL-2002 matches - start the offload."),
    ("2", APC, "Offload TRK-001 -> count", "TRK-001 / 5", "5 bags Received at Airport"),
    ("2", TM, "Trucks -> TRK-003 -> set Available again (it was repaired)", "", "TRK-003 Available"),
    ("3", TM, "send the airport truck for GA 981", "truck TRK-002, driver Idris Mwangi (DRV-002)", "the run is open"),
    ("3", WM, "scan TRK-002, tick the 8 GA 981 bags, count, load, Issue transport voucher", "TRK-002 / 8 / SEAL-3001", "voucher TRV-<trip no.>"),
    ("3", TM, "before it leaves: Reroute -> another truck", "TRK-003 / Flat tyre", "the voucher is cancelled and the load opens again; the bags now belong to TRK-003"),
    ("3", WM, "Issue transport voucher before scanning the new truck", "", "Scan the airport truck's QR code first."),
    ("3", WM, "scan TRK-003, then Issue transport voucher counting every bag again, wrongly", "TRK-003 / 7", "8 bag(s) are on the list but you counted 7. ...; a Medium Count Mismatch"),
    ("3", WM, "count 8, with the old seal", "8 / SEAL-3001", "The doors were opened after seal SEAL-3001. Fit a new seal and type its number."),
    ("3", WM, "count 8, new seal, ID ticked", "8 / SEAL-3002", "voucher TRV-<trip no.>-2 names TRK-003"),
    ("3", TM, "Depart -> Arrived", "", "the truck is at the gate"),
    ("3", APC, "Seal check -> type a seal that is not on the voucher", "SEAL-3009", "Seal problem recorded. Ops has been told; offload the truck and keep the bags together.; a High Seal Broken exception"),
    ("3", APC, "Offload TRK-003 -> count", "TRK-003 / 8", "8 bags Received at Airport: the offload is flagged, not blocked"),
    ("3", OPS, "Closure for GA 981 while the Seal Broken exception is open, then resolve it in Exceptions", "", "the checklist says '1 High/Critical exception(s) are still open.' (and the bags are not on the aircraft yet); Resolve it with a note and that line goes"),
    ("all", WM, "Loading -> All transport vouchers -> search Lina Barakat's bag 2 tag", "", "3 vouchers carried it: run 1's first (Cancelled), run 2's first (Cancelled) and run 2's second (Received 5 of 5). Run 1's second does not: it was taken off"),
    ("all", "Reports (OPS-001)", "Reports -> Transport vouchers -> Download CSV", "", "6 vouchers: 3 Cancelled, 3 Received"),
]


def transport_voucher():
    nusuk, air, mis, cheat, docs = [], [], [], [], []
    for n, (flight, name, building, street, district, flat, run) in enumerate(VOUCH_PEOPLE, start=1):
        f = next(i for i, x in enumerate(VOUCH_FLIGHTS) if x[0] == flight)
        _, _, group, prefix = VOUCH_FLIGHTS[f]
        nid = f"26000000{n:02d}"
        passport = f"{prefix}{f + 1}{n:06d}"
        code, num = flight.split()
        ref = f"{code}8{n:03d}"
        bp = f"BP{num.zfill(4)}8{n:02d}"
        nusuk.append([nid, name, passport, flight, building, flat, street, district, f"+9665006{n:05d}", ""])
        air.append([ref, passport, name, flight, bp])
        mis.append([passport, name, group])
        cheat.append([nid, passport, name, flight, district, building, flat, bp, run])
        docs.append((n, ref, passport, flight, bp))
    schedule(VOUCH, [x[0] for x in VOUCH_FLIGHTS])
    write(os.path.join(VOUCH, "05-airline-documents.csv"), DOCS_COLS, doc_rows(docs, 6))
    write(os.path.join(VOUCH, "01-airline-policy.csv"), POLICY_COLS, [x[1] for x in VOUCH_FLIGHTS])
    write(os.path.join(VOUCH, "02-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    write(os.path.join(VOUCH, "03-airline.csv"), ["booking_ref", "passport", "name", "flight", "boarding_pass_no"], air)
    write(os.path.join(VOUCH, "04-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    write(os.path.join(VOUCH, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "area", "building", "flat_no", "boarding_pass_no", "airport_run"], cheat)
    write(os.path.join(VOUCH, "cases.csv"), ["step", "run", "who", "do", "type", "you_should_see"],
          [[i, *row] for i, row in enumerate(VOUCH_STEPS, start=1)])


# ───────────── the airline's flight schedule, uploaded by Ops (`flight-schedule/`): 5 departures × 11 travelers ─────────────
# Ops takes the schedule from the airline and uploads it; only the schedule makes a flight. The set tests: a schedule
# refused whole for one bad line, pilgrims imported before their flight is scheduled (they wait, then are linked), the
# same flight on two dates, a cut-off the evening before a night departure, and a second upload that moves a cut-off,
# adds a flight and leaves a cancelled one alone. cases.csv is the script.
FSCHED = os.path.join(HERE, "flight-schedule")
FS_FLIGHTS = [("SV 1821", POLICY[0], "G-EG-71", "V"), ("GA 981", POLICY[1], "G-ID-72", "W"),
              ("PK 760", POLICY[2], "G-PK-73", "X"), ("MH 151", POLICY[3], "G-MY-74", "Y")]
A, B = 3, 10          # SV 1821 flies twice: 3 and 10 days from today
# flight, date (days from today), name, building, street, district, flat, what this traveler tests
FS_PEOPLE = [
    ("SV 1821", A, "Khalid Al-Harbi", "Burj Al Noor", "King Fahd Rd", AZ, "701", "SV 1821 first date; imported before the schedule: waits, then is linked"),
    ("SV 1821", A, "Noura Al-Qahtani", "Burj Al Noor", "King Fahd Rd", AZ, "702", "same building as Khalid"),
    ("SV 1821", A, "Faisal Al-Otaibi", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "401", "SV 1821 first date"),
    ("SV 1821", B, "Reem Al-Dosari", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "41", "SV 1821 second date (one week later): its own flight card"),
    ("SV 1821", B, "Majed Al-Shehri", "Awali Pearl Residence", "Al-Awali Main Rd", AW, "42", "second date; Ops cancels it, the second schedule leaves it cancelled"),
    ("GA 981", A, "Wahyu Setiawan", "Dar Al Salam", "Al Hijrah Rd", AZ, "31", "the second schedule moves GA 981's cut-off 2 h earlier"),
    ("GA 981", A, "Indah Permatasari", "Dar Al Salam", "Al Hijrah Rd", AZ, "32", "same building as Wahyu"),
    ("PK 760", A + 1, "Bilal Chaudhry", "Shisha Garden Hotel", "Shisha Rd", SH, "21", "night flight 01:30: the cut-off 20:00 is the evening before"),
    ("PK 760", A + 1, "Ayesha Siddiqa", "Shisha Garden Hotel", "Shisha Rd", SH, "22", "night flight"),
    ("MH 151", A + 2, "Hafizah Rahman", "Al Hidaya Residence", "Al Hidaya St", SH, "11", "MH 151 is not in the first schedule: 'Flight not in the schedule', verify refused"),
    ("MH 151", A + 2, "Amirul Hakim", "Al Hidaya Residence", "Al Hidaya St", SH, "12", "linked to MH 151 by the second schedule"),
]
FS_STEPS = [
    ("Admin (ADM-001)", "Airlines -> Import policy file", "01-airline-policy.csv", "Airline policy: 4 added, 0 updated. (SV, GA, PK, MH)"),
    ("Ops (OPS-001)", "Flights -> Import flight schedule", "07-schedule-refused-unknown-airline.csv", "Flight schedule, line 3: airline EK is not in the airline policy. Ask System Admin to add it first. Nothing is saved: no flight appears (line 2 was good)"),
    ("Ops (OPS-001)", "Import flight schedule", "08-schedule-refused-cutoff-passed.csv", "Flight schedule, line 2: the baggage cut-off of SV 1899 on <today> has already passed."),
    ("Ops (OPS-001)", "Import flight schedule", "09-schedule-refused-bad-date.csv", "Flight schedule, line 2: \"31/12/2027\" is not a flight date. Write it as YYYY-MM-DD."),
    ("Backend (BE-001)", "Data collection -> Import Nusuk file (BEFORE the schedule)", "03-nusuk.csv", "Nusuk: 11 rows (11 new). Not in the flight schedule yet: SV 1821 · <date A>, GA 981 · <date A>, PK 760 · <date A+1>, MH 151 · <date A+2>, SV 1821 · <date B>. Those pilgrims wait until Ops uploads it (Ops has been told). Every row reads Flight not in the schedule"),
    ("Ops (OPS-001)", "the bell", "", "Flight not in the schedule: ... once per departure (5 messages)"),
    ("Ops (OPS-001)", "Flights -> Import flight schedule", "02-flight-schedule.csv", "Flight schedule: 4 new, 0 updated. 9 waiting pilgrim(s) linked to their flight. SV 1821 shows twice (two dates); PK 760's cut-off is 20:00 the evening BEFORE its date"),
    ("Backend (BE-001)", "the bell", "", "Flight schedule uploaded: 4 new flight(s) ..., 0 updated. 9 pilgrim(s) who were waiting for their flight are now on it: verify them."),
    ("Backend (BE-001)", "Import airline file, then Import Hajj Mission file", "04-airline.csv / 05-hajj-mission.csv", "11 rows each. 9 matched; Hafizah Rahman and Amirul Hakim (MH 151) still read Flight not in the schedule"),
    ("Backend (BE-001)", "Hafizah Rahman -> Match & verify", "", "Cannot verify: Hafizah Rahman's flight is not in the flight schedule yet. Ops uploads it (Flights -> Import flight schedule)."),
    ("Backend (BE-001)", "Verify all 9 matched", "", "9 verified; 18 bags at Data Verified (they wait for the airline's documents file)"),
    ("Ops (OPS-001)", "Flights -> SV 1821 on <date B> -> Cancel flight", "reason: Airline cancelled the second rotation", "SV 1821 · <date B> is Cancelled; Reem and Majed's collections are cancelled; SV 1821 on <date A> is untouched"),
    ("Ops (OPS-001)", "Import flight schedule (the airline's revised schedule)", "06-flight-schedule-update.csv", "Flight schedule: 1 new, 1 updated, 2 unchanged, 1 closed or cancelled left alone. 2 waiting pilgrim(s) linked to their flight."),
    ("Ops (OPS-001)", "Flights -> GA 981", "", "the cut-off is now 10:00 (was 12:00); the collection window moved with it"),
    ("Ops (OPS-001)", "Flights -> SV 1821 on <date B>", "", "still Cancelled: the upload did not bring it back (its new 19:00 / 13:00 times are ignored)"),
    ("Backend (BE-001)", "Data collection", "", "Hafizah and Amirul read To verify on MH 151 -> Verify all 2 matched -> 4 more bags at Data Verified"),
    ("Backend (BE-001)", "From the airline -> Import airline documents file", "10-airline-documents.csv", "Airline documents: 18 tag(s) accepted, 4 line(s) refused. 18 bag(s) tagged. The box lists lines 8-11 (Reem's and Majed's): SV 1821 · <date B> is cancelled."),
    ("Check-in (CHK-001)", "Assignments", "", "flight cards SV 1821 · <date A>, GA 981, PK 760, MH 151 - never the cancelled SV 1821 · <date B>"),
    ("Ops (OPS-001)", "Import flight schedule", "02-flight-schedule.csv (the first file again)", "Flight schedule: 0 new, 1 updated, 2 unchanged, 1 closed or cancelled left alone. GA 981's cut-off goes back to 12:00: the latest file wins"),
]


def flight_schedule():
    day = flight_day
    nusuk, air, mis, cheat, docs = [], [], [], [], []
    for n, (flight, d, name, building, street, district, flat, tests) in enumerate(FS_PEOPLE, start=1):
        f = next(i for i, x in enumerate(FS_FLIGHTS) if x[0] == flight)
        _, _, group, prefix = FS_FLIGHTS[f]
        nid = f"27000000{n:02d}"
        passport = f"{prefix}{f + 1}{n:06d}"
        code, num = flight.split()
        ref = f"{code}9{n:03d}"
        bp = f"BP{num.zfill(4)}9{n:02d}"
        nusuk.append([nid, name, passport, flight, day(d), building, flat, street, district, f"+9665007{n:05d}", ""])
        air.append([ref, passport, name, flight, day(d), bp])
        mis.append([passport, name, group])
        cheat.append([nid, passport, name, flight, day(d), district, building, flat, ref, bp, tests])
        docs.append((n, ref, passport, flight, bp, day(d)))
    write(os.path.join(FSCHED, "01-airline-policy.csv"), POLICY_COLS, [x[1] for x in FS_FLIGHTS])
    first = [["SV 1821", day(A), "18:00", "12:00", "JED"], ["SV 1821", day(B), "18:00", "12:00", "JED"],
             ["GA 981", day(A), "16:00", "12:00", "JED"], ["PK 760", day(A + 1), "01:30", "20:00", "JED"]]
    write(os.path.join(FSCHED, "02-flight-schedule.csv"), SCHEDULE_COLS, first)
    write(os.path.join(FSCHED, "03-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "flight_date", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    write(os.path.join(FSCHED, "04-airline.csv"), ["booking_ref", "passport", "name", "flight", "flight_date", "boarding_pass_no"], air)
    write(os.path.join(FSCHED, "05-hajj-mission.csv"), ["passport", "name", "group_no"], mis)
    # the airline's revised schedule: GA 981 cut off 2 h earlier, MH 151 added, the cancelled SV 1821 date still listed
    write(os.path.join(FSCHED, "06-flight-schedule-update.csv"), SCHEDULE_COLS,
          [first[0], ["SV 1821", day(B), "19:00", "13:00", "JED"], ["GA 981", day(A), "16:00", "10:00", "JED"], first[3],
           ["MH 151", day(A + 2), "09:00", "03:00", "JED"]])
    write(os.path.join(FSCHED, "07-schedule-refused-unknown-airline.csv"), SCHEDULE_COLS,
          [first[0], ["EK 2", day(A), "18:00", "12:00", "JED"]])
    write(os.path.join(FSCHED, "08-schedule-refused-cutoff-passed.csv"), SCHEDULE_COLS, [["SV 1899", day(0), "23:59", "00:01", "JED"]])
    write(os.path.join(FSCHED, "09-schedule-refused-bad-date.csv"), SCHEDULE_COLS, [["SV 1821", "31/12/2027", "18:00", "12:00", "JED"]])
    rows = []
    for n, ref, passport, flight, bp, fdate in docs:
        for bag in range(1, bags_allowed(flight[:2]) + 1):
            rows.append([ref, passport, flight, fdate, bp, tag_no(flight, 7, n, bag)])
    write(os.path.join(FSCHED, "10-airline-documents.csv"), DOCS_COLS, rows)
    write(os.path.join(FSCHED, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "flight_date", "area", "building", "flat_no", "booking_ref", "boarding_pass_no", "tests"], cheat)
    write(os.path.join(FSCHED, "cases.csv"), ["step", "who", "do", "file_or_type", "you_should_see"],
          [[i, *row] for i, row in enumerate(FS_STEPS, start=1)])


# ───────────── the airline portal (`airline-portal/`): two airlines send their own files ─────────────
# Admin makes one portal login per airline (AIR-SV Saudia, AIR-GA Garuda) on its Airlines page. Each airline sends its flight schedule
# (it waits for Ops: accept or refuse), its passenger list and its documents file (both checked and imported at once).
# A line for another airline's flight is refused. Backend still imports Nusuk and the Hajj Mission and verifies.
PORTAL = os.path.join(HERE, "airline-portal")
AP_FLIGHTS = [("SV 1821", POLICY[0], "G-EG-81", "S"), ("GA 981", POLICY[1], "G-ID-82", "G")]
AP_PEOPLE = [
    ("SV 1821", "Omar Al-Zahrani", "Burj Al Noor", "King Fahd Rd", AZ, "801", "SV: documents come in two parts"),
    ("SV 1821", "Huda Mansour", "Burj Al Noor", "King Fahd Rd", AZ, "802", "SV: missing from the first documents file -> 'Some still missing'"),
    ("SV 1821", "Saad Al-Ghamdi", "Al Rawda Tower", "Ibrahim Al-Khalil St", AZ, "501", "SV"),
    ("GA 981", "Dewi Lestari", "Dar Al Salam", "Al Hijrah Rd", AZ, "41", "GA"),
    ("GA 981", "Rizky Pratama", "Dar Al Salam", "Al Hijrah Rd", AZ, "42", "GA; his line in SV's passenger list is refused (another airline)"),
    ("GA 981", "Putri Ayu", "Shisha Garden Hotel", "Shisha Rd", SH, "23", "GA"),
]
AP_STEPS = [
    ("Admin (ADM-001)", "Airlines -> Import policy file", "01-airline-policy.csv", "Airline policy: 2 added, 0 updated. SV and GA are listed, each with a Create login button"),
    ("Admin (ADM-001)", "Airlines -> Saudia -> Create login -> Create login", "", "Username AIR-SV and a made-up first password, on a card with Copy. It is shown only now: copy it, then Done. The row: Password not changed, Never signed in"),
    ("Admin (ADM-001)", "Airlines -> Garuda Indonesia -> Create login -> Create login", "", "Username AIR-GA with its own password: copy it too. Neither row has a Create login button any more (one login per airline)"),
    ("Airline SV (AIR-SV)", "airline-portal -> sign in with the first password", "", "Choose your own password. Nothing else opens, also not by typing another address"),
    ("Airline SV (AIR-SV)", "Type the first password, then a new one twice -> Save password", "new password, for example: saudia-desk-1", "My flights opens. Fewer than 8 characters, a space, two different passwords or the first password again: refused with why"),
    ("Airline GA (AIR-GA)", "The same first sign-in, in another browser or a private window", "new password, for example: garuda-desk-1", "My flights opens"),
    ("Admin (ADM-001)", "Airlines (reload)", "", "Both logins: Active, Last sign-in <time>. The password is shown nowhere"),
    ("Airline SV (AIR-SV)", "airline-portal -> Uploads -> Upload flight schedule", "03-sv-schedule-refused-other-airline.csv", "Refused: Flight schedule, line 3: GA 981 is not a SV flight: send only your own flights. History: Not accepted"),
    ("Airline SV (AIR-SV)", "Upload flight schedule", "02-sv-schedule.csv", "Flight schedule sent (1 line(s)). History: Waiting for Check In. No flight exists yet"),
    ("Ops (OPS-001)", "Flights", "", "Do this next: SV sent a flight schedule: accept or refuse it. Card Schedules from airlines: SV, 1 line, 1 new"),
    ("Ops (OPS-001)", "Review -> Accept and import", "", "Schedule from SV accepted: 1 new, 0 updated. SV 1821 appears; the SV portal's bell: Flight schedule accepted"),
    ("Airline SV (AIR-SV)", "the bell", "", "SV 1821 · <date>: documents due <date - 2 days> 12:00 (the schedule notice, sent once)"),
    ("Airline GA (AIR-GA)", "Upload flight schedule", "04-ga-schedule.csv", "Waiting for Check In"),
    ("Ops (OPS-001)", "Review -> type a reason -> Refuse", "reason: The cut-off must be 6 h before departure: send 10:00", "Refused. GA's history shows Refused with that reason; GA's bell tells them. No GA flight"),
    ("Airline GA (AIR-GA)", "Upload flight schedule", "05-ga-schedule-fixed.csv", "Waiting for Check In"),
    ("Ops (OPS-001)", "Review -> Accept and import", "", "GA 981 appears, cut-off 10:00"),
    ("Backend (BE-001)", "Data collection -> Import Nusuk file", "06-nusuk.csv", "Nusuk: 6 rows (6 new)"),
    ("Airline SV (AIR-SV)", "Upload passenger list", "07-sv-passengers.csv", "Passenger list imported: 0 new, 3 updated, 1 line(s) refused (line 5: GA 981 is not a SV flight). Backend's bell: SV sent a passenger list (3 passengers)"),
    ("Airline GA (AIR-GA)", "Upload passenger list", "08-ga-passengers.csv", "Passenger list imported: 0 new, 3 updated"),
    ("Backend (BE-001)", "Import Hajj Mission file, then Verify all 6 matched", "09-hajj-mission.csv", "6 verified; 12 bags wait at Data Verified for the airline's tags"),
    ("Airline SV (AIR-SV)", "the bell, within a minute", "", "Documents due in N h: SV 1821 · <date>. Still missing: 3 boarding pass(es), 6 tag(s), the printed pack. Sent once the cut-off is less than 72 h away (3 days out at 12:00 is 60-84 h from now: re-run generate.py on the day)"),
    ("Airline SV (AIR-SV)", "My flights", "", "only SV 1821 (never GA 981): 3 passengers, boarding passes 0 of 3, bag tags 0 of 6, Printed pack: Not sent, Due in ..."),
    ("Airline SV (AIR-SV)", "Upload boarding passes + tags", "10-sv-documents-part1.csv", "Documents: 4 tag(s) accepted, 2 line(s) refused: line 6 (GA 981 is not a SV flight), line 7 (not a 10-digit tag number)"),
    ("Airline SV (AIR-SV)", "My flights -> SV 1821", "", "Some still missing. Huda Mansour (SV8002): 0 of 2 tag(s); no boarding pass. Names and booking refs only: no Nusuk ID, address or phone"),
    ("Backend (BE-001)", "Tags & boarding pass -> From the airline", "", "SV 1821: 2 of 3 boarding passes, 4 of 6 tags, Some still missing"),
    ("Ops (OPS-001)", "Flights -> SV 1821 -> Edit -> cut-off 20 h from now", "", "within a minute, Ops's bell: Call the airline: SV 1821 · <date> documents 28 h overdue; SV's bell: Urgent: your documents are 28 h overdue: SV 1821 · <date>. Forecast: SV 1821 At risk - airline documents missing: 1 boarding pass(es), 2 tag(s), the printed pack"),
    ("Airline SV (AIR-SV)", "Upload boarding passes + tags", "11-sv-documents-part2.csv", "Documents: 2 tag(s) accepted. My flights: Printed pack overdue; the bell: All numbers received, now the printed pack"),
    ("Airline SV (AIR-SV)", "My flights -> SV 1821 -> Mark pack sent", "", "Printed pack: Sent <time>. Backend's bell: SV sent the printed pack: SV 1821 · <date>"),
    ("Backend (BE-001)", "Tags & boarding pass -> From the airline -> SV 1821 -> Mark received -> Pack received", "", "SV 1821: Received late (completed after the deadline). SV's bell: Printed pack received; its flight says Check In has it"),
    ("Ops (OPS-001)", "Forecast", "", "SV 1821 is no longer At risk for the documents"),
    ("Airline SV (AIR-SV)", "Upload boarding passes + tags (the first file again)", "10-sv-documents-part1.csv", "0 tag(s) accepted, 4 already on file, 2 line(s) refused: nothing is counted twice"),
    ("Airline GA (AIR-GA)", "Upload boarding passes + tags", "12-ga-documents.csv", "Documents: 6 tag(s) accepted. My flights: Printed pack to come"),
    ("Backend (BE-001)", "From the airline -> GA 981 -> Mark received -> Pack received (GA never marked it sent)", "", "GA 981: Received on time. GA's bell: Printed pack received"),
    ("Backend (BE-001)", "Tags & boarding pass -> Tags", "", "12 bags at Tag Assigned, each with its airline's tag (065... for SV, 126... for GA)"),
    ("Airline SV (AIR-SV)", "My flights -> SV 1821 -> Messages -> Send", "When is the last moment for Huda's tags?", "Your message, under the reminders Check In sent. Backend's and Ops's bells: SV wrote about SV 1821 · <date>. GA's portal shows nothing"),
    ("Backend (BE-001)", "the bell -> SV wrote about SV 1821 -> answer -> Send", "By 18:00 today, please.", "The conversation opens and the bell message is read. SV's bell: Check In wrote about SV 1821 · <date>; Messages in SV's menu shows 1"),
    ("Ops (OPS-001)", "Flights -> Airline messages -> SV 1821", "", "Both messages and the reminders; nothing new, because Backend answered"),
    ("Airline SV (AIR-SV)", "account menu (your name) -> Change password", "a new password, twice", "Password changed. The old one no longer signs in: Wrong username or password."),
    ("Admin (ADM-001)", "Airlines -> Saudia -> ... -> Reset password -> Reset password", "", "A new first password, shown once. The row: Password not changed. SV's own password no longer signs in; the new one opens Choose your own password"),
    ("Admin (ADM-001)", "Airlines -> Garuda Indonesia -> ... -> Disable login, with a reason", "reason: Contact person left", "Disabled. GA cannot sign in: Account disabled: Contact person left. Its flight, uploads and messages stay. ... -> Enable login brings it back with the same password"),
]


def airline_portal():
    day = flight_day
    nusuk, air, mis, cheat, docs = [], [], [], [], []
    for n, (flight, name, building, street, district, flat, tests) in enumerate(AP_PEOPLE, start=1):
        f = next(i for i, x in enumerate(AP_FLIGHTS) if x[0] == flight)
        _, _, group, prefix = AP_FLIGHTS[f]
        nid = f"28000000{n:02d}"
        passport = f"{prefix}{f + 1}{n:06d}"
        code, num = flight.split()
        ref = f"{code}8{n:03d}"
        bp = f"BP{num.zfill(4)}8{n:02d}"
        nusuk.append([nid, name, passport, flight, day(), building, flat, street, district, f"+9665008{n:05d}", ""])
        air.append([ref, passport, name, flight, day(), bp])
        mis.append([passport, name, group])
        cheat.append([nid, passport, name, flight, day(), district, building, flat, ref, bp, tests])
        docs.append((n, ref, passport, flight, bp))
    write(os.path.join(PORTAL, "01-airline-policy.csv"), POLICY_COLS, [x[1] for x in AP_FLIGHTS])
    sv_line = ["SV 1821", day(), "18:00", "12:00", "JED"]
    write(os.path.join(PORTAL, "02-sv-schedule.csv"), SCHEDULE_COLS, [sv_line])
    write(os.path.join(PORTAL, "03-sv-schedule-refused-other-airline.csv"), SCHEDULE_COLS, [sv_line, ["GA 981", day(), "16:00", "10:00", "JED"]])
    write(os.path.join(PORTAL, "04-ga-schedule.csv"), SCHEDULE_COLS, [["GA 981", day(), "16:00", "15:00", "JED"]])
    write(os.path.join(PORTAL, "05-ga-schedule-fixed.csv"), SCHEDULE_COLS, [["GA 981", day(), "16:00", "10:00", "JED"]])
    write(os.path.join(PORTAL, "06-nusuk.csv"), ["nusuk_id", "name", "passport", "flight", "flight_date", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
    pax_cols = ["booking_ref", "passport", "name", "flight", "flight_date", "boarding_pass_no"]
    write(os.path.join(PORTAL, "07-sv-passengers.csv"), pax_cols, [a for a in air if a[3].startswith("SV")] + [air[4]])
    write(os.path.join(PORTAL, "08-ga-passengers.csv"), pax_cols, [a for a in air if a[3].startswith("GA")])
    write(os.path.join(PORTAL, "09-hajj-mission.csv"), ["passport", "name", "group_no"], mis)

    def rows_for(people):
        out = []
        for n, ref, passport, flight, bp in people:
            for bag in range(1, bags_allowed(flight[:2]) + 1):
                out.append([ref, passport, flight, day(), bp, tag_no(flight, 8, n, bag)])
        return out
    sv = [d for d in docs if d[3].startswith("SV")]
    ga = [d for d in docs if d[3].startswith("GA")]
    part1 = rows_for([d for d in sv if d[0] != 2])
    rizky = docs[4]
    part1.append([rizky[1], rizky[2], rizky[3], day(), rizky[4], tag_no(rizky[3], 8, rizky[0], 9)])  # another airline's line
    part1.append([sv[0][1], sv[0][2], sv[0][3], day(), sv[0][4], "06581234"])                         # 8 digits
    write(os.path.join(PORTAL, "10-sv-documents-part1.csv"), DOCS_COLS, part1)
    write(os.path.join(PORTAL, "11-sv-documents-part2.csv"), DOCS_COLS, rows_for([d for d in sv if d[0] == 2]))
    write(os.path.join(PORTAL, "12-ga-documents.csv"), DOCS_COLS, rows_for(ga))
    # the three uploads of the portal, one per card, with no wrong line in them: the quickest try of the dashboard
    three = lambda name, cols, rows: write(os.path.join(PORTAL, "three-files", name), cols, rows)
    three("1-flight-schedule.csv", SCHEDULE_COLS, [sv_line])
    three("2-passenger-list.csv", pax_cols, [a for a in air if a[3].startswith("SV")])
    three("3-boarding-passes-and-tags.csv", DOCS_COLS, rows_for(sv))
    write(os.path.join(PORTAL, "travelers.csv"), ["nusuk_id", "passport", "name", "flight", "flight_date", "area", "building", "flat_no", "booking_ref", "boarding_pass_no", "tests"], cheat)
    write(os.path.join(PORTAL, "cases.csv"), ["step", "who", "do", "file_or_type", "you_should_see"],
          [[i, *row] for i, row in enumerate(AP_STEPS, start=1)])


# ───────────── the basic set (`basic/`): the two travelers of testing-guide.md Part B, and the cases around them ─────────────
# 01-06 are the six files of one full run. extra/ holds the files of the cases that need a file of their own.
BASIC = os.path.join(HERE, "basic")
NUSUK_COLS = ["nusuk_id", "name", "passport", "flight", "building", "flat_no", "street", "district", "phone", "landmark"]
AIRLINE_COLS = ["booking_ref", "passport", "name", "flight", "boarding_pass_no"]
MISSION_COLS = ["passport", "name", "group_no"]
BASIC_NUSUK = [
    ["2000000001", "Siti Rahayu", "A1234567", "SV 1821", "Burj Al Noor", "402", "King Fahd Rd", "Aziziyah", "+966500000001", "next to the pharmacy"],
    ["2000000002", "Dewi Lestari", "B2345678", "GA 981", "Dar Al Salam", "11", "Al Hijrah Rd", "Aziziyah", "+966500000002", "opposite the clinic"],
]
BASIC_AIR = [["SV7K2M", "A1234567", "Siti Rahayu", "SV 1821", "BP1821001"], ["GA9P4R", "B2345678", "Dewi Lestari", "GA 981", "BP0981001"]]
BASIC_MISSION = [["A1234567", "Siti Rahayu", "G-12"], ["B2345678", "Dewi Lestari", "G-12"]]


def basic():
    w = lambda name, cols, rows: write(os.path.join(BASIC, name), cols, rows)
    docs = [[ref, passport, flight, "", bp, f"{btic(flight[:2])}100000{bag}"] for ref, passport, _, flight, bp in BASIC_AIR for bag in (1, 2)]
    w("01-airline-policy.csv", POLICY_COLS, [["SV", "Saudia", "065", 2, 2, 23, "Connected"], ["GA", "Garuda Indonesia", "126", 2, 1, 20, "Connected"]])
    w("02-flight-schedule.csv", SCHEDULE_COLS, [[f, flight_day(), "18:00", "12:00", "JED"] for f in ("SV 1821", "GA 981")])
    w("03-nusuk.csv", NUSUK_COLS, BASIC_NUSUK)
    w("04-airline.csv", AIRLINE_COLS, BASIC_AIR)
    w("05-hajj-mission.csv", MISSION_COLS, BASIC_MISSION)
    w("06-airline-documents.csv", DOCS_COLS, docs)

    # C2c: Dewi's boarding pass on Siti's line. Instead of 06
    w("extra/documents-wrong-boarding-pass.csv", DOCS_COLS, [["SV7K2M", "A1234567", "SV 1821", "", "BP0981001", "0651000003"], *docs[1:]])
    # a spare tag for Siti, after 06: Backend replaces a damaged tag with it
    w("extra/damaged-tag-spare.csv", DOCS_COLS, [["SV7K2M", "A1234567", "SV 1821", "", "BP1821001", "0651000009"]])
    # C3: instead of 03, 04 and 05
    ahmad = ["2000000003", "Ahmad Yusuf", "C3456789", "SV 1821", "Al Safwa", "7", "Olaya St", "Aziziyah", "+966500000003", "near the mosque"]
    khalid = ["2000000004", "Khalid Rahman", "D4567890", "SV 1821", "Al Safwa", "9", "Olaya St", "Aziziyah", "+966500000004", "near the school"]
    w("extra/mismatch-1-nusuk.csv", NUSUK_COLS, [*BASIC_NUSUK, ahmad, khalid])
    w("extra/mismatch-2-airline.csv", AIRLINE_COLS, [*BASIC_AIR, ["SVAH01", "C3456789", "Ahmed Yusof", "SV 1821", "BP1821003"], ["SVKH01", "D4567890", "Khalid Rahman", "SV 1821", "BP1821004"]])
    w("extra/mismatch-3-hajj-mission.csv", MISSION_COLS, [*BASIC_MISSION, ["C3456789", "Ahmad Yusuf", "G-12"]])
    # Part D: an address in no collection area
    w("extra/no-area-1-nusuk.csv", NUSUK_COLS, [["2000000005", "Omar Farooq", "D5678901", "SV 1821", "Mina Rest House", "3", "Mina Rd", "Mina", "+966500000005", ""]])
    w("extra/no-area-2-airline.csv", AIRLINE_COLS, [["SVOF05", "D5678901", "Omar Farooq", "SV 1821", "BP1821005"]])
    w("extra/no-area-3-hajj-mission.csv", MISSION_COLS, [["D5678901", "Omar Farooq", "G-12"]])
    w("extra/no-area-4-airline-documents.csv", DOCS_COLS, [["SVOF05", "D5678901", "SV 1821", "", "BP1821005", f"065100000{n}"] for n in (5, 6)])
    # B13: Nusuk is down, the airline's list is all there is; later Nusuk returns the same passport, spelt differently
    w("extra/nusuk-down-1-airline.csv", AIRLINE_COLS, [["SVZM06", "E6789012", "Zara Malik", "SV 1821", "BP1821006"]])
    w("extra/nusuk-down-2-nusuk-is-back.csv", NUSUK_COLS, [["2000000006", "Zahra Malik", "E6789012", "SV 1821", "Al Safwa", "12", "Olaya St", "Aziziyah", "+966500000006", ""]])
    # O16: SV 1821 is cancelled, Siti's bags are rebooked to SV 1823 the day after. No boarding pass: the airline's list still has the old one
    w("extra/rebook-1-flight-schedule.csv", SCHEDULE_COLS, [["SV 1823", flight_day(4), "18:00", "12:00", "JED"]])
    w("extra/rebook-2-airline-documents.csv", DOCS_COLS, [["SV7K2M", "A1234567", "SV 1823", "", "", f"065100001{n}"] for n in (1, 2)])
    w("travelers.csv", ["nusuk_id", "passport", "name", "flight", "building", "flat_no", "booking_ref", "boarding_pass_no", "tests"], [
        ["2000000001", "A1234567", "Siti Rahayu", "SV 1821", "Burj Al Noor", "402", "SV7K2M", "BP1821001", "the main run; damaged tag; rebooked to SV 1823"],
        ["2000000002", "B2345678", "Dewi Lestari", "GA 981", "Dar Al Salam", "11", "GA9P4R", "BP0981001", "the main run"],
        ["2000000003", "C3456789", "Ahmad Yusuf", "SV 1821", "Al Safwa", "7", "SVAH01", "BP1821003", "extra/mismatch: the airline spells the name differently"],
        ["2000000004", "D4567890", "Khalid Rahman", "SV 1821", "Al Safwa", "9", "SVKH01", "BP1821004", "extra/mismatch: not in the Hajj Mission file"],
        ["2000000005", "D5678901", "Omar Farooq", "SV 1821", "Mina Rest House", "3", "SVOF05", "BP1821005", "extra/no-area: the address is in no collection area"],
        ["2000000006", "E6789012", "Zara Malik", "SV 1821", "Al Safwa", "12", "SVZM06", "BP1821006", "extra/nusuk-down: only the airline knows this traveler"],
    ])

    # the same flight on two dates: its tags (dated May 2027, like that set's other files)
    repeat = [("SV7001", "F1000001", "2027-05-20", "BP1821701"), ("SV7002", "F1000002", "2027-05-20", "BP1821702"),
              ("SV7003", "F1000003", "2027-05-27", "BP1821703"), ("SV7004", "F1000004", "2027-05-27", "BP1821704")]
    write(os.path.join(HERE, "repeat-flight", "06-airline-documents.csv"), DOCS_COLS,
          [[ref, pp, "SV 1821", date, bp, tag_no("SV 1821", 9, n, bag)] for n, (ref, pp, date, bp) in enumerate(repeat, 1) for bag in (1, 2)])
    # bad documents files, and a good file that Excel saved with semicolons
    write(os.path.join(EDGE, "documents-missing-column.csv"), [c for c in DOCS_COLS if c != "tag_no"], [d[:5] for d in docs[:1]])
    write(os.path.join(EDGE, "documents-header-only.csv"), DOCS_COLS, [])
    with open(os.path.join(EDGE, "policy-semicolons.csv"), "w", encoding="utf-8") as f:
        f.write(";".join(POLICY_COLS) + "\nSV;Saudia;065;2;2;23;Connected\nGA;Garuda Indonesia;126;2;1;20;Connected\n")


if __name__ == "__main__":
    main()
    basic()
    three_flights()
    five_flights()
    airline_docs()
    prohibited_items()
    transport_voucher()
    flight_schedule()
    airline_portal()
