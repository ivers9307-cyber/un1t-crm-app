// W19 — what the phone's event screen says about live sales. Pure: no React,
// no IO, no clock.
//
// It reads the answer of GET /api/events/[id]/sales as api() hands it over
// (mobile/lib/event-tools-api.js): counts only, no money and no names. The
// labels are the staff web's (the Signups card's "People booked" / "in N
// bookings", the "Bookings over time" chart's sentence), restated here because
// the app cannot import src/.
//
// A read that failed is "unavailable", never zeros: a zero is an answer, and a
// failed read is not one. A day is a calendar day at the event's studio, worked
// out by the server; it is printed from its digits and never built into a Date,
// so no phone clock can move it.

export const SALES_TITLE = 'Live sales'
export const SERIES_TITLE = 'Bookings over time'
export const SALES_UNAVAILABLE = 'Live sales unavailable right now. Pull down to try again.'
export const SERIES_UNAVAILABLE = 'Bookings over time unavailable right now.'
export const SERIES_EMPTY = 'No bookings yet.'
export const CAPPED_NOTE = 'Counts are capped: the event has more rows than this card reads.'

/** The most recent days listed, each one a row with a bar. */
export const RECENT_DAYS = 14

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** "5 Jun" for a 'YYYY-MM-DD' calendar day, read from its digits; '' when it is not one. */
export function shortDayLabel(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ''))
  if (!m) return ''
  const month = MONTHS[Number(m[2]) - 1]
  return month ? `${Number(m[3])} ${month}` : ''
}

/**
 * The line about places left, or null when the event has no limit (nothing to
 * say) or the answer carries none.
 * @param {{ state?: string, capacity?: number, left?: number, unit?: string }|null|undefined} places
 * @param {{ isRace?: boolean }} [opts]
 * @returns {{ text: string, full: boolean, known: boolean }|null}
 */
export function placesLine(places, { isRace = true } = {}) {
  if (!places || typeof places !== 'object') return null
  const capacity = count(places.capacity)
  const noun = places.unit === 'people' ? 'places' : isRace ? 'team places' : 'bookings'
  if (places.state === 'known') {
    const left = count(places.left)
    if (left === null || capacity === null) return { text: 'Places left unavailable right now.', full: false, known: false }
    return { text: `${left} of ${capacity} ${noun} left`, full: left === 0, known: true }
  }
  if (places.state === 'unknown') return { text: 'Places left unavailable right now.', full: false, known: false }
  return null
}

/** The sentence over the days (the web chart's own). */
function seriesSummary(series, people, bookings) {
  const first = shortDayLabel(series.first_day)
  const head = `${plural(people, 'person', 'people')} in ${plural(bookings, 'booking', 'bookings')}${first ? ` since ${first}` : ''}.`
  const b = series.busiest
  const busiestDay = b ? shortDayLabel(b.day) : ''
  const busiestPeople = b ? count(b.people) : null
  return busiestDay && busiestPeople !== null && series.days.length > 1
    ? `${head} Busiest day: ${busiestDay} (${plural(busiestPeople, 'person', 'people')}).`
    : head
}

/**
 * Bookings over time as the screen lists it: the most recent days, oldest
 * first, each with its count in words and a bar length (0 to 100, against the
 * busiest day listed).
 * @returns {{ state: 'unavailable'|'empty'|'ok', note: string|null, summary: string|null, earlier: string|null,
 *   rows: Array<{ day: string, label: string, text: string, people: number, pct: number, isEventDay: boolean }> }}
 */
export function seriesView(series) {
  const none = (state, note) => ({ state, note, summary: null, earlier: null, rows: [] })
  if (!series || typeof series !== 'object' || !Array.isArray(series.days)) return none('unavailable', SERIES_UNAVAILABLE)
  const days = series.days.filter((d) => d && shortDayLabel(d.day) && count(d.people) !== null && count(d.bookings) !== null)
  if (days.length !== series.days.length) return none('unavailable', SERIES_UNAVAILABLE)
  if (days.length === 0) return none('empty', SERIES_EMPTY)
  const totalPeople = count(series.total_people)
  const totalBookings = count(series.total_bookings)
  if (totalPeople === null || totalBookings === null) return none('unavailable', SERIES_UNAVAILABLE)

  const recent = days.slice(-RECENT_DAYS)
  const max = Math.max(1, ...recent.map((d) => d.people))
  const rows = recent.map((d) => ({
    day: d.day,
    label: shortDayLabel(d.day),
    text: d.bookings === 0 ? 'No bookings' : `${plural(d.people, 'person', 'people')} in ${plural(d.bookings, 'booking', 'bookings')}`,
    people: d.people,
    pct: Math.round((d.people / max) * 100),
    isEventDay: !!series.event_day && d.day === series.event_day,
  }))
  const hidden = days.length - recent.length
  return {
    state: 'ok',
    note: null,
    summary: seriesSummary({ ...series, days }, totalPeople, totalBookings),
    earlier: hidden > 0 ? `Showing the last ${recent.length} days. ${plural(hidden, 'earlier day', 'earlier days')} on the web.` : null,
    rows,
  }
}

/**
 * The live sales card.
 * @param {object|null|undefined} res  what api() returned for GET /api/events/[id]/sales
 * @param {{ isRace?: boolean }} [opts]
 * @returns {{ state: 'unavailable', note: string }
 *   | { state: 'ok', people: string, peopleLabel: 'People booked', bookings: string,
 *       places: { text: string, full: boolean, known: boolean }|null, capped: string|null,
 *       series: ReturnType<typeof seriesView> }}
 */
export function salesView(res, { isRace = true } = {}) {
  // The route keeps these figures for managers at the event's own studio. A
  // manager elsewhere is refused (403): for them there is no card at all,
  // which is not the same as a read that failed.
  if (res && typeof res === 'object' && res.transport !== true && res.status === 403) return { state: 'hidden' }
  const data = res && typeof res === 'object' && res.success === true && res.data && typeof res.data === 'object' ? res.data : null
  const people = data ? count(data.people) : null
  const bookings = data ? count(data.bookings) : null
  if (people === null || bookings === null) return { state: 'unavailable', note: SALES_UNAVAILABLE }
  return {
    state: 'ok',
    people: String(people),
    peopleLabel: 'People booked',
    bookings: `in ${plural(bookings, 'booking', 'bookings')}`,
    places: placesLine(data.places, { isRace }),
    capped: data.capped === true ? CAPPED_NOTE : null,
    series: seriesView(data.series),
  }
}

/**
 * How many solo entrants are waiting for a team, from the same answer
 * (`solos_waiting`). null when the answer does not say: unknown, never zero.
 * @param {object|null|undefined} res  what api() returned for GET …/sales
 * @returns {number|null}
 */
export function solosWaiting(res) {
  if (!res || typeof res !== 'object' || res.success !== true || !res.data || typeof res.data !== 'object') return null
  const n = res.data.solos_waiting
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null
}
