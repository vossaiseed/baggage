/**
 * Re-export of the shared UI helpers (`shared/ui/format.js`).
 * This file exists so `../ui.js` keeps resolving for this app's views. Add nothing here except
 * a choice this app genuinely makes differently — otherwise every app diverges again.
 */
export * from '../../shared/ui/format.js';
