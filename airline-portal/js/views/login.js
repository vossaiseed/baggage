import { login } from '../data.js';
import { esc, toast } from '../ui.js';
import { navigate } from '../router.js';

export function render(params, app) {
  app.innerHTML = `
    <div class="login-shell"><div class="login-card">
      <div class="brand" style="margin-block-end:var(--s6)"><span class="brand-name fs-xl">Check <span class="brand-in">In</span></span><span class="brand-ar">Hajj Baggage Logistics</span></div>
      <h1 class="fs-lg">Airline sign in</h1>
      <p class="muted fs-sm" style="margin-block-end:var(--s5)">Your flights, what is still missing, and your uploads: flight schedule, passenger list, boarding passes and tags.</p>
      <div id="login-alert" role="alert"></div>
      <form id="login-form" novalidate>
        <div class="field"><label for="employeeId">Username <span class="req">*</span></label><input id="employeeId" type="text" autocomplete="username" placeholder="AIR-SV" required /></div>
        <div class="field"><label for="pin">Password <span class="req">*</span></label><input id="pin" type="password" autocomplete="current-password" required /></div>
        <button type="submit" class="btn btn-primary btn-lg btn-block">Sign in</button>
        <p class="muted fs-sm" style="margin-block-start:var(--s4)">No login, or forgot the password? Ask Check In's System Admin.</p>
      </form>
    </div></div>`;
  const form = app.querySelector('#login-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    try { login(form.employeeId.value.trim(), form.pin.value.trim()); toast('Signed in.', 'success'); navigate('#/'); }
    catch (err) { app.querySelector('#login-alert').innerHTML = `<div style="background:var(--danger-soft);padding:var(--s3);border-radius:var(--r-sm);margin-block-end:var(--s3)">${esc(err.message)}</div>`; }
  });
  return { destroy() { /* none */ } };
}
export function destroy() { /* none */ }
