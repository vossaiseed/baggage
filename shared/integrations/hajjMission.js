/**
 * Hajj Mission adapter. The mission is the official roster of pilgrims; Backend verifies each traveler against it.
 *   fetchAll() -> HajjMissionRecord[]   ({ passport, name, group_no })
 * The simulated implementation reads shared/integrations/simulatedData.js. A live implementation
 * (CHECKIN_HAJJ_MISSION_MODE=live) would call the mission's API here; screens never change.
 */
import { HAJJ_MISSION_RECORDS } from './simulatedData.js';
import { sampleRecordsOn } from '../sample.js';

/** @typedef {typeof HAJJ_MISSION_RECORDS[number]} HajjMissionRecord */

export const simulatedHajjMission = {
  mode: 'simulated',
  /** @returns {HajjMissionRecord[]} */
  fetchAll() { return sampleRecordsOn() ? structuredClone([...HAJJ_MISSION_RECORDS]) : []; },
};
