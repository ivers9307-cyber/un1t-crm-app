// BOOKWINDOW.1 — the one place an event's booking window is decided.
//
// Two columns hold what a person typed: registration_opens_at and
// registration_closes_at. Either may be empty, and empty has a meaning:
//
//   - no opening time  → booking is open from the moment the event exists
//   - no closing time  → booking shuts when the event starts: its date at the
//     time of its LAST session, on the studio's clock
//
// The default close is worked out here on every read and never saved, so
// moving an event's date or time moves its close with it. A saved close is a
// person's choice and wins, earlier or later than the start.
//
// Before this, an empty closing time meant "never": a past event with no
// closing time still took paid entries, and each reader compared the two
// columns for itself. Every reader now asks this file.
//
// Pure, and safe in a client component: it imports only shared/zoned-time.
import { zonedWallClockToInstant, dayStartMsIn, addDaysISO, resolveZone } from '@shared/zoned-time'

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)/

function parseInstant(value) {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

// The studio clock an event is read on: the caller's, else the row's own
// `locations ( timezone )` embed, else the platform default (resolveZone).
function zoneFor(event, zone) {
  return resolveZone(zone ?? event?.locations?.timezone)
}

/**
 * When the event starts, as UTC ms: its date at its LAST session's start time
 * (one that starts later is still bookable while an earlier one runs). With no
 * session time, the event's own start_time; with no time at all, the end of
 * the event day, so a row read without its sessions closes late, never early.
 * null for an event with no date (a lead-gen page).
 * @param {{ race_date?: string|null, start_time?: string|null, waves?: Array<{start_time?: string|null}>, race_waves?: Array<{start_time?: string|null}>, locations?: { timezone?: string|null }|null }|null|undefined} event
 * @param {string} [zone] the event's studio zone
 * @returns {number|null}
 */
export function eventStartMs(event, zone) {
  const date = event?.race_date ? String(event.race_date) : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const tz = zoneFor(event, zone)
  const sessions = Array.isArray(event.waves) ? event.waves : Array.isArray(event.race_waves) ? event.race_waves : []
  const times = sessions
    .map((w) => (w?.start_time == null ? '' : String(w.start_time)))
    .filter((t) => TIME_RE.test(t))
    .sort()
  const own = event.start_time == null ? '' : String(event.start_time)
  const time = times.length ? times[times.length - 1] : TIME_RE.test(own) ? own : null
  if (time) {
    const ms = zonedWallClockToInstant(date, time, tz)
    if (ms != null) return ms
  }
  const endOfDay = dayStartMsIn(addDaysISO(date, 1), tz)
  return Number.isFinite(endOfDay) ? endOfDay : null
}

/**
 * When booking shuts, as UTC ms: the saved closing time, else the event's
 * start. null only for an event with neither (it never closes).
 */
export function bookingClosesAtMs(event, zone) {
  return parseInstant(event?.registration_closes_at) ?? eventStartMs(event, zone)
}

/**
 * The booking window right now.
 * @returns {{ state: 'open'|'not_yet_open'|'closed', opensAtMs: number|null, closesAtMs: number|null, closesIsDefault: boolean }}
 */
export function bookingWindow(event, { now = Date.now(), zone } = {}) {
  const opensAtMs = parseInstant(event?.registration_opens_at)
  const saved = parseInstant(event?.registration_closes_at)
  const closesAtMs = saved ?? eventStartMs(event, zone)
  let state = 'open'
  if (opensAtMs != null && now < opensAtMs) state = 'not_yet_open'
  else if (closesAtMs != null && now > closesAtMs) state = 'closed'
  return { state, opensAtMs, closesAtMs, closesIsDefault: saved == null }
}

/** Has booking shut? (Not-yet-open is not closed.) */
export function bookingIsClosed(event, opts = {}) {
  return bookingWindow(event, opts).state === 'closed'
}

/** Is booking open right now? */
export function bookingIsOpen(event, opts = {}) {
  return bookingWindow(event, opts).state === 'open'
}
