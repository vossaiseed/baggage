/**
 * Prohibited items no longer wait for Ops (owner's request): the Warehouse Manager records the item, removes it and
 * clears the bag, and Ops only reads the records on Ops → Prohibited items. A `Prohibited Item` exception raised before
 * that change would sit in the Ops queue for ever, asking for a resolution nobody needs to give. This closes every one
 * still open, with a note saying why. The row stays (never deleted), read-only, as before.
 *
 * The type and the note are literals on purpose: a shipped migration must keep meaning the same thing forever.
 * Idempotent: an exception already Resolved or Closed is left alone.
 */
const OPEN = ['Open', 'Assigned', 'Escalated'];
const NOTE = 'Closed automatically: prohibited items no longer need Ops. The warehouse records, removes and clears; see Ops → Prohibited items.';

export default {
  v: 7,
  name: 'close-prohibited-item-requests',
  up(state) {
    const at = new Date().toISOString();
    for (const e of state.exceptions || []) {
      if (e.type !== 'Prohibited Item' || !OPEN.includes(e.status)) continue;
      e.status = 'Closed';
      e.resolution = NOTE;
      e.resolved_at = e.resolved_at || at;
      e.resolved_by = null;
      e.closed_at = at;
      e.updates = [...(e.updates || []), { at, by: null, text: NOTE }];
    }
  },
};
