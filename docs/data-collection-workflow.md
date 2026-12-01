# Data collection — flight-wise, Nusuk-wise, area-wise

How traveler data is collected before a bag can move, and what happens when the Nusuk
integration is not available.

Everything below is one shared read model, `shared/services/collectionDataService.js`, so the
Backend desk (**Backend Team → Data collection**) and Operations (**Ops → Areas & slots**) can
never disagree about a traveler.

## The workflow

```
                    ┌─ Nusuk answers ──────────────────────────────────────────────┐
                    │                                                              │
  Sync Nusuk ───────┤   identity + residence          Import airline file ──────── │ ─ booking,
  (nusuk:sync)      │                                 (airline_file:import)        │   flight, BP
                    │                      │                       │               │
                    │                      └──────── match ────────┘               │
                    │                                   │                          │
                    │                 matched ──────────┼────────── mismatch       │
                    │                    │              │              │           │
                    │            Match & verify    not in the      Fix (choose     │
                    │                    │         airline file    the right       │
                    │                    │              │          source) ────────┤
                    │                    │        Awaiting flight data             │
                    └────────────────────┼──────────────────────────────────────────┘
                                         │
                    ┌─ Nusuk does NOT answer ───────────────────────────────────────┐
                    │                                                               │
                    │  Import airline file only → the traveler is "Flight data only" │
                    │                    │                                           │
                    │        Verify from flight data (reason required)                │
                    │                    │                                           │
                    │        verified_source = 'airline_only'  → audit + Ops notified │
                    │                    │                                           │
                    │  Nusuk returns and disagrees → stage "Re-check against Nusuk"  │
                    └───────────────────────────────┬───────────────────────────────┘
                                                    │
                                        bags Declared → Data Verified
                                        (internal label RBL-D-xxxxxx issued)
```

**Rule:** a traveler is verified from the airline's flight data alone **only** while Nusuk is not
answering, and **only** when Nusuk has never returned that traveler. A traveler Nusuk already
knows is always matched — an outage does not erase the Nusuk copy already on the store.

## The stages a traveler can be in

`collectionDataService.STAGES` — exactly one per traveler, and the action it asks for:

| Stage | Means | Next action |
|---|---|---|
| `to_verify` | both sources agree | Match & verify |
| `mismatch` | both sources, fields disagree | Fix (choose the right source, reason required) |
| `awaiting_airline` | Nusuk has them, the airline file has not arrived | Import airline file |
| `awaiting_nusuk` | only the airline has them, Nusuk is answering | Sync Nusuk |
| `flight_data_only` | only the airline has them, Nusuk is **down** | Verify from flight data (reason required) |
| `recheck` | verified from flight data, Nusuk came back and disagrees | Fix |
| `verified` | done — `verified_source` is `matched` or `airline_only` | — |
| `rejected` | sent back to Ops with a note | Fix |
| `no_data` | neither source holds them | — |

## The three groupings

| Grouping | Call | Order |
|---|---|---|
| Flight-wise | `byFlight(state, user, filters)` | earliest baggage cut-off first |
| Nusuk-wise | `byNusuk(state, user, filters)` | flight-data-only first, then both, then Nusuk-only |
| Area-wise | `byArea(state, user, filters)` | by area name, unmapped last; each area carries its own flight-wise breakdown |

`filters` is `{ flightId, areaId }`. Every grouping is scoped through `rbac.scopeFilter` on
`travelers`, so an area-scoped role only ever sees its own area.

## Where it shows

* **Backend Team → Data collection** — the Nusuk banner, six tiles, the grouping switch
  (By flight · By Nusuk source · By collection area · All travelers) and the row actions. The
  column the grouping already answers is dropped from its rows.
* **Ops → Areas & slots** — each area carries its data-collection standing and its flight-wise
  breakdown; "Data collection" opens the flight-wise and Nusuk-wise tables for that area. A
  Nusuk outage and the travelers with no collection area are called out above the list.
* **System Admin → Integrations** — "Simulate outage" on Nusuk is what takes it down for the
  demo (`state.simulated.outages.nusuk`, cleared by "Reset demo data").

## Demoing it

1. System Admin (`ADM-001`) → Integrations → **Simulate outage** on Nusuk.
2. Backend (`BE-001`) → Data collection — the banner turns red; *Sync Nusuk* now refuses.
3. **Import airline file** and paste a traveler Nusuk does not have, e.g.

   ```csv
   booking_ref,passport,name,flight,boarding_pass_no
   GAN6V9,ZZ9999999,Bilal Haq,GA 7005,BP-GA7005-009
   ```

4. Switch to **By Nusuk source** — the new traveler is alone in "Flight data only".
   **Verify from flight data**, give a reason.
5. Ops (`OPS-001`) → Areas & slots — the outage, the notification and the "flight data only"
   count are all there.
6. End the outage on Admin → Integrations; the traveler stays badged until Nusuk confirms them.
