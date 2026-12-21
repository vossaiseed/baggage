/**
 * Why a bag may not leave screening (docs/prohibited-items-plan.md §4). Pure: read by `advanceBag`, by the warehouse
 * lists and by the truck plans, so no two of them can disagree. A bag is blocked while its security check is open OR
 * any item recorded in it has not been removed; the second half holds even when another device closed the check.
 */

/** @param {any} state @param {string} bagId @returns {any[]} every record of this bag, oldest first */
export const itemsOf = (state, bagId) => (state.prohibitedItems || []).filter((i) => i.bag_id === bagId);

/** @param {any} state @param {any} bag @returns {string|null} the reason, or null when the bag may go on */
export function securityBlock(state, bag) {
  const inside = itemsOf(state, bag.id).filter((i) => i.status === 'Found');
  if (inside.length) return `Set aside: ${inside.map((i) => `${i.type} × ${i.quantity}`).join(', ')} not removed yet.`;
  if (bag.security_check?.status === 'Refused') return 'Refused at screening. This bag may not travel.'; // also when another device moved it on meanwhile
  if (bag.security_check?.status === 'Open') return 'Set aside at screening. Clear the bag first.';
  return null;
}

/** @param {any} state @param {any} bag @returns {boolean} */
export const isSetAside = (state, bag) => securityBlock(state, bag) !== null;
