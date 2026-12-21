/**
 * Which addresses are the same place. Every traveler has their own residence record, so two people in one hotel are
 * matched by what is written: collection area + district + building, ignoring capitals, spaces and punctuation.
 *
 * The flat is ignored (different rooms, one arrival) and so is the street (often empty). A different spelling is NOT
 * guessed: joining two real buildings would record an arrival that never happened. Map positions cannot help —
 * imported addresses all carry the centre of their area.
 */
const squash = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

/** @param {any} residence @returns {string|null} equal for the same place; null = no building name, never grouped */
export function addressKey(residence) {
  const building = squash(residence?.building);
  if (!building) return null;
  return `${residence.collection_area_id || '-'}|${squash(residence.district)}|${building}`;
}
