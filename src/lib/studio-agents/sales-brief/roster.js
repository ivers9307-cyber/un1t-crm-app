// MCPAGENT.3 — the morning sales brief's roster: one studio's classes on one
// local day and who is booked into each, from the CRM's own tables
// (class_occurrences and class_bookings; Glofox fills them for a Glofox
// studio, the un1t.online sync for a un1t.online one). No live platform call.
//
// The roster is the one read the brief cannot go out without: a failed read
// throws, never an empty day read out as "nobody is booked".
//
// What a booking is here: a row that is not cancelled and not on the waitlist.
// A booking with no contact (a guest, an unmatched member) is counted in
// `booked` and left off `bookings`: there is nobody to read facts about.

import { addDaysISO, timeLabelIn, zonedWallClockToInstant } from '@/lib/location-time'

/** PostgREST returns at most 1,000 rows a select: every read pages. */
const PAGE = 1000
/** Event ids per .in(): keeps the request line short. */
const KEY_CHUNK = 100
/** Contact ids per .in(), as the card signals chunk them. */
const CONTACT_CHUNK = 200

const CANCELLED = new Set(['CANCELLED', 'CANCELED', 'LATE_CANCELLED', 'LATE_CANCELED'])
// The same spellings get_classes counts as the waitlist (Glofox says WAITING).
const WAITLISTED = new Set(['WAITING', 'WAITLIST', 'WAITLISTED', 'WAIT_LIST'])
const upper = (v) => String(v ?? '').trim().toUpperCase()

/**
 * Is this class_bookings status a held place: not cancelled, not waitlisted?
 * A row with no status counts as booked, as get_classes and the roster
 * readers treat it. Pure.
 */
export function isLiveBookingStatus(status) {
  const s = upper(status)
  return !CANCELLED.has(s) && !WAITLISTED.has(s)
}

/** The instants of local midnight at the start of `day` and of the day after, as ISO strings. */
function localDayWindow(day, zone) {
  const notADate = () => new TypeError(`sales brief roster: "${day}" is not a real date`)
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw notADate()
  const fromMs = zonedWallClockToInstant(day, '00:00', zone)
  if (fromMs == null) throw notADate()
  const toMs = zonedWallClockToInstant(addDaysISO(day, 1), '00:00', zone)
  if (toMs == null) throw notADate()
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() }
}

async function pageAll(build, what) {
  const rows = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await build().range(offset, offset + PAGE - 1)
    if (error) throw new Error(`Failed to load ${what}: ${error.message || error}`)
    rows.push(...(data || []))
    if (!data || data.length < PAGE) return rows
  }
}

/**
 * The studio's classes that start in [from, to), in start order, each with the
 * people booked into it. `attended` on a booking is the row's own flag;
 * `recorded` says somebody in the class is marked attended, so a person who is
 * not was absent and not merely unmarked.
 */
async function readClassesBetween(db, { studio, from, to, zone }) {
  const occurrences = await pageAll(() => db.from('class_occurrences')
    .select('id, glofox_event_id, name, starts_at')
    .eq('location_id', studio.id)
    // The sync stamps cancelled_at on a class that left the platform's timetable.
    .is('cancelled_at', null)
    .gte('starts_at', from)
    .lt('starts_at', to)
    .order('starts_at', { ascending: true })
    .order('id'), 'the classes')
  return withBookings(db, { studio, occurrences, zone })
}

async function withBookings(db, { studio, occurrences, zone }) {
  const eventIds = [...new Set(occurrences.map((c) => c.glofox_event_id).filter(Boolean))]
  const byEvent = new Map()
  for (let i = 0; i < eventIds.length; i += KEY_CHUNK) {
    const chunk = eventIds.slice(i, i + KEY_CHUNK)
    const rows = await pageAll(() => db.from('class_bookings')
      .select('id, glofox_event_id, contact_id, status, attended, raw_source:raw->un1t->>source')
      .eq('location_id', studio.id)
      .in('glofox_event_id', chunk)
      .order('id'), 'class bookings')
    for (const row of rows) {
      if (!byEvent.has(row.glofox_event_id)) byEvent.set(row.glofox_event_id, [])
      byEvent.get(row.glofox_event_id).push(row)
    }
  }

  return occurrences.map((c) => {
    const live = (byEvent.get(c.glofox_event_id) || []).filter((b) => isLiveBookingStatus(b.status))
    const seen = new Map()
    for (const b of live) {
      if (!b.contact_id) continue
      const prev = seen.get(b.contact_id)
      // Two rows for one person in one class: attended on either counts.
      if (prev) prev.attended = prev.attended || b.attended === true
      else seen.set(b.contact_id, { contact_id: b.contact_id, raw_source: b.raw_source ?? null, attended: b.attended === true })
    }
    return {
      id: c.id,
      event_id: c.glofox_event_id ?? null,
      name: c.name ?? null,
      starts_at: c.starts_at,
      time_label: timeLabelIn(c.starts_at, zone),
      booked: live.length,
      recorded: live.some((b) => b.attended === true),
      bookings: [...seen.values()],
    }
  })
}

/**
 * The studio's classes on its local day `today`, in start order, each with the
 * people booked into it.
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string }, today: string, zone: string }} args `today` is 'YYYY-MM-DD' on the studio's calendar
 * @returns {Promise<Array<{ id: string, event_id: string | null, name: string | null, starts_at: string,
 *   time_label: string, booked: number, recorded: boolean,
 *   bookings: Array<{ contact_id: string, raw_source: string | null, attended: boolean }> }>>}
 *   `raw_source` is the booking's own source on its platform (un1t.online: 'direct', 'classpass', 'wellhub', ...);
 *   null on a Glofox row. A person appears once per class.
 * @throws when the classes or the bookings cannot be read
 */
export async function readTodaysRoster(db, { studio, today, zone }) {
  if (!studio?.id) throw new TypeError('sales brief roster: a studio is required')
  const { from, to } = localDayWindow(today, zone)
  return readClassesBetween(db, { studio, from, to, zone })
}

/**
 * SALESBRIEF.2 — the studio's classes on the `days` local days before `today`
 * (today itself left out), in start order, in the shape of readTodaysRoster.
 * For "Chase today": who was booked in lately and is not booked in now.
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string }, today: string, zone: string, days: number }} args
 * @throws when the classes or the bookings cannot be read
 */
export async function readRecentRoster(db, { studio, today, zone, days }) {
  if (!studio?.id) throw new TypeError('sales brief roster: a studio is required')
  if (!Number.isInteger(days) || days < 1) throw new TypeError('sales brief roster: days must be a whole number of 1 or more')
  const { from: to } = localDayWindow(today, zone)
  const { from } = localDayWindow(addDaysISO(today, -days), zone)
  return readClassesBetween(db, { studio, from, to, zone })
}

/**
 * SALESBRIEF.2 — the named classes at this studio that have started, with
 * their bookings, in the shape of readTodaysRoster. For the last brief's
 * outcomes: who came to the class they were flagged in. A class id that is
 * not this studio's, or a class that has not started, is not in the answer.
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string }, classIds: string[], zone: string, nowMs: number }} args
 * @throws when the classes or the bookings cannot be read
 */
export async function readClassesById(db, { studio, classIds, zone, nowMs }) {
  if (!studio?.id) throw new TypeError('sales brief roster: a studio is required')
  const ids = [...new Set((classIds || []).filter(Boolean))]
  const occurrences = []
  for (let i = 0; i < ids.length; i += KEY_CHUNK) {
    const chunk = ids.slice(i, i + KEY_CHUNK)
    occurrences.push(...await pageAll(() => db.from('class_occurrences')
      .select('id, glofox_event_id, name, starts_at')
      .eq('location_id', studio.id)
      .in('id', chunk)
      .lt('starts_at', new Date(nowMs).toISOString())
      .order('starts_at', { ascending: true })
      .order('id'), 'the classes of the last brief'))
  }
  return withBookings(db, { studio, occurrences, zone })
}

/**
 * Who, of these people, holds a place in a class at this studio that starts
 * after the local day `today`: a booking that is not cancelled and not on the
 * waitlist, on either platform.
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string }, contactIds: string[], today: string, zone: string }} args
 * @returns {Promise<Map<string, number>>} how many such classes, by contact id; a person with none is not in the map
 * @throws when the read fails: the caller then knows nothing about anyone
 */
export async function readLaterBookings(db, { studio, contactIds, today, zone }) {
  if (!studio?.id) throw new TypeError('sales brief roster: a studio is required')
  const { to } = localDayWindow(today, zone)
  const ids = [...new Set((contactIds || []).filter(Boolean))]
  const found = new Map()
  for (let i = 0; i < ids.length; i += CONTACT_CHUNK) {
    const chunk = ids.slice(i, i + CONTACT_CHUNK)
    const rows = await pageAll(() => db.from('class_bookings')
      .select('id, contact_id, glofox_event_id, status')
      .eq('location_id', studio.id)
      .in('contact_id', chunk)
      .gte('starts_at', to)
      .order('id'), 'later class bookings')
    const classes = new Map()
    for (const row of rows) {
      if (!row.contact_id || !isLiveBookingStatus(row.status)) continue
      if (!classes.has(row.contact_id)) classes.set(row.contact_id, new Set())
      // Two rows for one class count once; a row with no event id counts as its own class.
      classes.get(row.contact_id).add(row.glofox_event_id ?? `row:${row.id}`)
    }
    for (const [contactId, events] of classes) found.set(contactId, events.size)
  }
  return found
}
