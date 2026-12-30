# SGS signs the Transport voucher

> **Status: built.** Decided by the owner: SGS issues no voucher of its own in Check In; its officer signs ours. The officer signs with
> their **name and a finger signature** on the Coordinator's screen (a photo of the signed paper is optional), **once per truck**.

**In one line:** after the airport truck is emptied, the SGS officer checks the bags against our Transport voucher (`TRV-…`) and signs it.

```
Received at Airport → SGS officer signs the Transport voucher → Handed to Airport Authority → Backend confirms → Loaded on Aircraft
```

## 1 · What changed

| Before | Now |
| --- | --- |
| Two pages, **SGS handover** and **SGS voucher**, per flight | One page, **SGS signature**, per truck (one truck may carry several flights) |
| SGS "issued" a voucher `SGS-000001`, simulated by the app | None. The Transport voucher carries **Signed by SGS**: name, time, bags, signature |
| 13 bag statuses | 12: **SGS Voucher Accepted** is gone, **Handed to Airport Authority** means "SGS signed for it" |
| Backend confirms loading after the voucher is accepted | Backend confirms loading as soon as SGS has signed |
| Admin → Integrations listed an SGS connection | Removed: there is nothing to connect to |

## 2 · At the airport

1. Offload → count the bags → **Get the SGS signature** (or menu **SGS signature** → **Open the voucher**).
2. Check the bags with the officer. One they do not take: **SGS refuses it** → reason. Nothing is scanned.
3. Type the officer's name; the officer signs in the box; optional photo of the paper; **Sign for N bag(s)**.
4. The bags become *Handed to Airport Authority* and Backend is told. Printing the voucher again shows the signature.

## 3 · Rules

* A **refused** bag stays *Received at Airport*. When SGS signs for the rest (or at once, when every bag is refused) one High
  `Count Mismatch` names the refused bags and Ops is told, so the flight cannot close.
* **SGS takes it now** needs a note of what was checked. The bag is then signed for with a **second signature on the same voucher**, and Ops
  is told the exception can be resolved. Only Ops resolves it.
* Left out of the signature: bags reported missing at the offload and bags of a cancelled flight (they are held).
* A signature is never edited or removed. It sits beside the voucher on the trip, never inside the voucher's fixed copy.
* Only the Airport Coordinator can take it (`transport_voucher:sign`).

## 4 · Data

On the trip, so **no new table and no SQL**:

* `sgs_signatures[]`: `at`, `by`, `officer`, `signature` (PNG, at most 60 000 characters), `photo`, `bag_ids`, `tags`
* `sgs_refused[]`: `bag_id`, `tag`, `reason`, `at`, `by`, `reported_at`, `cleared_at`, `cleared_by`, `note`

The state (*Waiting for the SGS signature* · *n refused* · *Signed by SGS*) is worked out by `sgsState` (`shared/transportVoucher.js`), never stored.

## 5 · Old data

Migration `009-sgs-signs-transport-voucher` moves bags at *SGS Voucher Accepted* back to *Handed to Airport Authority*. Old SGS vouchers and handovers
stay saved but no screen shows them. **After the update, refresh every open page:** a page left open still runs the old version.

## 6 · Not built

An official SGS form or Arabic text on the voucher, and a login for the SGS officer (they sign on the Coordinator's screen).
