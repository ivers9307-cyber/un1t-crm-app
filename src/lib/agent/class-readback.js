// MIARESULT.1: the class a booking or a cancellation is about, read from the
// booking system by id.
//
// At the Glofox studio book_class and cancel_class_booking answered with the
// class name and time the model had passed in. A result that says "booked:
// SWEAT45, Sun 07:15" read as the system's confirmation, and was the model's
// own words. With a wrong event id the wrong class was booked and the result
// still named the right one (the nightly reviewer: about 30 claims nothing had
// verified). The un1t.online side already reads its class from the mirror
// (prepareUn1tBooking); this is the same for Glofox.
//
// Pure helpers plus one reader that takes its fetch as an argument, so the
// file loads with no Glofox client and no Next runtime.
import { classDayMark, formatClassTime } from './dublin-format'
import { instantToZonedParts } from '@/lib/location-time'

const HOUR_SEC = 3600
const DAY_SEC = 86400
// list_upcoming_classes lists at most seven days; one more so a class at the
// edge of the list is inside the read.
const WIDE_DAYS = 8
const WIDE_LIMIT = 100

const idOf = (row) => {
  const id = row?._id ?? row?.id
  return id == null ? null : String(id)
}
const startOf = (row) => {
  const n = Number(row?.time_start)
  return Number.isFinite(n) && n > 0 ? n : null
}
const nameOf = (...names) => {
  for (const n of names) if (typeof n === 'string' && n.trim()) return n.trim()
  return null
}

/**
 * The class with this id among timetable rows (Glofox /events):
 * `{ name, startSec }`, or null when it is not there or has no usable start.
 * The name is the system's or null, never a default. Pure.
 */
export function classFromEvents(events, eventId) {
  if (eventId == null) return null
  const want = String(eventId)
  for (const e of Array.isArray(events) ? events : []) {
    if (idOf(e) !== want) continue
    const startSec = startOf(e)
    return startSec === null ? null : { name: nameOf(e.name), startSec }
  }
  return null
}

/** The session (timetable id) a member's booking row is for, or null. Pure. */
export const bookingEventId = (b) => {
  const id = b?.model_id ?? b?.event_id
  return id == null ? null : String(id)
}
const isActiveBooking = (b) => {
  const status = typeof b?.status === 'string' ? b.status.toUpperCase() : null
  return !status || status === 'BOOKED'
}

/**
 * The class one of a member's booking rows names (Glofox /bookings): the row
 * with this booking id, else the live row for this event. `{ name, startSec }`
 * or null. Pure.
 */
export function classFromBookings(rows, { bookingId = null, eventId = null } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter((b) => b && typeof b === 'object')
  const row = (bookingId != null && list.find((b) => idOf(b) === String(bookingId)))
    || (eventId != null && list.find((b) => isActiveBooking(b) && bookingEventId(b) === String(eventId)))
    || null
  if (!row) return null
  const startSec = startOf(row)
  return startSec === null ? null : { name: nameOf(row.event_name, row.model_name), startSec }
}

/**
 * Read one class from the Glofox timetable by its id. Glofox has no read of
 * one event, so this reads a window: an hour either side of the start the
 * model relayed, then (when the class is not in it, or no start was relayed)
 * the days the timetable tool lists. A wrong relayed time therefore still
 * finds the class, and suppliedTimeDisagrees can say so.
 *
 * `unreadable` (a failed or thrown read, or no reader) is never "not there":
 * the caller goes on as it did before this existed.
 *
 * @param {Function} fetchUpcomingEvents (creds, { start, end, limit }) => { ok, events }
 * @returns {Promise<{ state: 'found', name: string|null, startSec: number } | { state: 'not_listed' } | { state: 'unreadable' }>}
 */
export async function readGlofoxClass(fetchUpcomingEvents, creds, { eventId, relayedStartMs, nowMs } = {}) {
  if (typeof fetchUpcomingEvents !== 'function') return { state: 'unreadable' }
  const read = async (start, end, limit) => {
    try {
      const res = await fetchUpcomingEvents(creds, { start, end, limit })
      return res?.ok === true ? (Array.isArray(res.events) ? res.events : []) : null
    } catch {
      return null
    }
  }
  const found = (events) => {
    const held = classFromEvents(events, eventId)
    return held ? { state: 'found', ...held } : null
  }
  if (Number.isFinite(relayedStartMs)) {
    const at = Math.floor(relayedStartMs / 1000)
    const narrow = await read(at - HOUR_SEC, at + HOUR_SEC, WIDE_LIMIT)
    const hit = narrow && found(narrow)
    if (hit) return hit
  }
  const from = Math.floor((Number.isFinite(nowMs) ? nowMs : Date.now()) / 1000)
  const wide = await read(from, from + WIDE_DAYS * DAY_SEC, WIDE_LIMIT)
  if (wide === null) return { state: 'unreadable' }
  return found(wide) || { state: 'not_listed' }
}

/**
 * The class fields of a result. Read from the booking system: its name, the
 * studio-clock label of its start and the day mark (MIATIME.1). Not read: the
 * words the model passed, with `read_back: false` so nothing downstream takes
 * them for a confirmation. Pure.
 */
export function classFields(held, { suppliedName = null, suppliedTime = null, zone, nowMs } = {}) {
  if (!held) return { class_name: suppliedName || null, class_time: suppliedTime || null, read_back: false }
  return {
    class_name: held.name || suppliedName || null,
    class_time: formatClassTime(held.startSec, zone),
    ...classDayMark(held.startSec * 1000, nowMs, zone),
  }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MONTH = /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i
const HOUR_MINUTE = /\b(\d{1,2})[:.](\d{2})\b/

/**
 * The day of the month, the month (0 to 11) and the minutes past midnight a
 * label names, or null unless it names all three ("Sun 14 Jun, 07:15", "14
 * June at 7:15"). "tomorrow at 7" is null: it names no date. Pure.
 */
export function parseClassLabel(label) {
  if (typeof label !== 'string') return null
  const dm = label.match(DAY_MONTH)
  const hm = label.match(HOUR_MINUTE)
  if (!dm || !hm) return null
  const day = Number(dm[1])
  const hour = Number(hm[1])
  const minute = Number(hm[2])
  if (day < 1 || day > 31 || hour > 23 || minute > 59) return null
  return { day, month: MONTHS.indexOf(dm[2].toLowerCase()), minutes: hour * 60 + minute }
}

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i

/**
 * Do the model's own words name a different class from the one this id is?
 * True only on a positive disagreement:
 *   - `startsAt` is an instant with an offset and is not this class's start
 *     (to the minute); when it is this class's start the answer is false
 *     whatever the label says;
 *   - else `classTime` names a full date and time (parseClassLabel) and they
 *     are not this class's in the studio's zone.
 * Words that prove nothing ("tomorrow morning", an instant with no offset,
 * nothing at all) are not a disagreement, and neither is a class that was
 * not read. Pure.
 */
export function suppliedTimeDisagrees(held, { startsAt = null, classTime = null } = {}, zone) {
  if (!held) return false
  const heldMs = held.startSec * 1000
  if (typeof startsAt === 'string' && ISO_WITH_OFFSET.test(startsAt.trim())) {
    const givenMs = Date.parse(startsAt.trim())
    if (Number.isFinite(givenMs)) return Math.floor(givenMs / 60000) !== Math.floor(heldMs / 60000)
  }
  const said = parseClassLabel(classTime)
  if (!said) return false
  const at = instantToZonedParts(heldMs, zone)
  return said.day !== at.d || said.month !== at.mo - 1 || said.minutes !== at.minuteOfDay
}
