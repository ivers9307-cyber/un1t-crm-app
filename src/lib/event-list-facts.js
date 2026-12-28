// EVENTSLIST.1 — one event as the staff events list shows it, for the web page
// (/events) and the phone (GET /api/events). Everything here needs a clock, a
// studio zone or the registrations, so it is worked out on the server; the
// layout itself is shared/event-list.js.
import { isRaceKind } from '@shared/events'
import { bookingWindow } from '@/lib/event-booking-window'
import { eventToday, eventZone } from '@/lib/event-day'
import { computeSignupCounts, formatSignupSummary, loadForMode, spotsLeft, sumWaveCapacity } from '@/lib/event-signups'
import { eventIsPublic } from '@/lib/host-events'
import { formatRecordDay } from '@/lib/record-time'
import { ACTIVE_WAITLIST_STATUSES } from '@/lib/event-waitlist'
import { logWarn } from '@/lib/log'

/** The columns shapeEventForList reads. Both events lists select exactly this. */
export const EVENT_LIST_COLUMNS = `
  id, name, slug, race_date, start_time, capacity, capacity_mode, allowed_team_sizes,
  active, status, kind, shared, location_id, charity_enabled, registration_opens_at, registration_closes_at,
  locations:location_id ( id, timezone ),
  host:event_hosts!host_id ( id, name, organization_id ),
  waves:race_waves ( id, capacity, start_time ),
  registrations:race_registrations ( id, status, wave_id, looking_for_team, team:teams ( size ) )
`

// Full only when EVERY session is full: one full wave with room in the next is
// still on sale, whatever the totals say.
function isFull(event) {
  const regs = event.registrations || []
  const waves = event.waves || []
  if (waves.length > 1) {
    return waves.every((w) => spotsLeft(w.capacity, regs.filter((r) => r.wave_id === w.id), event.capacity_mode) === 0)
  }
  return spotsLeft(waves.length ? waves[0].capacity : event.capacity, regs, event.capacity_mode) === 0
}

/**
 * Where an event stands with the public: { label, tone }, or null for an event
 * that ran (nothing left to say). Tones are the Tag part's own.
 */
export function eventSale(event, { now = Date.now(), isPast = false } = {}) {
  if (!eventIsPublic(event)) {
    if (event.status === 'pending_review') return { label: 'Waiting for review', tone: 'apricot' }
    if (event.status === 'rejected') return { label: 'Not approved', tone: 'rose' }
    return { label: event.status === 'draft' ? 'Draft' : 'Off sale', tone: 'neutral' }
  }
  if (isPast) return null
  const { state, opensAtMs } = bookingWindow(event, { now })
  if (state === 'not_yet_open') {
    return { label: `Opens ${formatRecordDay(new Date(opensAtMs), eventZone(event), { day: 'numeric', month: 'short' })}`, tone: 'neutral' }
  }
  if (state === 'closed') return { label: 'Booking closed', tone: 'neutral' }
  return isFull(event) ? { label: 'Full', tone: 'apricot' } : { label: 'On sale', tone: 'mint' }
}

const dayNumber = (ymd) => Date.parse(`${ymd}T00:00:00Z`) / 86_400_000

/**
 * @param {object} event  a race_events row read with EVENT_LIST_COLUMNS
 * @param {{ now?: number, waiting?: Map<string, number> }} [opts]
 */
export function shapeEventForList(event, { now = Date.now(), waiting } = {}) {
  const isRace = isRaceKind(event.kind)
  const capacity = sumWaveCapacity(event.waves) ?? event.capacity ?? null
  const byPeople = event.capacity_mode === 'people'
  const sizes = event.allowed_team_sizes || []
  const solo = sizes.length > 0 && sizes.every((n) => n === 1)
  const today = eventToday(event, now)
  const isPast = Boolean(event.race_date) && event.race_date < today
  return {
    id: event.id,
    name: event.name,
    slug: event.slug,
    kind: event.kind || 'race',
    race_date: event.race_date,
    start_time: event.start_time,
    active: event.active,
    shared: event.shared,
    hosted_by: event.host?.name || null,
    // Phones on an older version still draw this line.
    signup_summary: formatSignupSummary(event.registrations, { isRace, capacity, mode: event.capacity_mode }),
    is_public: eventIsPublic(event),
    days_away: event.race_date && !isPast ? dayNumber(event.race_date) - dayNumber(today) : null,
    taken: loadForMode(event.registrations, event.capacity_mode),
    capacity,
    // What the limit counts: heads, teams, or bookings that can hold several people.
    unit: byPeople || (!isRace && solo) ? 'places' : isRace ? 'teams' : 'bookings',
    people: computeSignupCounts(event.registrations).people,
    sale: eventSale(event, { now, isPast }),
    waiting: waiting?.get(event.id) || 0,
  }
}

const ID_CHUNK = 100

/**
 * How many are on each event's waiting list: Map of event id → entries. A
 * failed read is an empty answer: the list shows no waiting line, never a zero.
 */
export async function loadWaitingCounts(db, eventIds) {
  const counts = new Map()
  for (let i = 0; i < eventIds.length; i += ID_CHUNK) {
    const { data, error } = await db
      .from('event_waitlist')
      .select('race_event_id')
      .in('race_event_id', eventIds.slice(i, i + ID_CHUNK))
      .in('status', ACTIVE_WAITLIST_STATUSES)
      .order('id')
      .range(0, 999)
    if (error) {
      logWarn('events-list', 'waiting list read failed; no waiting counts shown', { err: error })
      return new Map()
    }
    for (const row of data || []) counts.set(row.race_event_id, (counts.get(row.race_event_id) || 0) + 1)
  }
  return counts
}
