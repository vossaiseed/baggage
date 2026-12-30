# Test files for the manual test

One test: Saudia's flight SV 1821, 3 passengers, 6 bags. Start from empty data. Everything in the files is made up.

**On the day you test**, run `python3 docs/test-data/generate.py`. It sets the flight date to three days from today; a
schedule with a past date is refused.

## Files to upload, in this order (`airline-portal/`)

| # | File | Who | Where | You should see |
| --- | --- | --- | --- | --- |
| 1 | `01-airline-policy.csv` | Admin | Airlines → **Import policy file** | 2 added |
| | *no file* | Admin | Saudia → **Create login** | Username `AIR-SV` and a first password |
| 2 | `three-files/1-flight-schedule.csv` | Saudia | Uploads → **Upload flight schedule** | Waiting for Check In |
| | *no file* | Ops | Flights → **Review** → **Accept and import** | SV 1821 appears |
| 3 | `three-files/2-passenger-list.csv` | Saudia | Uploads → **Upload passenger list** | 3 new |
| 4 | `three-files/3-boarding-passes-and-tags.csv` | Saudia | Uploads → **Upload boarding passes + tags** | 6 tags accepted |
| 5 | `06-nusuk.csv` | Backend | Data collection → **Import Nusuk file** | 6 rows (3 new) |
| 6 | `09-hajj-mission.csv` | Backend | Data collection → **Import Hajj Mission file** | 6 rows |
| | *no file* | Backend | **Verify all 3 matched** | 3 verified, 6 bags tagged |

Files 5 and 6 also name 3 Garuda passengers. They stay under "No flight (GA 981)", because that flight is not in the schedule.

## Paper to scan (`printouts/`)

`airline-portal.pdf` has the ID cards, boarding passes and bag tags; `trucks.pdf` has the truck codes. Print at 100 %, scan
from a second screen, or type the numbers with **Manual entry**. The paper carries no dates, so print it once.

| Passenger | Nusuk ID | Boarding pass | Bag tags |
| --- | --- | --- | --- |
| Omar Al-Zahrani | 2800000001 | BP1821801 | 0658000101, 0658000102 |
| Huda Mansour | 2800000002 | BP1821802 | 0658000201, 0658000202 |
| Saad Al-Ghamdi | 2800000003 | BP1821803 | 0658000301, 0658000302 |

## The older test sets

They were removed to keep this folder simple. To bring them all back: `git checkout 04fe078 -- docs/test-data`
