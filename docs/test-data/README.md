# Test files for the manual test

**Follow [TEST-PLAN.md](TEST-PLAN.md).** It says who uploads which file, when, and what you should see.

One test: 5 airlines, 10 travelers each, 2 bags each. All the data matches: it is the normal route, with no error cases.
Everything in the files is made up.

| What | Where |
| --- | --- |
| The steps | `TEST-PLAN.md` |
| Every traveler's numbers | `traveler-list.md` |
| Files for System Admin and Backend | `five-airlines/` |
| Files for each airline | `five-airlines/1-saudia/`, `2-garuda/`, `3-pia/`, `4-turkish/`, `5-egyptair/` |
| Paper to scan | `printouts/`: one PDF per airline, and `trucks.pdf` |

**On the day you start**, run `python3 docs/test-data/generate.py`. It sets the flights to five days from today; a schedule
with a past date is refused. The paper carries no dates, so print it once (`node docs/test-data/print-documents.mjs` makes
it again after a change to the travelers).

Older test sets are in git: `git checkout 4c09abe -- docs/test-data/airline-portal` (one airline) or
`git checkout 04fe078 -- docs/test-data` (everything before that, which also overwrites the scripts and this file).
