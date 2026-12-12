/**
 * The signed-in account block at the bottom of every console's sidebar: who you are (name, role, ID)
 * and the one Sign out button. Every role app except the Traveler's uses it, so sign-out sits in the
 * same place everywhere. Styled by `shared/ui/account.css`; the app wires the `#logout` button itself.
 */
import { getPreset } from '../rbac.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** @param {string} name @returns {string} up to two initials, "?" for nobody */
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/**
 * @param {{ name?: string, role?: string, id?: string }} who  `role` is a ROLE key from rbac.js
 * @returns {string} the sidebar footer markup (put it last inside `<nav class="sidebar">`)
 */
export function accountFooterHtml({ name = '', role = '', id = '' } = {}) {
  const roleLabel = getPreset(role)?.label || '';
  const title = [name, roleLabel, id].filter(Boolean).join(' · ');
  return `
    <div class="sidebar-account">
      <div class="account-card" title="${esc(title)}">
        <span class="account-avatar" aria-hidden="true">${esc(initials(name))}</span>
        <span class="account-text">
          <span class="account-name">${esc(name || 'Signed in')}</span>
          ${roleLabel ? `<span class="account-meta">${esc(roleLabel)}</span>` : ''}
          ${id ? `<span class="account-meta account-id">${esc(id)}</span>` : ''}
        </span>
      </div>
      <button type="button" class="btn btn-secondary account-signout" id="logout" aria-label="Sign out">
        <i data-lucide="log-out" style="width:16px;height:16px;display:inline-block" aria-hidden="true"></i>
        <span class="account-signout-label">Sign out</span>
      </button>
    </div>`;
}
