/**
 * The built-in sample records (made-up pilgrims, flights, bags, trips and the fake Nusuk / airline /
 * Hajj Mission answers) are off in the apps: `getConfig().demoData` is false. They stay available to
 * Node (the tests and the seed script), like `createStore()`'s own default.
 */
import { getConfig } from './config.js';

export const sampleRecordsOn = () => typeof window === 'undefined' || !!getConfig().demoData;

/**
 * For the apps that keep their own store (`<app>/js/seed.js`): without sample data the named lists start
 * empty; sign-in accounts, settings and reference lists stay.
 * @param {Record<string, any>} seed @param {string[]} emptied
 */
export function appSeed(seed, emptied) {
  if (sampleRecordsOn()) return seed;
  for (const key of emptied) if (Array.isArray(seed[key])) seed[key] = [];
  seed.sample = false;
  return seed;
}

/** Does this saved app store still hold the sample set, so that it must be built again? */
export const holdsSample = (saved) => !sampleRecordsOn() && saved?.sample !== false;
