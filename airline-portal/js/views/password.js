/** The airline chooses its own password: always after signing in with one Admin gave it, or from the account menu. */
import { logout, run, user } from '../data.js';
import { changeOwnPassword, PASSWORD_MIN } from '../../../shared/services/staffService.js';
import { esc, toast } from '../ui.js';
import { navigate } from '../router.js';

export function render(params, app) {
  const u = user();
  const first = !!u.must_change_pin;
  app.innerHTML = `
    <div class="login-shell"><div class="login-card">
      <div class="brand" style="margin-block-end:var(--s6)"><span class="brand-name fs-xl">Check <span class="brand-in">In</span></span><span class="brand-ar">Hajj Baggage Logistics</span></div>
      <h1 class="fs-lg">${first ? 'Choose your own password' : 'Change password'}</h1>
      <p class="muted fs-sm" style="margin-block-end:var(--s5)">${first ? 'The password you were given is only for this first sign-in.' : `Signed in as ${esc(u.employee_id)}.`} Use ${PASSWORD_MIN} characters or more, without spaces.</p>
      <form id="password-form" novalidate>
        <input type="text" autocomplete="username" value="${esc(u.employee_id)}" hidden />
        <div class="field"><label for="current">${first ? 'Password you were given' : 'Current password'} <span class="req">*</span></label><input id="current" type="password" autocomplete="current-password" required /></div>
        <div class="field"><label for="next">New password <span class="req">*</span></label><input id="next" type="password" autocomplete="new-password" required /></div>
        <div class="field"><label for="repeat">New password again <span class="req">*</span></label><input id="repeat" type="password" autocomplete="new-password" required /></div>
        <button type="submit" class="btn btn-primary btn-lg btn-block">Save password</button>
        <button type="button" class="btn btn-ghost btn-block" id="back" style="margin-block-start:var(--s3)">${first ? 'Sign out' : 'Cancel'}</button>
      </form>
    </div></div>`;
  const form = app.querySelector('#password-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = { current: form.querySelector('#current').value, next: form.querySelector('#next').value, repeat: form.querySelector('#repeat').value };
    if (!run((s, c) => changeOwnPassword(s, input, c))) return;
    navigate('#/');
    setTimeout(() => toast('Password changed.', 'success'), 100); // the page behind it draws its own toast area
  });
  app.querySelector('#back').addEventListener('click', () => { if (first) { logout(); navigate('#/login'); } else navigate('#/'); });
  return { destroy };
}
export function destroy() { /* nothing to stop */ }
