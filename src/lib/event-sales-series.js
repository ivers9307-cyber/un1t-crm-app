// HOSTTOOLS.1 — bookings over time for ONE event: how many bookings, and how
// many people, came in on each day, and the running total. For the host
// Insights tab and the staff Teams page (EventSalesChart).
//
// What is counted: entries that STAND today (BOOKED_STATUSES, the same rule as
// the Signups card in event-stats.js: confirmed, or a no-show after the day),
// on the day they were made (race_registrations.registered_at). A cancelled
// entry is on no day, so the last running total always equals the card's
// "People booked". An entry added by hand counts on the day it was added.
// Counts only: no money, no names.
//
// A day is the STUDIO's calendar day (the event's location zone, through the
// zone helpers): a booking at 23:30 in Dublin is that Dublin day whatever the
// server's clock says, and a day the clocks change is still one day.
//
// The days run from the first booking to the event's day, stopping at today
// while the event is still ahead (a day that has not happened is not a day
// with no bookings), and reaching past the event's day only as far as the last
// booking (someone added at the door the morning after).
//
// The read is paged past the 1,000-row cap with a unique last sort key; a
// failed read, or more rows than MAX_PAGES pages, is { ok: false }: the chart
// says "unavailable" and never draws a part of the picture as the whole.

import { dateKeyIn, todayStrIn, addDaysISO } from '@/lib/location-time'
import { eventZone } from '@/lib/event-day'
import { entryHeadcount } from '@/lib/registration-entry'
import { BOOKED_STATUSES } from '@/lib/event-stats'

const PAGE_SIZE = 1000
const MAX_PAGES = 10
// A guard, not a rule: an event that has been taking bookings for longer than
// this draws its last MAX_DAYS days (the totals still count everything).
export const MAX_DAYS = 400

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s)

/**
 * @param {Array<{ status: string, registered_at: string, teams?: object|null }>} rows
 * @param {{ zone: string, eventDate?: string|null, today: string }} opts
 *   zone: the studio's IANA zone; eventDate: race_events.race_date; today: 'YYYY-MM-DD' at the studio
 * @returns {{ total_bookings: number, total_people: number, first_day: string|null, last_day: string|null,
 *   event_day: string|null, busiest: { day: string, people: number, bookings: number }|null, clipped: boolean,
 *   days: Array<{ day: string, bookings: number, people: number, total_bookings: number, total_people: number }> }}
 */
export function buildSalesSeries(rows, { zone, eventDate = null, today }) {
  const byDay = new Map()
  let lastBooked = null
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!BOOKED_STATUSES.has(r?.status)) continue
    const at = Date.parse(r.registered_at)
    if (!Number.isFinite(at)) continue
    const day = dateKeyIn(at, zone)
    const cell = byDay.get(day) || { bookings: 0, people: 0 }
    cell.bookings += 1
    cell.people += entryHeadcount(r)
    byDay.set(day, cell)
    if (!lastBooked || day > lastBooked) lastBooked = day
  }
  const eventDay = isDay(eventDate) ? eventDate.slice(0, 10) : null
  const empty = { total_bookings: 0, total_people: 0, first_day: null, last_day: null, event_day: eventDay, busiest: null, clipped: false, days: [] }
  if (byDay.size === 0) return empty

  const firstDay = [...byDay.keys()].sort()[0]
  // To the event's day, but never into days that have not happened; and at
  // least as far as the last booking.
  let lastDay = eventDay && eventDay < today ? eventDay : today
  if (lastBooked > lastDay) lastDay = lastBooked
  if (lastDay < firstDay) lastDay = firstDay

  const days = []
  let totalBookings = 0
  let totalPeople = 0
  let busiest = null
  for (let day = firstDay; day <= lastDay; day = addDaysISO(day, 1)) {
    const cell = byDay.get(day) || { bookings: 0, people: 0 }
    totalBookings += cell.bookings
    totalPeople += cell.people
    if (cell.people > 0 && (!busiest || cell.people > busiest.people)) busiest = { day, people: cell.people, bookings: cell.bookings }
    days.push({ day, bookings: cell.bookings, people: cell.people, total_bookings: totalBookings, total_people: totalPeople })
  }
  const clipped = days.length > MAX_DAYS
  return {
    total_bookings: totalBookings,
    total_people: totalPeople,
    first_day: firstDay,
    last_day: lastDay,
    event_day: eventDay,
    busiest,
    clipped,
    days: clipped ? days.slice(days.length - MAX_DAYS) : days,
  }
}

/**
 * Read one event's entries and build its series. The CALLER has already
 * decided the reader may see this event (the host's own; staff with `races` at
 * its studio).
 * @param {object} db  service-role client
 * @param {string} eventId
 * @param {{ nowMs?: number }} [opts]
 * @returns {Promise<{ ok: true, series: ReturnType<typeof buildSalesSeries> } | { ok: false, reason: 'read_failed'|'capped'|'not_found', error?: object }>}
 */
export async function loadEventSalesSeries(db, eventId, { nowMs = Date.now() } = {}) {
  const { data: event, error: eventErr } = await db
    .from('race_events')
    .select('id, race_date, locations:location_id ( id, timezone )')
    .eq('id', eventId)
    .maybeSingle()
  if (eventErr) return { ok: false, reason: 'read_failed', error: eventErr }
  if (!event) return { ok: false, reason: 'not_found' }
  const zone = eventZone(event)

  const rows = []
  for (let page = 0; ; page += 1) {
    if (page >= MAX_PAGES) return { ok: false, reason: 'capped' }
    const from = page * PAGE_SIZE
    const { data, error } = await db
      .from('race_registrations')
      .select('id, status, registered_at, teams:team_id ( size, team_members ( id ) )')
      .eq('race_event_id', eventId)
      .order('registered_at', { ascending: true })
      .order('id', { ascending: true }) // a unique last key: a page boundary cannot skip or repeat an entry
      .range(from, from + PAGE_SIZE - 1)
    if (error) return { ok: false, reason: 'read_failed', error }
    const batch = Array.isArray(data) ? data : []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) break
  }
  return { ok: true, series: buildSalesSeries(rows, { zone, eventDate: event.race_date, today: todayStrIn(zone, nowMs) }) }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "5 Jun" for a 'YYYY-MM-DD' calendar day. A calendar day has no zone, so this
 * reads the digits and never builds a Date: the server and the browser print
 * the same text whatever their clocks.
 */
export function shortDayLabel(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''))
  if (!m) return ''
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] || ''}`.trim()
}
