/**
 * The messages page, one for the airline portal, Backend and Ops: the conversations on one side, the open flight's
 * thread on the other (docs/airline-portal-plan.md §5.3). On a phone it shows the list, then the thread.
 * A redraw (another device's message arriving) replaces the list and the messages only, never the box being typed in.
 */
import { esc, fmtDateTime } from './format.js';
import { MAX_MESSAGE, flightsToWriteAbout, markThreadRead, postMessage, threadFor, threadsFor } from '../services/airlineMessageService.js';

/** What was typed and not sent, by flight: a full redraw or a look at another flight does not lose it. */
const drafts = new Map();
const chip = (text, tone) => `<span class="chip chip-${tone}">${esc(text)}</span>`;
const ROLE_NAME = { backend: 'Backend Team', ops_manager: 'Operations' };

/** A link to a flight's thread, for the screens that list flights. */
export const messageLinkText = (n) => (n ? `${n} new message${n === 1 ? '' : 's'}` : 'Messages');

/**
 * @param {{ base: string, airline: boolean, getState: () => any, getUser: () => any, save: () => void, run: Function, headerHtml: () => string,
 *   send?: (flightId: string, text: string, done: () => void) => void, onRead?: (flightId: string) => void }} opts
 *   `base` = the page's address (`#/messages`); `airline` = this is the airline's side; `send` / `onRead` = an app whose data is on a server.
 */
export function messagesPage({ base, airline, getState, getUser, save, run, headerHtml, send, onRead }) {
  const href = (id) => `${base}/${encodeURIComponent(id)}`;
  const senderOf = (m) => (m.from === 'system' ? 'Check In, automatic' : m.from === 'airline' ? `${m.author_name} · ${m.airline_code}` : `${m.author_name} · Check In ${ROLE_NAME[m.author_role] || ''}`.trim());

  return {
    render(params, el) {
      const id = params?.id || null;
      let gone = false;
      let shownList = null;
      let shownLog = null;
      el.innerHTML = `${headerHtml()}<div class="msg-page ${id ? 'has-thread' : ''}"><section class="msg-side" id="msg-list" aria-label="Conversations"></section><section class="msg-main" id="msg-main"></section></div>`;
      const main = /** @type {HTMLElement} */ (el.querySelector('#msg-main'));

      const threadOf = () => threadFor(getState(), getUser(), id);
      function drawList() {
        const list = threadsFor(getState(), getUser());
        const others = flightsToWriteAbout(getState(), getUser());
        const html = `${list.map((t) => `<a class="msg-row" href="${esc(href(t.flightId))}" ${t.flightId === id ? 'aria-current="true"' : ''}>
            <span class="msg-row-top"><strong>${esc(t.label)}</strong>${t.unread ? chip(`${t.unread} new`, 'red') : ''}</span>
            <span class="fs-sm msg-snip">${t.last.from === (airline ? 'airline' : 'check_in') ? 'You: ' : ''}${esc(t.last.text)}</span><span class="fs-xs muted">${esc(fmtDateTime(t.last.at))}</span></a>`).join('') || '<p class="muted fs-sm msg-none">No conversations yet.</p>'}
          ${others.length ? `<div class="field msg-new"><label for="msg-flight">Write about another flight</label><select id="msg-flight"><option value="">Choose a flight</option>${others.map((f) => `<option value="${esc(f.id)}">${esc(f.label)}</option>`).join('')}</select></div>` : ''}`;
        if (html === shownList) return;
        shownList = html;
        const side = el.querySelector('#msg-list');
        side.innerHTML = html;
        side.querySelector('#msg-flight')?.addEventListener('change', (e) => { const v = /** @type {HTMLSelectElement} */ (e.target).value; if (v) location.hash = href(v); });
      }
      function drawLog() {
        const log = main.querySelector('#msg-log');
        if (!log) return;
        const { messages } = threadOf();
        const own = airline ? 'airline' : 'check_in';
        const html = messages.map((m) => `<li class="msg msg-${m.from === 'system' ? 'system' : m.from === own ? 'own' : 'other'}" data-msg="${esc(m.id)}">
            <span class="fs-xs muted">${esc(senderOf(m))} · ${esc(fmtDateTime(m.at))}</span>${m.title ? `<strong class="fs-sm">${esc(m.title)}</strong>` : ''}<span class="msg-text">${esc(m.text)}</span></li>`).join('')
          || '<li class="muted fs-sm msg-none">No messages on this flight yet.</li>';
        if (html === shownLog) return;
        shownLog = html;
        log.innerHTML = html;
        log.scrollTop = log.scrollHeight;
      }
      /** Seen only while the page is in front of someone. */
      function read() {
        if (!id || document.visibilityState !== 'visible') return;
        if (markThreadRead(getState(), id, { user: getUser(), now: Date.now() })) { if (onRead) onRead(id); else save(); }
      }

      function drawMain() {
        if (!id) { main.innerHTML = '<p class="muted msg-none">Choose a conversation, or a flight to write about.</p>'; return; }
        const t = threadOf();
        main.innerHTML = `
          <header class="msg-head"><a class="msg-back fs-sm" href="${esc(base)}">← All messages</a><h2 class="fs-lg">${esc(t.flight.label)}</h2>
            <p class="fs-sm muted">Baggage cut-off ${t.flight.cut_off_at ? esc(fmtDateTime(t.flight.cut_off_at)) : 'not set'}</p></header>
          <ol class="msg-log" id="msg-log" tabindex="0" aria-label="Messages" aria-live="polite"></ol>
          ${t.canWrite ? `<form id="msg-form" class="msg-form"><div class="field"><label for="msg-text">${airline ? 'Message to Check In' : `Message to ${esc(t.flight.airline_code)}`}</label>
              <textarea id="msg-text" rows="3" maxlength="${MAX_MESSAGE}"></textarea>
              ${airline ? '' : `<p class="fs-xs muted">The airline reads this whole thread. Do not write addresses, phone numbers or Nusuk IDs.${t.noAccount ? ` <strong>${esc(t.flight.airline_code)} has no portal account yet, so nobody will read it there.</strong>` : ''}</p>`}</div>
            <button type="submit" class="btn btn-primary">Send</button></form>` : '<p class="fs-sm muted">This flight is closed: its messages can only be read.</p>'}`;
        const box = /** @type {HTMLTextAreaElement|null} */ (main.querySelector('#msg-text'));
        if (!box) return;
        box.value = drafts.get(id) || '';
        box.addEventListener('input', () => drafts.set(id, box.value));
        const form = /** @type {HTMLFormElement} */ (main.querySelector('#msg-form'));
        box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const text = box.value;
          const button = form.querySelector('button');
          const done = () => { if (drafts.get(id) === text) drafts.delete(id); if (gone) return; if (box.value === text) box.value = ''; refresh(); box.focus(); };
          if (!send) { run((s, c) => postMessage(s, id, text, c), null, done); return; }
          if (button.disabled) return;
          button.disabled = true; // one press, one message, however slow the line
          Promise.resolve(send(id, text, done)).finally(() => { button.disabled = false; });
        });
      }

      function refresh() {
        if (gone) return;
        try { read(); drawList(); drawLog(); } catch (err) { main.innerHTML = `<p class="muted msg-none">${esc(err.message)}</p>`; }
      }
      try { drawMain(); } catch (err) { main.innerHTML = `<p class="muted msg-none">${esc(err.message)}</p>`; }
      try { drawList(); } catch { /* the message above says why */ }
      refresh();
      // Of its own: the app's redraw waits while someone is typing, and here the cursor stays in the box after Send.
      const timer = setInterval(refresh, 3000);
      return { destroy() { gone = true; clearInterval(timer); }, refresh, poll: refresh };
    },
  };
}
