/*
 * Runs in <head>, before any CSS paints, so a user who chose Dark never sees a flash of Light.
 * Classic script on purpose (not a module): modules are deferred. Keep it tiny and dependency-free.
 * The choice is stored under the same key as shared/ui/theme.js and is shared by every console
 * (one origin, one localStorage). Light is the default; Dark only when the user picked it.
 */
(function () {
  try {
    var t = localStorage.getItem('checkin_theme');
    document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
  } catch {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
