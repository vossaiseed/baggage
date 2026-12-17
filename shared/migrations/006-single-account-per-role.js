/**
 * One account per login role, for testing. Check-in used to have an account per collection area, Warehouse and
 * Airport a second one that added nothing. Those are Disabled with a reason, never deleted — bags, scans, trips and the
 * audit trail name them — and `CHK-001` takes over every area.
 *
 * Ids and reasons are literals on purpose: a shipped migration must keep meaning the same thing forever.
 * Idempotent: an account that is already Disabled is left alone, and only the *current owner* fields move.
 */
const RETIRED = [
  { id: 'CHK-002', into: 'CHK-001' },
  { id: 'CHK-003', into: 'CHK-001' },
  { id: 'WM-002', into: 'WM-001' },
  { id: 'APC-002', into: 'APC-001' },
];

export default {
  v: 6,
  name: 'single-account-per-role',
  up(state) {
    const users = state.users || [];
    const byId = (id) => users.find((u) => u.id === id || u.employee_id === id);

    const chk = byId('CHK-001');
    if (chk) { chk.all_areas = true; chk.area_id = null; }

    for (const { id, into } of RETIRED) {
      const u = byId(id);
      if (!u || u.status === 'Disabled') continue;
      u.status = 'Disabled';
      u.disabled_reason = `Merged into ${into} for testing`;
      // work still waiting on the retired check-in account goes to the one that is left
      if (id.startsWith('CHK-')) {
        for (const a of state.collectionAssignments || []) if (a.check_in_staff_id === id) a.check_in_staff_id = into;
      }
    }
  },
};
