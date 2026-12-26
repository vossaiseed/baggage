import { describe, it, expect } from 'vitest';
import m7 from '../../shared/migrations/007-close-prohibited-item-requests.js';
import { runMigrations } from '../../shared/migrations/index.js';
import { createEmptyState } from '../../shared/store.js';
import { exceptionQueue } from '../../shared/services/exceptionService.js';

const exc = (id, type, status) => ({ id, type, status, severity: 'High', updates: [] });

describe('migration 007: old prohibited-item requests to Ops are closed', () => {
  it('closes every open Prohibited Item exception with a note, and nothing else', () => {
    const s = { exceptions: [
      exc('EXC-1', 'Prohibited Item', 'Open'),
      exc('EXC-2', 'Prohibited Item', 'Assigned'),
      exc('EXC-3', 'Prohibited Item', 'Escalated'),
      exc('EXC-4', 'Prohibited Item', 'Resolved'),
      exc('EXC-5', 'Count Mismatch', 'Open'),
    ] };
    m7.up(s);
    const by = (id) => s.exceptions.find((e) => e.id === id);
    for (const id of ['EXC-1', 'EXC-2', 'EXC-3']) {
      expect(by(id).status).toBe('Closed');
      expect(by(id).resolution).toMatch(/no longer need Ops/);
      expect(by(id).updates.at(-1).text).toMatch(/Closed automatically/);
    }
    expect(by('EXC-4').status).toBe('Resolved'); // already worked off: left alone
    expect(by('EXC-5').status).toBe('Open'); // other types untouched
    expect(s.exceptions).toHaveLength(5); // never deleted
  });

  it('runs once on an older saved copy, so Ops\' queue no longer lists them', () => {
    const s = createEmptyState();
    runMigrations(s, {}, []); // nothing applied yet
    s.__v = 6;
    s.exceptions = [exc('EXC-9', 'Prohibited Item', 'Open')];
    runMigrations(s, {});
    expect(s.exceptions[0].status).toBe('Closed');
    expect(s.migrations_applied).toContain('close-prohibited-item-requests');
    const ops = { id: 'OPS-001', role: 'ops_manager', status: 'Active' };
    expect(exceptionQueue(s, ops).map((e) => e.id)).not.toContain('EXC-9');
  });
});
