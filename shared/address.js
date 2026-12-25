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

const text = (s) => String(s ?? '').normalize('NFKC').trim();
const natural = (a, b) => text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: 'base' });

/**
 * Residence order for a collector's list: collection area, district, building, then flat (numbers in order, so flat 2
 * before flat 10). An address without a building name comes last. Only for showing a list: it decides nothing.
 * @param {any} a @param {any} b
 */
export function residenceOrder(a, b) {
  return Number(!text(a?.building)) - Number(!text(b?.building))
    || natural(a?.collection_area_id, b?.collection_area_id) || natural(a?.district, b?.district)
    || natural(a?.building, b?.building) || natural(a?.flat_no, b?.flat_no);
}
