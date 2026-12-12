import { describe, it, expect } from 'vitest';
import { accountFooterHtml, initials } from '../../shared/ui/account.js';
import { ROLE } from '../../shared/constants.js';

describe('sidebar account block', () => {
  it('shows who is signed in: name, role label and ID, with the one Sign out button', () => {
    const html = accountFooterHtml({ name: 'Khalid Al-Qahtani', role: ROLE.BACKEND, id: 'BE-001' });
    expect(html).toContain('Khalid Al-Qahtani');
    expect(html).toContain('Backend Team');
    expect(html).toContain('BE-001');
    expect(html).toContain('KA');
    expect(html.match(/id="logout"/g)).toHaveLength(1);
    expect(html).toContain('Sign out');
  });

  it('uses the role label from the permission presets for every departure role', () => {
    expect(accountFooterHtml({ name: 'A', role: ROLE.TRANSPORT_MANAGER, id: 'TM-001' })).toContain('Transport Manager');
    expect(accountFooterHtml({ name: 'A', role: ROLE.AIRPORT_COORDINATOR, id: 'APC-001' })).toContain('Airport Coordinator');
    expect(accountFooterHtml({ name: 'A', role: ROLE.CHECKIN, id: 'CHK-001' })).toContain('Check-in Staff');
  });

  it('escapes the name and still renders when nothing is known', () => {
    const html = accountFooterHtml({ name: '<img src=x onerror=alert(1)>', role: 'nope', id: '' });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(accountFooterHtml()).toContain('Signed in');
  });

  it('initials: first and last name, one for a single name, "?" for nobody', () => {
    expect(initials('Layla Al-Harthi')).toBe('LA');
    expect(initials('Omar')).toBe('O');
    expect(initials('  zaid  al harbi ')).toBe('ZH');
    expect(initials('')).toBe('?');
    expect(initials(undefined)).toBe('?');
  });
});
