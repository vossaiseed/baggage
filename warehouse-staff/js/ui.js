/**
 * Re-export of the shared UI helpers (`shared/ui/format.js`).
 * This file exists so `../ui.js` keeps resolving for this app's views. Add nothing here except
 * a choice this app genuinely makes differently — otherwise every app diverges again.
 */
export * from '../../shared/ui/format.js';

/** The Warehouse Monitor words a countdown as a clock — "04:31", "2:05", "Passed". */
export { fmtClock as fmtCountdown } from '../../shared/ui/format.js';

/** The Warehouse Manager calls a countdown critical at 30 minutes. */
import { makeCountdownClass } from '../../shared/ui/format.js';
export const countdownClass = makeCountdownClass({ criticalMin: 30 });
