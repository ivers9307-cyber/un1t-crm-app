// EVENTREPORTS.1 — the six event reports, as pure functions.
//
// Nothing here reads a database or a clock: event-reports-load.js reads the
// rows (scoped to what the caller may see) and hands them in. Every report
// answers counts and money only, never a name, an address or a contact id, so
// the same answers are safe on the staff screen and in the host portal.
//
// THE WORDS
//   standing entry  a booking that stands: `confirmed`, or confirmed and then
//                   marked `no_show` after the day (BOOKED_STATUSES in
//                   event-stats.js). A solo paired into a team is `placed`:
//                   their head is on the team's entry, so it is not counted
//                   again.
//   people          the heads on standing entries (entryHeadcount).
//   ticket money    the ticket portion of a payment. The booking fee a buyer
//                   pays on top of a hosted event's ticket is never in it,
//                   exactly as host earnings define gross ticket sales
//                   (paymentEarnings in host-revenue.js).
//   a person        for the repeat count: the seat's contact id, else its
//                   normalised email. A seat booked with an email is linked
//                   to a contact where that could be done (the link is best
//                   effort, and a contact's email is unique per organisation),
//                   so the email is the fallback, not a second identity.
//                   Several seats booked with ONE email are one person. A
//                   seat with neither cannot be told from any other and is
//                   reported as `unidentified`, not guessed.
//
// THE PERIOD is by EVENT DATE: events dated from N days ago onwards, upcoming
// events included (sell-through and abandoned checkouts matter most before the
// day). An event with no date is only in "All time".
//
// MONEY is cents in the event's own currency. A total across events is given
// only when they share one currency; otherwise it is null and the per-event
// rows stand.

import { attributionSourceLabel } from '@/lib/event-attribution'
import { entryHeadcount, GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { paymentEarnings } from '@/lib/host-revenue'
import { addDaysISO, dayStartMsIn, DEFAULT_TZ } from '@shared/zoned-time'

export const REPORT_PERIODS = Object.freeze([
  { key: '30', label: 'Last 30 days', days: 30 },
  { key: '90', label: 'Last 90 days', days: 90 },
  { key: '365', label: 'Last 12 months', days: 365 },
  { key: 'all', label: 'All time', days: null },
])
export const DEFAULT_REPORT_PERIOD = '90'
export const periodOf = (key) => REPORT_PERIODS.find((p) => p.key === key) || REPORT_PERIODS.find((p) => p.key === DEFAULT_REPORT_PERIOD)

// The by-source table lists at most this many sources; the rest fold into one
// 'other' line (the same cap as the signups card).
export const MAX_REPORT_SOURCES = 8

const STANDING = new Set(['confirmed', 'no_show'])
// The entry was kept, whichever row its head is counted on.
const KEPT = new Set(['confirmed', 'no_show', 'placed'])
const SETTLED = new Set(['completed', 'refunded'])
const LOST = new Set(['abandoned', 'failed'])
// An event that is on sale or was: a host's draft or rejected event is not
// something to compare against.
const isPublished = (e) => e?.status == null || e.status === 'published'

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0 }
const round1 = (n) => Math.round(n * 10) / 10
const pct = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : null)
const one = (x) => (Array.isArray(x) ? x[0] || null : x || null)
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

/** Whole days from calendar day `a` to calendar day `b` (b − a). */
export function daysBetween(a, b) {
  if (!isDay(a) || !isDay(b)) return null
  const ms = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((ms(b) - ms(a)) / 86400000)
}

/**
 * Is the event inside the period? `today` is the event's own studio day.
 * @param {{ race_date: string|null, today: string }} event
 * @param {string} periodKey
 */
export function inPeriod(event, periodKey) {
  const period = periodOf(periodKey)
  if (period.days === null) return true
  if (!isDay(event?.race_date) || !isDay(event?.today)) return false
  return event.race_date >= addDaysISO(event.today, -period.days)
}

const seatKey = (contactId, email) => {
  if (contactId) return `c:${contactId}`
  const e = typeof email === 'string' ? email.trim().toLowerCase() : ''
  return e ? `e:${e}` : null
}

/**
 * One race_registrations row (with its team, roster and check-ins embedded)
 * reduced to what the reports read. Pure.
 */
export function normalizeRegistration(row) {
  const team = one(row?.teams)
  const members = Array.isArray(team?.team_members) ? team.team_members : []
  const heads = entryHeadcount({ teams: team })
  const seats = members.length > 0
    ? members.map((m) => ({ id: m.id || null, contact_id: m.contact_id || null, key: seatKey(m.contact_id, m.email) }))
    // No roster rows: the lead contact is the one person known on the entry.
    : [{ id: null, contact_id: row?.contact_id || null, key: seatKey(row?.contact_id, null) }]
  const checkins = Array.isArray(row?.race_checkins) ? row.race_checkins : []
  return {
    id: row?.id || null,
    event_id: row?.race_event_id || null,
    status: row?.status || null,
    registered_at: row?.registered_at || null,
    source: (row?.attribution && typeof row.attribution.source === 'string' && row.attribution.source) || 'unknown',
    looking_for_team: row?.looking_for_team === true,
    heads,
    seats,
    checked_member_ids: checkins.map((c) => c?.team_member_id || null),
  }
}

const eventRow = (e) => ({ event_id: e.id, name: e.name || 'Event', race_date: e.race_date || null })

function groupBy(rows, keyOf) {
  const map = new Map()
  for (const r of rows || []) {
    const k = keyOf(r)
    if (k == null) continue
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(r)
  }
  return map
}

// One currency, or null when the rows do not share one.
function sharedCurrency(currencies) {
  const set = new Set([...currencies].filter(Boolean))
  return set.size === 1 ? [...set][0] : null
}

const ticketCents = (p) => {
  const charged = Math.max(0, num(p.amount_cents))
  const fee = Math.min(Math.max(0, num(p.application_fee_cents)), charged)
  return p.net_to_host_cents !== null && p.net_to_host_cents !== undefined ? Math.max(0, num(p.net_to_host_cents)) : charged - fee
}

/**
 * 1. ABANDONED VALUE — checkouts started and never paid.
 *
 * Per event, entry payments (never a date change's price difference) are
 * grouped by BUYER: the payment's contact, else its email, else its entry,
 * else the payment itself. A buyer counts once, when
 *   - at least one of their payments is `abandoned` or `failed`, and
 *   - none is `completed` or `refunded` (they retried and paid, or paid and
 *     were refunded: neither is an abandoned checkout), and
 *   - none is still `pending` (a checkout that is still open), and
 *   - no entry of theirs was kept anyway (staff confirmed it by hand).
 * The value is the ticket money of their most recent lost payment: two failed
 * tries at one booking are one lost sale, not two.
 */
export function abandonedValue({ events, registrations, payments }) {
  const statusByReg = new Map((registrations || []).map((r) => [r.id, r.status]))
  const byEvent = groupBy(payments, (p) => p.race_event_id)
  const rows = []
  for (const e of events || []) {
    const own = (byEvent.get(e.id) || []).filter((p) => p.kind !== GAP_PAYMENT_KIND)
    const buyers = groupBy(own, (p) => seatKey(p.contact_id, p.contact_email)
      || (p.race_registration_id ? `r:${p.race_registration_id}` : `p:${p.id}`))
    let count = 0
    let value = 0
    for (const list of buyers.values()) {
      if (list.some((p) => SETTLED.has(p.status) || p.status === 'pending')) continue
      if (list.some((p) => KEPT.has(statusByReg.get(p.race_registration_id)))) continue
      const lost = list.filter((p) => LOST.has(p.status) && num(p.amount_cents) > 0)
      if (lost.length === 0) continue
      lost.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      count += 1
      value += ticketCents(lost[0])
    }
    if (count > 0) rows.push({ ...eventRow(e), currency: e.currency || 'EUR', count, value_cents: value })
  }
  rows.sort((a, b) => b.value_cents - a.value_cents || String(b.race_date || '').localeCompare(String(a.race_date || '')))
  const currency = sharedCurrency(rows.map((r) => r.currency))
  return {
    rows,
    total: {
      count: rows.reduce((n, r) => n + r.count, 0),
      value_cents: rows.length === 0 ? 0 : currency ? rows.reduce((n, r) => n + r.value_cents, 0) : null,
      currency: rows.length === 0 ? (events?.[0]?.currency || 'EUR') : currency,
    },
  }
}

/**
 * 2. REVENUE BY SOURCE — bookings, people and ticket money by the booking's
 * stored attribution.source.
 *
 * Bookings and people are the standing entries. Revenue is every settled
 * payment (`completed` or `refunded`) of the event, as host earnings count it:
 * the ticket money less what refunds took back (paymentEarnings: ticket_cents −
 * refund_cents). The booking fee is NOT in it; card disputes and processing
 * fees are not taken off. A payment follows its entry's source whatever became
 * of the entry (a cancelled, refunded booking nets to nothing); a payment whose
 * entry is gone, and an entry with no attribution (staff-added, or from before
 * tracking began), are 'unknown'.
 */
export function revenueBySource({ events, registrations, payments }) {
  const ids = new Set((events || []).map((e) => e.id))
  const sourceByReg = new Map()
  const buckets = new Map()
  const bucket = (source) => {
    if (!buckets.has(source)) buckets.set(source, { source, label: source === 'unknown' ? 'Unknown' : attributionSourceLabel(source), bookings: 0, people: 0, revenue_cents: 0 })
    return buckets.get(source)
  }
  for (const r of registrations || []) {
    if (!ids.has(r.event_id)) continue
    sourceByReg.set(r.id, r.source)
    if (!STANDING.has(r.status)) continue
    const b = bucket(r.source)
    b.bookings += 1
    b.people += r.heads
  }
  const currencies = new Set()
  for (const p of payments || []) {
    if (!ids.has(p.race_event_id)) continue
    const e = paymentEarnings(p)
    if (!e) continue
    const net = e.ticket_cents - e.refund_cents
    if (e.charged_cents > 0) currencies.add(p.currency || 'EUR')
    bucket(sourceByReg.get(p.race_registration_id) || 'unknown').revenue_cents += net
  }
  const currency = currencies.size === 0 ? (events?.[0]?.currency || 'EUR') : sharedCurrency(currencies)
  const ranked = [...buckets.values()]
    .filter((b) => b.bookings > 0 || b.revenue_cents !== 0)
    .sort((a, b) => b.revenue_cents - a.revenue_cents || b.bookings - a.bookings || a.source.localeCompare(b.source))
  const folded = ranked.length > MAX_REPORT_SOURCES + 1
    ? [...ranked.slice(0, MAX_REPORT_SOURCES), ranked.slice(MAX_REPORT_SOURCES).reduce(
        (acc, b) => ({ ...acc, bookings: acc.bookings + b.bookings, people: acc.people + b.people, revenue_cents: acc.revenue_cents + b.revenue_cents }),
        { source: 'other', label: attributionSourceLabel('other'), bookings: 0, people: 0, revenue_cents: 0 },
      )]
    : ranked
  // Two currencies cannot be added: the money column is then left out.
  const rows = folded.map((b) => (currency ? b : { ...b, revenue_cents: null }))
  return {
    rows,
    currency,
    total: {
      bookings: ranked.reduce((n, b) => n + b.bookings, 0),
      people: ranked.reduce((n, b) => n + b.people, 0),
      revenue_cents: currency ? ranked.reduce((n, b) => n + b.revenue_cents, 0) : null,
    },
  }
}

// Places sold, in the unit the event caps on (race_events.capacity_mode):
// 'people' counts heads; 'teams' (the default) counts entries, and a solo
// still looking for a team is not one (countsTowardTeamCapacity). `beforeMs`
// keeps only entries made before that instant.
function placesSold(event, regs, beforeMs = null) {
  let sold = 0
  for (const r of regs || []) {
    if (!STANDING.has(r.status)) continue
    if (beforeMs !== null) {
      const at = Date.parse(r.registered_at)
      if (!Number.isFinite(at) || at >= beforeMs) continue
    }
    if (event.capacity_mode === 'people') sold += r.heads
    else if (!r.looking_for_team) sold += 1
  }
  return sold
}

const capacityOf = (e) => (Number.isFinite(e?.capacity) && e.capacity > 0 ? e.capacity : null)

/**
 * The event this one is compared with, from `pool` (the events the caller may
 * see), or null. Only a published event with an EARLIER date counts, and the
 * latest such one wins:
 *   1. the same series, when the event is in one;
 *   2. otherwise (or when the series has no earlier event) the same kind from
 *      the same host, or for a studio's own event the same kind at the same
 *      studio with no host.
 * @returns {{ event: object, basis: 'series'|'host'|'studio' }|null}
 */
export function previousComparableEvent(event, pool) {
  if (!isDay(event?.race_date)) return null
  const earlier = (pool || []).filter((e) => e.id !== event.id && isPublished(e) && isDay(e.race_date) && e.race_date < event.race_date)
  const latest = (list) => list.sort((a, b) => b.race_date.localeCompare(a.race_date) || String(b.id).localeCompare(String(a.id)))[0] || null
  if (event.series_id) {
    const hit = latest(earlier.filter((e) => e.series_id === event.series_id))
    if (hit) return { event: hit, basis: 'series' }
  }
  const sameKind = earlier.filter((e) => (e.kind || 'race') === (event.kind || 'race'))
  if (event.host_id) {
    const hit = latest(sameKind.filter((e) => e.host_id === event.host_id))
    return hit ? { event: hit, basis: 'host' } : null
  }
  const hit = latest(sameKind.filter((e) => !e.host_id && e.location_id === event.location_id))
  return hit ? { event: hit, basis: 'studio' } : null
}

/**
 * 3. SELL-THROUGH — places sold ÷ capacity, beside the same figure for the
 * previous comparable event (previousComparableEvent).
 *
 * No capacity (an uncapped event or wave) is no percentage, never a guess; no
 * comparable event is no comparison. For an UPCOMING event the previous
 * event's figure is also given "at the same point": the entries it had by the
 * end of the day that many days before ITS date, on its own studio clock.
 * That count is of entries that still stand today (a booking cancelled since
 * is not in it), so it can read a little low.
 */
export function sellThrough({ events, pool, registrations }) {
  const byEvent = groupBy(registrations, (r) => r.event_id)
  const figure = (e, beforeMs = null) => {
    const sold = placesSold(e, byEvent.get(e.id), beforeMs)
    const capacity = capacityOf(e)
    return { sold, capacity, pct: capacity ? pct(sold, capacity) : null }
  }
  const rows = (events || []).map((e) => {
    const row = { ...eventRow(e), unit: e.capacity_mode === 'people' ? 'people' : 'entries', ...figure(e), previous: null }
    const prev = previousComparableEvent(e, pool)
    if (!prev) return row
    const p = prev.event
    row.previous = { ...eventRow(p), basis: prev.basis, unit: p.capacity_mode === 'people' ? 'people' : 'entries', ...figure(p), days_out: null, sold_same_point: null, pct_same_point: null }
    const daysOut = daysBetween(e.today, e.race_date)
    if (daysOut !== null && daysOut > 0) {
      const cutoff = dayStartMsIn(addDaysISO(p.race_date, -daysOut + 1), p.zone || DEFAULT_TZ)
      const then = figure(p, cutoff)
      row.previous.days_out = daysOut
      row.previous.sold_same_point = then.sold
      row.previous.pct_same_point = then.pct
    }
    return row
  })
  rows.sort((a, b) => String(b.race_date || '').localeCompare(String(a.race_date || '')))
  return { rows }
}

/**
 * 4. NO-SHOW RATE — of the people booked on a PAST event, how many were not
 * checked in.
 *
 * Only an event whose day has passed (on its own studio clock) and where
 * check-in was actually used: at least one check-in recorded. An event with
 * none is `used: false` ("check-in not used"), never a 100% no-show. A check-in
 * is one race_checkins row per person (team member); a person is counted in
 * when their seat is on a standing entry, whichever entry row the check-in was
 * written against (a paired solo is checked in on the team they joined). An
 * entry with no roster rows counts as one person, in when it has any check-in.
 */
export function noShowRate({ events, registrations }) {
  const byEvent = groupBy(registrations, (r) => r.event_id)
  const rows = []
  let booked = 0
  let checkedIn = 0
  let used = 0
  for (const e of events || []) {
    if (!isDay(e.race_date) || !isDay(e.today) || e.race_date >= e.today) continue
    const regs = byEvent.get(e.id) || []
    const checked = new Set()
    let anyCheckin = false
    for (const r of regs) for (const id of r.checked_member_ids) { anyCheckin = true; if (id) checked.add(id) }
    let b = 0
    let c = 0
    for (const r of regs) {
      if (!STANDING.has(r.status)) continue
      b += r.heads
      const seated = r.seats.filter((s) => s.id)
      if (seated.length > 0) c += Math.min(r.heads, seated.filter((s) => checked.has(s.id)).length)
      else if (r.checked_member_ids.length > 0) c += 1
    }
    if (b === 0) continue
    const row = { ...eventRow(e), booked: b, used: anyCheckin, checked_in: anyCheckin ? c : null, no_show_pct: anyCheckin ? pct(b - c, b) : null }
    rows.push(row)
    if (anyCheckin) { booked += b; checkedIn += c; used += 1 }
  }
  rows.sort((a, b) => String(b.race_date || '').localeCompare(String(a.race_date || '')))
  return {
    rows,
    total: used > 0
      ? { events: used, booked, checked_in: checkedIn, no_show_pct: pct(booked - checkedIn, booked) }
      : null,
  }
}

/**
 * 5. REPEAT ATTENDEES — of the people on standing entries of the period's
 * events, how many have a standing entry on 2+, 3+ and 5+ different events
 * EVER, within `history` (the organisation's events for staff, the host's own
 * events for a host). Counts only.
 */
export function repeatAttendees({ events, history }) {
  const ids = new Set((events || []).map((e) => e.id))
  const eventsByPerson = new Map()
  const inPeriodKeys = new Set()
  let unidentified = 0
  for (const r of history || []) {
    if (!STANDING.has(r.status) || !r.event_id) continue
    const here = ids.has(r.event_id)
    let keyed = 0
    for (const s of r.seats) {
      if (!s.key) continue
      keyed += 1
      if (!eventsByPerson.has(s.key)) eventsByPerson.set(s.key, new Set())
      eventsByPerson.get(s.key).add(r.event_id)
      if (here) inPeriodKeys.add(s.key)
    }
    if (here) unidentified += Math.max(0, r.heads - keyed)
  }
  const atLeast = (n) => { let c = 0; for (const k of inPeriodKeys) if (eventsByPerson.get(k).size >= n) c += 1; return c }
  return { people: inPeriodKeys.size, two_plus: atLeast(2), three_plus: atLeast(3), five_plus: atLeast(5), unidentified }
}

// A contact made by an event booking is created in the same request as the
// entry (the lead just before it, the rest of the roster just after), so
// "made by the booking" is: created within this long EITHER SIDE of the time
// the person's FIRST event entry on record was made. Bounded on both sides: a
// person added to a team's roster later, whose contact something else made in
// between, was not brought in by the event.
export const NEW_CONTACT_WINDOW_MS = 10 * 60 * 1000

/**
 * The contact ids the event-to-member report needs facts for: everyone on a
 * standing entry of the period's events. Pure.
 */
export function eventContactIds({ events, history }) {
  const ids = new Set((events || []).map((e) => e.id))
  const out = new Set()
  for (const r of history || []) {
    if (!ids.has(r.event_id) || !STANDING.has(r.status)) continue
    for (const s of r.seats) if (s.contact_id) out.add(s.contact_id)
  }
  return [...out]
}

/**
 * 6. EVENT-TO-MEMBER (staff only) — of the people events brought in, how many
 * are members today.
 *
 * "Brought in" is a contact that an event booking CREATED: the contact record
 * was made within NEW_CONTACT_WINDOW_MS, before or after, of the time the
 * first event entry they are on (any status, anywhere in `history`) was made.
 * Someone already known to the organisation when they first booked an event
 * (a member, a lead) was not brought in by it, and neither was someone added
 * to a team after it registered: their contact dates from something else. "A member today" is the one audience definition
 * (currentMemberIds, at any studio of the organisation), handed in as
 * `memberIds`.
 *
 * `createdAt` (contact id → ISO) or `memberIds` being null means that read
 * failed: the answer is `{ known: false }`, never "not a member".
 */
export function eventToMember({ events, history, createdAt, memberIds }) {
  if (!createdAt || !memberIds) return { known: false }
  const ids = new Set((events || []).map((e) => e.id))
  const firstEntryMs = new Map()
  const people = new Set()
  let noContact = 0
  for (const r of history || []) {
    const at = Date.parse(r.registered_at)
    const here = ids.has(r.event_id) && STANDING.has(r.status)
    for (const s of r.seats) {
      if (!s.contact_id) { if (here) noContact += 1; continue }
      if (Number.isFinite(at) && !(firstEntryMs.get(s.contact_id) <= at)) firstEntryMs.set(s.contact_id, at)
      if (here) people.add(s.contact_id)
    }
  }
  const members = memberIds instanceof Set ? memberIds : new Set(memberIds)
  let broughtIn = 0
  let membersNow = 0
  for (const id of people) {
    const created = Date.parse(createdAt.get(id))
    const first = firstEntryMs.get(id)
    if (!Number.isFinite(created) || !Number.isFinite(first)) continue
    if (Math.abs(created - first) > NEW_CONTACT_WINDOW_MS) continue
    broughtIn += 1
    if (members.has(id)) membersNow += 1
  }
  return { known: true, people: people.size, brought_in: broughtIn, members_now: membersNow, pct: pct(membersNow, broughtIn), no_contact: noContact }
}
