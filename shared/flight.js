/**
 * One flight number flies again and again, so a Flight row is ONE DEPARTURE: its code plus its `flight_date`
 * (docs/repeat-flights-plan.md). Everything else (bags, visits, tags, trips) points at the row's id, so two dates of
 * SV 1821 never share anything. This file holds the pure rules: reading a date, naming a departure, finding the right one.
 *
 * `flight_date` is the airline's departure date in Riyadh, `YYYY-MM-DD`. It is not the day of the cut-off (a 02:00
 * flight has its cut-off the evening before), and a delay does not change it.
 */
const RIYADH_MS = 3 * 3600e3; // Saudi Arabia is UTC+3 all year
const DAY_MS = 24 * 3600e3;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The Riyadh calendar day of an instant, `YYYY-MM-DD`. @param {string|number|Date} at */
export const riyadhDate = (at) => new Date(new Date(at).getTime() + RIYADH_MS).toISOString().slice(0, 10);

/** The instant of a Riyadh wall-clock time. @param {string} date `YYYY-MM-DD` @param {string} time `HH:mm` */
export const riyadhInstant = (date, time) => new Date(`${date}T${time}:00+03:00`).toISOString();

/** Whole days from one `YYYY-MM-DD` to another. */
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/**
 * A date as typed or imported → `YYYY-MM-DD`; '' when it is not one. Accepts 2026-12-26 and 26 Dec 2026 / 26-Dec-26.
 * 01/02/2027 is refused on purpose: it is 1 February or 2 January depending on who wrote it.
 * @param {any} raw
 */
export function parseFlightDate(raw) {
  const s = String(raw ?? '').trim();
  let y; let m; let d;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const named = /^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{4}|\d{2})$/.exec(s);
  if (iso) [y, m, d] = iso.slice(1).map(Number);
  else if (named) {
    d = Number(named[1]);
    m = MONTHS.findIndex((x) => x.toLowerCase() === named[2].toLowerCase()) + 1;
    y = Number(named[3].length === 2 ? `20${named[3]}` : named[3]);
  } else return '';
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return '';
  return at.toISOString().slice(0, 10);
}

/** `2026-12-26` → `26 Dec`. @param {string|null|undefined} date */
export function shortDate(date) {
  const [, m, d] = String(date || '').split('-').map(Number);
  return m && d ? `${d} ${MONTHS[m - 1]}` : '';
}

/**
 * The name of a departure on every screen and message: "SV 1821 · 26 Dec". '' for no flight, so `|| '—'` keeps working.
 * @param {{ code?: string|null, flight_date?: string|null }|null|undefined} f
 */
export function flightLabel(f) {
  if (!f?.code) return '';
  const day = shortDate(f.flight_date);
  return day ? `${f.code} · ${day}` : f.code;
}

/** What a source (Nusuk, the airline) says about the flight, in the same words. @param {any} rec */
export const sourceFlightLabel = (rec) => flightLabel(rec && { code: rec.flight_code, flight_date: rec.flight_date }) || null;

/** "sv1821" / "SV  1821" → "SV 1821"; anything that is not a flight code → ''. */
export function canonicalFlightCode(raw) {
  const m = String(raw ?? '').toUpperCase().replace(/\s+/g, '').match(/^([A-Z0-9]{2})(\d{1,4})$/);
  return m ? `${m[1]} ${m[2]}` : '';
}
const codeKey = (raw) => canonicalFlightCode(raw) || String(raw ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Do two sources name the same departure? A date only one of them gives never counts as disagreeing. */
export function sameDeparture(a, b) {
  return codeKey(a?.flight_code) === codeKey(b?.flight_code)
    && (!a?.flight_date || !b?.flight_date || a.flight_date === b.flight_date);
}

/** Every departure of a flight number, earliest first (never the pre-v7 rows). */
export function departuresOf(state, code) {
  const key = codeKey(code);
  return (state.flights || []).filter((f) => !f.legacy && codeKey(f.code) === key)
    .sort((a, b) => String(a.flight_date || '').localeCompare(String(b.flight_date || '')) || String(a.id).localeCompare(String(b.id)));
}

/** Can a record that gives no date still mean this departure? Not once it is closed, or its day and its cut-off are both over. */
const stillAhead = (f, now) => f.status !== 'Completed' && (!f.flight_date || f.flight_date >= riyadhDate(now) || new Date(f.cut_off_at || 0).getTime() > new Date(now).getTime());

/**
 * Which departure does "this code, this date" mean?
 *   with a date     the departure of that date (or one Ops moved away from it), nothing else
 *   without a date  the only departure still ahead. Two or more is `ambiguous`: never guessed.
 * @param {any} state @param {{ flight_code?: any, flight_date?: string|null }} ref @param {string|number|Date} now
 * @returns {{ flight: any|null, ambiguous: any[] }}
 */
export function findDeparture(state, ref, now) {
  const all = departuresOf(state, ref?.flight_code);
  if (ref?.flight_date) {
    const flight = all.find((f) => f.flight_date === ref.flight_date) || all.find((f) => (f.former_dates || []).includes(ref.flight_date)) || null;
    return { flight, ambiguous: [] };
  }
  const ahead = all.filter((f) => stillAhead(f, now));
  return ahead.length > 1 ? { flight: null, ambiguous: ahead } : { flight: ahead[0] || null, ambiguous: [] };
}

/** A new departure's id. The date is in it, so two devices adding the same departure write one row, not two. */
export function departureId(state, code, date) {
  const base = `FLT-${canonicalFlightCode(code).replace(' ', '-')}-${date ? date.replace(/-/g, '') : 'TBC'}`;
  let id = base;
  for (let n = 2; (state.flights || []).some((f) => f.id === id); n++) id = `${base}-${n}`;
  return id;
}
