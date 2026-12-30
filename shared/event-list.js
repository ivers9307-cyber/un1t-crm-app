// EVENTSLIST.1 — how the staff events list is laid out, for the web page and
// the phone screen alike: what is next, the months, the filters and the words
// for how full an event is. Pure: no DB, no clock, no zone maths. Everything
// that needs a clock or a studio zone (sale, days_away) is worked out on the
// server by src/lib/event-list-facts.js and arrives on the row.
import { EVENT_KINDS, eventKindLabel } from './events'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** Event kinds and "Run by" both start on this value. */
export const ALL = 'all'
/** The "Run by" value for the studio's own events. */
export const OWN = 'studio'

const kindOf = (e) => (EVENT_KINDS.includes(e?.kind) ? e.kind : 'race')

/** 'YYYY-MM-DD' → { key: '2027-01', label: 'January 2027' }; no date → the undated group. */
export function eventMonth(raceDate) {
  const m = /^(\d{4})-(\d{2})/.exec(String(raceDate || ''))
  const name = m && MONTHS[Number(m[2]) - 1]
  return name ? { key: `${m[1]}-${m[2]}`, label: `${name} ${m[1]}` } : { key: 'undated', label: 'No set date' }
}

/**
 * Events in month groups, in the order given, the undated group always last.
 * Two events on one day go by start time.
 */
export function groupEventsByMonth(events) {
  const groups = new Map()
  for (const e of Array.isArray(events) ? events : []) {
    const { key, label } = eventMonth(e?.race_date)
    if (!groups.has(key)) groups.set(key, { key, label, events: [] })
    groups.get(key).events.push(e)
  }
  const out = [...groups.values()].filter((g) => g.key !== 'undated')
  if (groups.has('undated')) out.push(groups.get('undated'))
  for (const g of out) {
    g.events = g.events
      .map((e, i) => ({ e, i }))
      .sort((a, b) => (a.e.race_date === b.e.race_date
        ? String(a.e.start_time || '').localeCompare(String(b.e.start_time || '')) || a.i - b.i
        : a.i - b.i))
      .map(({ e }) => e)
  }
  return out
}

/**
 * The one event to lead with: the soonest dated one the public can see. A
 * draft or an event off sale is never "next". `rest` is everything else.
 */
export function splitNextEvent(upcoming) {
  const list = Array.isArray(upcoming) ? upcoming : []
  const next = list
    .filter((e) => e?.race_date && e.is_public)
    .reduce((best, e) => {
      const key = `${e.race_date} ${e.start_time || ''}`
      return !best || key < best.key ? { e, key } : best
    }, null)?.e || null
  return { next, rest: next ? list.filter((e) => e !== next) : list }
}

/** The kinds in a list, in the app's own order: [{ value, label }]. */
export function eventKindOptions(events) {
  const present = new Set((events || []).map(kindOf))
  return EVENT_KINDS.filter((k) => present.has(k)).map((k) => ({ value: k, label: eventKindLabel(k) }))
}

/** The hosts in a list, by name. Empty when every event is the studio's own. */
export function eventHostOptions(events) {
  return [...new Set((events || []).map((e) => e?.hosted_by).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

/** Search looks in the event's name, its host and its link. */
export function filterEvents(events, { query = '', kind = ALL, host = ALL } = {}) {
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean)
  return (events || []).filter((e) => {
    if (kind !== ALL && kindOf(e) !== kind) return false
    if (host === OWN && e.hosted_by) return false
    if (host !== ALL && host !== OWN && e.hosted_by !== host) return false
    const text = `${e.name || ''} ${e.hosted_by || ''} ${e.slug || ''}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

/** 'Next, today' / 'Next, tomorrow' / 'Next, in 12 days'. */
export function nextEventLabel(daysAway) {
  if (!Number.isFinite(daysAway)) return 'Next'
  if (daysAway <= 0) return 'Next, today'
  return daysAway === 1 ? 'Next, tomorrow' : `Next, in ${daysAway} days`
}

const singular = (unit) => ({ places: 'place', teams: 'team', bookings: 'booking' })[unit] || unit

/** '18 of 24 places', '22 teams', '41 signed up' (no limit set). */
export function eventPlacesText(e) {
  const n = e?.taken || 0
  if (e?.capacity > 0) return `${n} of ${e.capacity} ${e.capacity === 1 ? singular(e.unit) : e.unit}`
  if (e?.unit === 'teams') return `${n} ${n === 1 ? 'team' : 'teams'}`
  return `${n} signed up`
}

/** The headcount, only where it is not already the number shown: '88 people'. */
export function eventPeopleText(e) {
  if (!e?.people || e.people === e.taken) return ''
  return `${e.people} ${e.people === 1 ? 'person' : 'people'}`
}

/** 0 to 100 for the bar, or null when there is no limit to fill. */
export function eventFillPercent(e) {
  if (!(e?.capacity > 0)) return null
  return Math.min(100, Math.max(0, Math.round((100 * (e.taken || 0)) / e.capacity)))
}

/** '6 left', '4 on the waiting list', or ''. */
export function eventRoomText(e) {
  if (e?.waiting > 0) return `${e.waiting} on the waiting list`
  if (!(e?.capacity > 0)) return ''
  const left = e.capacity - (e.taken || 0)
  return left > 0 ? `${left} left` : ''
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * A calendar day's own words, for the phone (no Intl, so every handset writes
 * the same): { day: '9', month: 'Jan', weekday: 'Sat', long: 'Saturday 9 January' }.
 * null when there is no readable date.
 */
export function eventDayParts(raceDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raceDate || ''))
  const month = m && MONTHS[Number(m[2]) - 1]
  if (!month) return null
  const day = String(Number(m[3]))
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()]
  return { day, month: month.slice(0, 3), weekday: weekday.slice(0, 3), long: `${weekday} ${day} ${month}` }
}
