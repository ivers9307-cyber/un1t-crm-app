// @ts-check
// Attendance facts for one member on one studio day, worked out from their
// class bookings. Pure functions, except loadBookings, which reads the table.
//
// A count that the booking history cannot answer is null and its name is in
// `unknown`: "we could not tell" is never recorded as zero.
import { selectAll } from '@/lib/select-all'
import { addDaysIn, dateKeyIn, dayStartMsIn } from '@/lib/location-time'

/** First studio day each platform's bookings are trusted from. */
export const BOOKING_HISTORY_START = Object.freeze({ glofox: '2026-06-16', un1t_online: '2026-09-28' })
/** Glofox no-shows are only reliable from this studio day. */
export const GLOFOX_NOSHOW_CLEAN_FROM = '2026-09-01'
export const ATTENDANCE_COUNTS = Object.freeze(['attended_7d', 'attended_30d', 'attended_prev_30d', 'attended_90d'])

const UNKNOWN_ORDER = [...ATTENDANCE_COUNTS, 'noshow_30d', 'next_booking_on']
const COUNTER_FRESH_MS = 48 * 3600 * 1000
const CROSS_CHECK_GAP = 2
/** Contact ids a class_bookings read asks for at once. */
export const BOOKING_CONTACT_CHUNK = 50
/** Rows one chunk may return; a chunk that reaches it fails the read rather than come back short. */
export const BOOKING_ROW_CAP = 50000

/** @typedef {{ starts_at: string, status: string, attended: boolean }} BookingRow */

/** @param {unknown} status */
const norm = (status) => String(status ?? '').toUpperCase()

/**
 * @param {BookingRow[]} bookings  one person's, at one studio
 * @param {{ day: string, zone: string, platform: 'glofox' | 'un1t_online' | string, upcomingKnown?: boolean }} opts
 */
export function attendanceFacts(bookings, { day, zone, platform, upcomingKnown = true }) {
  const dayStartMs = dayStartMsIn(day, zone)
  const historyStart = /** @type {Record<string, string>} */ (BOOKING_HISTORY_START)[platform]
  /** @type {Set<string>} */
  const unknown = new Set()

  // A window of `n` whole studio days ending at the start of `day`, offset `back` days further.
  /** @param {number} fromDays @param {number} toDays @param {string} name */
  const windowCount = (fromDays, toDays, name) => {
    const startDay = addDaysIn(day, -fromDays, zone)
    if (historyStart && startDay < historyStart) {
      unknown.add(name)
      return null
    }
    const lo = dayStartMsIn(startDay, zone)
    const hi = toDays === 0 ? dayStartMs : dayStartMsIn(addDaysIn(day, -toDays, zone), zone)
    let n = 0
    for (const b of bookings) {
      if (b.attended !== true) continue
      const t = Date.parse(b.starts_at)
      if (t >= lo && t < hi) n += 1
    }
    return n
  }

  const attended7 = windowCount(7, 0, 'attended_7d')
  const attended30 = windowCount(30, 0, 'attended_30d')
  const attendedPrev30 = windowCount(60, 30, 'attended_prev_30d')
  const attended90 = windowCount(90, 0, 'attended_90d')

  // No-shows over the 30 days before `day`.
  const noshowStartDay = addDaysIn(day, -30, zone)
  const noshowKnown =
    !(historyStart && noshowStartDay < historyStart) &&
    !(platform === 'glofox' && noshowStartDay < GLOFOX_NOSHOW_CLEAN_FROM)
  /** @type {number | null} */
  let noshow = null
  if (noshowKnown) {
    const lo = dayStartMsIn(noshowStartDay, zone)
    noshow = 0
    for (const b of bookings) {
      const t = Date.parse(b.starts_at)
      if (!(t >= lo && t < dayStartMs) || b.attended === true) continue
      const status = norm(b.status)
      if (platform === 'un1t_online' ? status === 'NO_SHOW' : status === 'BOOKED') noshow += 1
    }
  } else {
    unknown.add('noshow_30d')
  }

  let lastAttendedMs = -Infinity
  let nextBookingMs = Infinity
  for (const b of bookings) {
    const t = Date.parse(b.starts_at)
    if (!Number.isFinite(t)) continue
    if (b.attended === true && t < dayStartMs && t > lastAttendedMs) lastAttendedMs = t
    if (norm(b.status) === 'BOOKED' && t >= dayStartMs && t < nextBookingMs) nextBookingMs = t
  }

  /** @type {string | null} */
  let nextBookingOn = null
  if (!upcomingKnown) unknown.add('next_booking_on')
  else if (Number.isFinite(nextBookingMs)) nextBookingOn = dateKeyIn(nextBookingMs, zone)

  return {
    last_attended_on: Number.isFinite(lastAttendedMs) ? dateKeyIn(lastAttendedMs, zone) : null,
    attended_7d: attended7,
    attended_30d: attended30,
    attended_prev_30d: attendedPrev30,
    attended_90d: attended90,
    noshow_30d: noshow,
    next_booking_on: nextBookingOn,
    unknown: UNKNOWN_ORDER.filter((n) => unknown.has(n)),
  }
}

/**
 * Nulls the four attended counts (and names them in unknown) when a fresh platform
 * counter disagrees with our own 30 day count by 2 or more. Never mutates `facts`.
 * @template {{ unknown: string[] }} F
 * @param {F} facts
 * @param {{ ownAttended30d: number | null, platformAttended30d: number | null, platformCounterAt: string | null, dayStartMs: number }} check
 * @returns {F}
 */
export function crossCheck(facts, { ownAttended30d, platformAttended30d, platformCounterAt, dayStartMs }) {
  if (typeof platformAttended30d !== 'number' || typeof ownAttended30d !== 'number' || !platformCounterAt) return facts
  const counterMs = Date.parse(platformCounterAt)
  if (!Number.isFinite(counterMs)) return facts
  // The record runs at 04:37 for the studio day that has just begun, and the platform
  // counters are refreshed after midnight (04:00 Glofox, every 15 minutes un1t.online), so
  // a stamp after the day began is the normal case. No class runs between midnight and the
  // run, so such a counter covers the same classes; compare within 48 hours on either side.
  if (Math.abs(dayStartMs - counterMs) > COUNTER_FRESH_MS) return facts
  if (Math.abs(platformAttended30d - ownAttended30d) < CROSS_CHECK_GAP) return facts

  const unknown = [...facts.unknown]
  for (const name of ATTENDANCE_COUNTS) if (!unknown.includes(name)) unknown.push(name)
  return { ...facts, attended_7d: null, attended_30d: null, attended_prev_30d: null, attended_90d: null, unknown }
}

/**
 * class_bookings rows for these contacts at the studio, from 365 days before `day` to 60 days after.
 * No contacts is an empty Map, whatever the day. Throws as loadBookingsBetween does.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string[]} contactIds
 * @param {{ day: string, zone: string }} when
 * @param {{ contactChunk: number, rowCap: number }} [limits]  for tests only; no caller passes it
 * @returns {Promise<Map<string, BookingRow[]>>}
 */
export async function loadBookings(db, locationId, contactIds, { day, zone }, limits) {
  if (!contactIds || contactIds.length === 0) return new Map()
  const fromIso = new Date(dayStartMsIn(addDaysIn(day, -365, zone), zone)).toISOString()
  const toIso = new Date(dayStartMsIn(addDaysIn(day, 60, zone), zone)).toISOString()
  return loadBookingsBetween(db, locationId, contactIds, { fromIso, toIso }, limits)
}

/**
 * class_bookings rows for these contacts at the studio that start in [fromIso, toIso).
 * Throws on a failed read, and when a chunk of contacts reaches its row cap, so the day fails
 * instead of counting from a short read.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string[]} contactIds
 * @param {{ fromIso: string, toIso: string }} window
 * @param {{ contactChunk: number, rowCap: number }} [limits]  for tests only; no caller passes it
 * @returns {Promise<Map<string, BookingRow[]>>}
 */
export async function loadBookingsBetween(db, locationId, contactIds, { fromIso, toIso }, limits = { contactChunk: BOOKING_CONTACT_CHUNK, rowCap: BOOKING_ROW_CAP }) {
  /** @type {Map<string, BookingRow[]>} */
  const byContact = new Map()
  if (!contactIds || contactIds.length === 0) return byContact

  // selectAll throws on a failed page and stops quietly at its cap, so a chunk that reaches
  // the cap is thrown here: a partial map is never returned.
  /** @type {any[]} */
  const rows = []
  for (let i = 0; i < contactIds.length; i += limits.contactChunk) {
    const keys = contactIds.slice(i, i + limits.contactChunk)
    const chunk = await selectAll((from, to) =>
      db
        .from('class_bookings')
        .select('contact_id, starts_at, status, attended')
        .eq('location_id', locationId)
        .in('contact_id', keys)
        .gte('starts_at', fromIso)
        .lt('starts_at', toIso)
        .order('id')
        .range(from, to),
      { hardCap: limits.rowCap },
    )
    if (chunk.length >= limits.rowCap) throw new Error('class_bookings read hit its row cap')
    rows.push(...chunk)
  }

  for (const r of rows) {
    if (!r.contact_id || !r.starts_at) continue
    const list = byContact.get(r.contact_id) ?? []
    list.push({ starts_at: r.starts_at, status: r.status ?? '', attended: r.attended })
    byContact.set(r.contact_id, list)
  }
  return byContact
}
