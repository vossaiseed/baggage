/**
 * Re-export of the shared UI helpers (`shared/ui/format.js`).
 * This file exists so `../ui.js` keeps resolving for this app's views. Add nothing here except
 * a choice this app genuinely makes differently — otherwise every app diverges again.
 */
export * from '../../shared/ui/format.js';

/** This app words a countdown as "1 h 20 min". */
export { fmtDuration as fmtCountdown } from '../../shared/ui/format.js';

/** The Airport Coordinator calls a countdown critical at 45 minutes. */
import { makeCountdownClass } from '../../shared/ui/format.js';
export const countdownClass = makeCountdownClass({ criticalMin: 45 });
