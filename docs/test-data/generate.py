#!/usr/bin/env python3
"""
Writes the manual test files: 5 airlines, 10 travelers each, 2 bags each. Everything in them is made up and correct:
every traveler matches in every file.

    python3 docs/test-data/generate.py

Run it on the day you start a test. The flights leave five days from today (Riyadh), so the airlines' documents are on
time. Only the dates change: names, numbers and the printed paper stay the same.
"""
import csv
import datetime
import pathlib
import shutil

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "five-airlines"
riyadh = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=3)
DAY = (riyadh + datetime.timedelta(days=5)).date().isoformat()

# code, airline, first 3 digits of its tags, max kg, folder, flight, departure, baggage cut-off, group, district, street, two buildings, names
AIRLINES = [
    ("SV", "Saudia", "065", 23, "1-saudia", "SV 1821", "16:00", "10:00", "G-SA-81", "Aziziyah", "King Fahd Rd", ("Burj Al Noor", "Al Rawda Tower"),
     ["Omar Al-Zahrani", "Huda Mansour", "Saad Al-Ghamdi", "Noura Al-Qahtani", "Faisal Al-Harbi",
      "Reem Al-Otaibi", "Khalid Al-Shehri", "Maha Al-Dosari", "Turki Al-Mutairi", "Amal Al-Juhani"]),
    ("GA", "Garuda Indonesia", "126", 20, "2-garuda", "GA 981", "18:00", "12:00", "G-ID-82", "Al-Awali", "Al Hijrah Rd", ("Dar Al Salam", "Awali Garden Hotel"),
     ["Dewi Lestari", "Rizky Pratama", "Putri Ayu", "Budi Santoso", "Siti Nurhaliza",
      "Agus Wijaya", "Rina Marlina", "Hendra Gunawan", "Fitri Handayani", "Joko Susilo"]),
    ("PK", "Pakistan International Airlines", "214", 23, "3-pia", "PK 760", "20:00", "14:00", "G-PK-83", "Shisha", "Shisha Rd", ("Shisha Garden Hotel", "Al Madinah Residence"),
     ["Bilal Ahmed", "Ayesha Siddiqui", "Imran Sheikh", "Fatima Noor", "Hassan Raza",
      "Sana Malik", "Kamran Akhtar", "Zara Iqbal", "Naveed Anwar", "Rabia Aslam"]),
    ("TK", "Turkish Airlines", "235", 23, "4-turkish", "TK 93", "22:00", "16:00", "G-TR-84", "Aziziyah", "Ibrahim Al-Khalil St", ("Safa Palace", "Marwa Towers"),
     ["Mehmet Yilmaz", "Elif Demir", "Mustafa Kaya", "Zeynep Celik", "Ahmet Sahin",
      "Emine Aydin", "Huseyin Arslan", "Hatice Dogan", "Ibrahim Kilic", "Merve Ozturk"]),
    ("MS", "EgyptAir", "077", 23, "5-egyptair", "MS 662", "23:00", "17:00", "G-EG-85", "Al-Awali", "Al Haram Rd", ("Nile Residence", "Al Fajr Hotel"),
     ["Mahmoud Hassan", "Mona Ibrahim", "Tarek Abdelrahman", "Heba Mostafa", "Sherif Gamal",
      "Dina Farouk", "Ashraf Salem", "Nadia Helmy", "Walid Shawky", "Yasmin Adel"]),
]

# Garuda's list starts with a woman, the others with a man; they alternate.
FIRST = {"GA": "F"}
DESTINATIONS = {"SV 1821": "CGK", "GA 981": "CGK", "PK 760": "LHE", "TK 93": "IST", "MS 662": "CAI"}


def write(path, header, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        csv.writer(f, lineterminator="\n").writerows([header, *rows])
    print(f"{path.relative_to(HERE)}: {len(rows)} line(s)")


if OUT.exists():
    shutil.rmtree(OUT)
policy, nusuk, mission = [], [], []
listing = ["# The 50 travelers and their numbers", "",
           "Made by `generate.py`. Use it to copy a number into **Manual entry** when you do not scan the paper.", ""]
for a, (code, airline, issuer, kg, folder, flight, departs, cutoff, group, district, street, buildings, names) in enumerate(AIRLINES, 1):
    policy.append([code, airline, issuer, 2, 1, kg, "Connected"])
    passengers, documents = [], []
    listing += [f"## {a} · {airline} · {flight}", "", f"{district}.", "",
                "| # | Traveler | Building, flat | Nusuk ID | Passport | Boarding pass | Bag tag 1 | Bag tag 2 |", "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for n, name in enumerate(names, 1):
        nusuk_id, passport, ref = f"28{a}{n:07d}", f"{code}{a}{n:06d}", f"{code}8{n:03d}"
        boarding = f"BP{int(flight[3:]):04d}{n:03d}"
        gender = "MF"[(n + (FIRST.get(code) != "F")) % 2]
        seat = f"{20 + n}{'AC'[n % 2]}"
        tags = [f"{issuer}80{n:03d}{bag:02d}" for bag in (1, 2)]
        building, flat = buildings[(n - 1) // 5], f"{(n - 1) % 5 + 1}01"
        nusuk.append([nusuk_id, name, passport, flight, DAY, building, flat, street, district, f"+9665008{a}{n:04d}", ""])
        mission.append([passport, name, group])
        passengers.append([ref, passport, name, flight, DAY, boarding, gender])
        documents += [[ref, passport, flight, DAY, boarding, tag, seat] for tag in tags]
        listing.append(f"| {n} | {name} | {building}, {flat} | {nusuk_id} | {passport} | {boarding} | {tags[0]} | {tags[1]} |")
    listing.append("")
    write(OUT / folder / "1-flight-schedule.csv", ["flight", "flight_date", "departure_time", "baggage_cutoff_time", "airport", "destination"], [[flight, DAY, departs, cutoff, "JED", DESTINATIONS[flight]]])
    write(OUT / folder / "2-passenger-list.csv", ["booking_ref", "passport", "name", "flight", "flight_date", "boarding_pass_no", "gender"], passengers)
    write(OUT / folder / "3-boarding-passes-and-tags.csv", ["booking_ref", "passport", "flight", "flight_date", "boarding_pass_no", "tag_no", "seat"], documents)
write(OUT / "admin-airline-policy.csv", ["code", "name", "btic_codes", "bags_allowed", "extra_bags_max", "max_bag_weight_kg", "data_feed_status"], policy)
write(OUT / "backend-1-nusuk.csv", ["nusuk_id", "name", "passport", "flight", "flight_date", "building", "flat_no", "street", "district", "phone", "landmark"], nusuk)
write(OUT / "backend-2-hajj-mission.csv", ["passport", "name", "group_no"], mission)
(HERE / "traveler-list.md").write_text("\n".join(listing), encoding="utf-8")
print(f"Flights on {DAY}")
