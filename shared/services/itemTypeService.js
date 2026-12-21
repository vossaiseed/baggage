/**
 * itemTypeService — the list of prohibited item types the Warehouse Manager chooses from. It starts as
 * PROHIBITED_ITEM_TYPES; the System Admin adds types, marks them dangerous and hides them (Admin → Prohibited items).
 *
 * `state.itemTypes` holds only what the Admin changed: name → { dangerous, hidden }. It is shared as one row of
 * `app_meta`, so it needs no table. A type is never renamed or deleted: a record keeps the name and the danger mark it
 * was saved with, and changing the list changes only what is recorded from then on.
 */
import { PROHIBITED_ITEM_TYPES } from '../constants.js';
import { assertCan } from '../rbac.js';
import { audit } from './audit.js';
import { ServiceError } from './errors.js';

/**
 * Every type, the starting ones first. `locked`: the dangerous starting types and "Other" cannot be changed. Hiding one
 * would push people to record a weapon as something else, and Ops would never hear of it.
 * @param {any} state @returns {{ name: string, dangerous: boolean, hidden: boolean, locked: boolean, added: boolean }[]}
 */
export function itemTypes(state) {
  const saved = state.itemTypes || {};
  const starting = PROHIBITED_ITEM_TYPES.map((t) => {
    const locked = !!t.dangerous || t.name === 'Other';
    const now = locked ? {} : saved[t.name] || {};
    return { name: t.name, dangerous: now.dangerous ?? !!t.dangerous, hidden: !!now.hidden, locked, added: false };
  });
  const names = new Set(starting.map((t) => t.name));
  const added = Object.keys(saved).filter((n) => !names.has(n)).sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, dangerous: !!saved[name].dangerous, hidden: !!saved[name].hidden, locked: false, added: true }));
  return [...starting, ...added];
}

/** The Admin's list, each type with how many records use it. No bag or traveler is named. */
export function listItemTypes(state, user) {
  assertCan(user, 'security:manage_types');
  return itemTypes(state).map((t) => ({ ...t, records: (state.prohibitedItems || []).filter((i) => i.type === t.name).length }));
}

/** @param {any} state @param {{ name?: string, dangerous?: boolean }} input @param {any} ctx */
export function addItemType(state, input, ctx) {
  assertCan(ctx.user, 'security:manage_types');
  const name = String(input?.name ?? '').trim().replace(/\s+/g, ' ');
  if (!/^[\p{L}\p{N}].{2,59}$/u.test(name)) throw new ServiceError('INVALID', 'Write the name of the item, 3 to 60 characters.');
  const same = itemTypes(state).find((t) => t.name.toLowerCase() === name.toLowerCase());
  if (same) throw new ServiceError('DUPLICATE', same.hidden ? `"${same.name}" is already in the list, but hidden. Show it instead.` : `"${same.name}" is already in the list.`);
  const row = { dangerous: !!input.dangerous, hidden: false };
  state.itemTypes = { ...state.itemTypes, [name]: row };
  audit(state, ctx, { action: 'item_type.add', entity: 'ItemType', entityId: name, after: row });
  return { name, ...row };
}

/** @param {any} state @param {string} name @param {{ dangerous?: boolean, hidden?: boolean }} patch @param {any} ctx */
export function updateItemType(state, name, patch, ctx) {
  assertCan(ctx.user, 'security:manage_types');
  const type = itemTypes(state).find((t) => t.name === name);
  if (!type) throw new ServiceError('NOT_FOUND', `"${name}" is not in the list.`);
  if (type.locked) throw new ServiceError('LOCKED', `"${name}" cannot be changed.`);
  const before = { dangerous: type.dangerous, hidden: type.hidden };
  const after = { dangerous: patch.dangerous ?? before.dangerous, hidden: patch.hidden ?? before.hidden };
  state.itemTypes = { ...state.itemTypes, [name]: after };
  audit(state, ctx, { action: 'item_type.update', entity: 'ItemType', entityId: name, before, after });
  return { name, ...after };
}
