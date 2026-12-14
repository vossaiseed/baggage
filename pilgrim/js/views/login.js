import * as api from '../api.js';
import { toast, announce } from '../ui.js';
import { navigate } from '../router.js';


function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

/** @param {object} params @param {HTMLElement} app */
export function render(params, app) {
  app.innerHTML = `
    <div class="login-shell">
      <div class="login-card">
        <div class="brand brand-center" style="margin-block-end:var(--s6)">
          <span class="brand-name fs-xl">Check <span class="brand-in">In</span></span>
          <span class="brand-ar">Hajj Baggage Logistics</span>
        </div>
        <h1 class="fs-lg" style="text-align:center">Login with Nusuk</h1>
        <p class="muted fs-sm" style="margin-block-end:var(--s5);text-align:center">Track and manage your Hajj baggage.</p>
        <div id="login-alert" role="alert"></div>
        <form id="login-form" novalidate>
          <div class="field">
            <label for="nusukId">Nusuk ID <span class="req">*</span></label>
            <input id="nusukId" name="nusukId" type="text" inputmode="numeric" autocomplete="username" placeholder="10-digit Nusuk ID" maxlength="10" required />
            <div class="error" id="err-nusukId" hidden></div>
          </div>
          <div class="field">
            <label for="passport">Passport number <span class="req">*</span></label>
            <input id="passport" name="passport" type="text" autocomplete="off" required style="text-transform:uppercase" />
            <div class="error" id="err-passport" hidden></div>
          </div>
          <button type="submit" class="btn btn-primary btn-lg btn-block" id="login-submit">
            <span class="label">Login with Nusuk</span>
          </button>
        </form>
      </div>
    </div>`;

  const form = app.querySelector('#login-form');

  function validate() {
    let valid = true;
    const idErr = app.querySelector('#err-nusukId');
    const passErr = app.querySelector('#err-passport');
    const nusukId = form.nusukId.value.trim();
    const passport = form.passport.value.trim();
    if (!/^\d{10}$/.test(nusukId)) {
      idErr.textContent = 'Nusuk ID must be 10 digits.'; idErr.hidden = false;
      form.nusukId.setAttribute('aria-invalid', 'true'); valid = false;
    } else { idErr.hidden = true; form.nusukId.removeAttribute('aria-invalid'); }
    if (!/^[A-Za-z0-9]{6,12}$/.test(passport)) {
      passErr.textContent = 'Enter a valid passport number.'; passErr.hidden = false;
      form.passport.setAttribute('aria-invalid', 'true'); valid = false;
    } else { passErr.hidden = true; form.passport.removeAttribute('aria-invalid'); }
    return valid;
  }
  form.nusukId.addEventListener('blur', validate);
  form.passport.addEventListener('blur', validate);
  form.passport.addEventListener('input', () => { form.passport.value = form.passport.value.toUpperCase(); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validate()) return;
    const btn = app.querySelector('#login-submit');
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    btn.querySelector('.label').textContent = 'Verifying with Nusuk…';
    const alertBox = app.querySelector('#login-alert');
    alertBox.innerHTML = '';
    await delay(1000);
    try {
      await api.login(form.nusukId.value.trim(), form.passport.value.trim());
      toast('Welcome back.', 'success');
      navigate('#/');
    } catch (err) {
      alertBox.innerHTML = `<div class="field error" style="background:var(--danger-soft);padding:var(--s3);border-radius:var(--r-sm);margin-block-end:var(--s3)">${err.message}</div>`;
      announce(err.message);
      btn.disabled = false; btn.removeAttribute('aria-busy');
      btn.querySelector('.label').textContent = 'Login with Nusuk';
    }
  });

  return { destroy };
}

/** No timers to clean up. */
export function destroy() { /* no-op */ }
