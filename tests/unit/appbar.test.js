import { describe, it, expect } from 'vitest';
import { initials, avatarHtml, userChipHtml } from '../../shared/ui/appbar.js';
import { getPreset } from '../../shared/rbac.js';
import { ROLE } from '../../shared/constants.js';

describe('identity cluster', () => {
  it('shows who is signed in: name and the role label from the permission presets', () => {
    const html = userChipHtml({ name: 'Khalid Al-Qahtani', roleLabel: getPreset(ROLE.BACKEND)?.label });
    expect(html).toContain('Khalid Al-Qahtani');
    expect(html).toContain('Backend Team');
    expect(html).toContain('KA');
    expect(html.match(/id="user-chip"/g)).toHaveLength(1);
  });

  it('uses the preset label for every departure role it is given', () => {
    expect(userChipHtml({ name: 'A', roleLabel: getPreset(ROLE.TRANSPORT_MANAGER)?.label })).toContain('Transport Manager');
    expect(userChipHtml({ name: 'A', roleLabel: getPreset(ROLE.AIRPORT_COORDINATOR)?.label })).toContain('Airport Coordinator');
    expect(userChipHtml({ name: 'A', roleLabel: getPreset(ROLE.CHECKIN)?.label })).toContain('Check-in Staff');
  });

  it('escapes the name and still renders when nothing is known', () => {
    const html = userChipHtml({ name: '<img src=x onerror=alert(1)>' });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(userChipHtml()).toContain('Account menu for this session');
  });

  it('a role with no label renders the chip without a role line rather than an empty one', () => {
    expect(userChipHtml({ name: 'A', roleLabel: getPreset('nope')?.label })).not.toContain('user-chip-role');
  });

  it('initials: first and last name, two letters for a single name, a dash for nobody', () => {
    expect(initials('Layla Al-Harthi')).toBe('LA');
    expect(initials('Omar')).toBe('OM');
    expect(initials('  zaid  al harbi ')).toBe('ZH');
    expect(initials('')).toBe('—');
    expect(initials(undefined)).toBe('—');
  });

  it('the avatar carries the initials and is hidden from assistive tech', () => {
    const html = avatarHtml('Layla Al-Harthi');
    expect(html).toContain('LA');
    expect(html).toContain('aria-hidden="true"');
  });
});
