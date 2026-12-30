import { describe, it, expect } from 'vitest';
import m9 from '../../shared/migrations/009-sgs-signs-transport-voucher.js';
import { createStore, createEmptyState } from '../../shared/store.js';
import { advanceBag } from '../../shared/services/bagService.js';

describe('migration 009: the SGS voucher step is gone', () => {
  it('a bag at the old step goes back to the hand-over and can still be loaded; history and old vouchers stay', () => {
    const history = [{ from: 'Handed to Airport Authority', to: 'SGS Voucher Accepted', at: '2026-12-01T00:00:00Z' }];
    const old = { ...createEmptyState(), __v: 8, sgsVouchers: [{ id: 'VCH-000001', status: 'Accepted' }], bags: [
      { id: 'B1', status: 'SGS Voucher Accepted', status_history: [...history] }, { id: 'B2', status: 'Loaded on Aircraft' }, { id: 'B3', status: 'Received at Airport' },
    ] };
    const store = createStore({ storage: null, baseAccounts: true, demoData: false });
    store.get();
    const s = store.adopt(old); // the same path as a copy that comes from the database
    expect(s.bags.map((b) => b.status)).toEqual(['Handed to Airport Authority', 'Loaded on Aircraft', 'Received at Airport']);
    expect(s.bags[0].status_history).toEqual(history);
    expect(s.sgsVouchers).toHaveLength(1);
    const before = JSON.stringify(s.bags);
    m9.up(s);
    expect(JSON.stringify(s.bags)).toBe(before);
    advanceBag(s, 'B1', 'Loaded on Aircraft', { user: s.users.find((u) => u.id === 'BE-001') });
    expect(s.bags[0].status).toBe('Loaded on Aircraft');
  });
});
