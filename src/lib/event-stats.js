// HOSTSTATS.1 — one event's signup numbers, for the host event page, the
// staff teams page and the two stats routes.
//
// Three reads, each by race_event_id and paged past the 1,000-row cap
// (order + range, with `id` as the last sort key so a page boundary cannot
// skip or repeat a row; at most MAX_PAGES pages, `capped` when the cap hit):
//   event_page_views  → views (rows), unique visitors (distinct session_id),
//                       views by source
//   race_registrations → registrations (not cancelled), and for CONFIRMED
//                       entries `bookings` (entries: one per order) and
//                       `people` (the heads on them, entryHeadcount), both
//                       also by attribution.source ('unknown' when an entry
//                       carries none: staff-added, pre-feature), so the
//                       per-source figures add up to the headline
//   event_waitlist    → waiting / offered / claimed
//
// EVENTSTATS.1 — conversion is visitors who booked ÷ visitors, like for like.
// Views are purged after EVENT_PAGE_VIEWS_RETENTION_DAYS and began part-way
// through the events' history, so the bookings are held to the views' own
// window: `conversion_since` is the oldest view still on record, and
// `visitors_booked` counts the visitor sessions (on record) that made a
// confirmed booking on or after it. A staff-added entry, one from before the
// window, and one whose visit is no longer on record are bookings but not
// conversions, so the figure cannot pass 100%. conversion_pct has one decimal;
// it is 0 with visitors and no bookings, and null (with visitors_booked and
// conversion_since) when the window cannot be established: no dated view, or
// a capped read of either table.
// The per-source lines are not a ratio: views there are the ones still on
// record, bookings and people are all-time, so the lines add up to the headline.
//
// EVENTFUNNEL.1 — the funnel: visitors → started the form → submitted →
// opened checkout → paid, each a count of DISTINCT VISITOR SESSIONS on record.
//   event_funnel_steps → the two steps only the browser knows (form_start,
//                       checkout_opened), one row per (event, session, step)
//   submitted          = a registration row (any status: a cancelled or unpaid
//                       entry was still submitted) carrying that session
//   paid               = the session made a booking that stands (the same
//                       test as visitors_booked)
// THE FUNNEL'S WINDOW. Step rows began with this feature, part-way through
// older events' history, so the funnel has its own opening, `funnel.since`:
// the time of the event's OLDEST step row, never earlier (not that session's
// first view: a tab left open from before the feature would drag the window
// back over visitors nobody was counting steps for). In the funnel are the
// sessions first seen at or after it, plus any session that left a step row
// itself (its view is a little older than its step, and it was plainly being
// counted). So an event from before the feature is never told "0 started the
// form" about its earlier visitors. The cost: at a new event the visitors who
// looked before the first person touched the form are left out of the funnel
// (they stay in the headline figures). `funnel` is null when there is no step row
// at all, when the conversion window is unknown, or on a capped steps read.
// A LATER STEP IMPLIES THE EARLIER ONES. A beacon can be lost (an ad blocker,
// a closed tab), so a session that submitted is counted as having started,
// and one that opened checkout or paid as having submitted. Each figure is
// therefore at most the one before it, with one honest exception: a booking
// that took no payment (a free event, a member's free place) never opened a
// checkout, so "paid" can pass "opened checkout" at an event with free
// places. A free entry HAS an active race_payments row (amount 0, provider
// 'free': createRacePayment), so "took a payment" is read from the payment
// itself (tookMoney), never from active_payment_id being set. `took_payment`
// is false when no step row and no entry on record involved a real payment: the card then leaves the checkout line out and calls
// the last step "Booked".
// A failed read on any table is { ok: false }: the card then says the stats
// are unavailable rather than showing a partial picture as the whole one.

import { attributionSourceLabel } from '@/lib/event-attribution'
import { entryHeadcount } from '@/lib/registration-entry'

const PAGE_SIZE = 1000
const MAX_PAGES = 10
// The card lists at most this many sources; the rest fold into one 'other'
// line, so an unauthenticated beacon cannot fill the card with lines.
export const MAX_SOURCES = 8
// A booking that stands: confirmed, or confirmed and then marked a no-show
// after the day (they still booked). A solo who was paired into a team is
// 'placed': their head is on the team's own entry, so it is not counted here
// again, but the visit that made the booking still converted.
export const BOOKED_STATUSES = new Set(['confirmed', 'no_show'])
const CONVERTED_STATUSES = new Set(['confirmed', 'no_show', 'placed'])

async function readAll(makeQuery) {
  const rows = []
  let capped = false
  for (let page = 0; ; page += 1) {
    if (page >= MAX_PAGES) { capped = true; break }
    const from = page * PAGE_SIZE
    const { data, error } = await makeQuery().range(from, from + PAGE_SIZE - 1)
    if (error) return { error }
    const batch = Array.isArray(data) ? data : []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) break
  }
  return { rows, capped }
}

// Did this entry's active payment take money? The free path writes a payment
// row too (amount 0, provider 'free').
const tookMoney = (r) => {
  const p = Array.isArray(r?.payment) ? r.payment[0] : r?.payment
  return !!p && Number(p.amount_cents) > 0 && p.payment_provider !== 'free'
}

const round1 = (n) => Math.round(n * 10) / 10

const NOT_READ = { rows: [], capped: false }

/**
 * @param {object} db
 * @param {string} eventId
 * @param {{ bookingsOnly?: boolean }} [opts]  W19: read the registrations
 *   only and answer just `{ registrations, bookings, people, capped }`, by the
 *   same counting as the full answer (the staff app's live sales shows those
 *   and nothing else). Default false: the full card, unchanged.
 * @returns {Promise<{ ok: true, stats } | { ok: false, error }>}
 */
export async function loadEventStats(db, eventId, { bookingsOnly = false } = {}) {
  const byId = (q) => q.order('id', { ascending: true })
  const views = bookingsOnly ? NOT_READ : await readAll(() => byId(db.from('event_page_views').select('session_id, source, created_at').eq('race_event_id', eventId).order('created_at', { ascending: true })))
  if (views.error) return { ok: false, error: views.error }
  const regs = await readAll(() => byId(db.from('race_registrations').select('status, registered_at, attribution, payment:race_payments!active_payment_id ( amount_cents, payment_provider ), teams:team_id ( size, team_members ( id ) )').eq('race_event_id', eventId).order('registered_at', { ascending: true })))
  if (regs.error) return { ok: false, error: regs.error }
  const wait = bookingsOnly ? NOT_READ : await readAll(() => byId(db.from('event_waitlist').select('status').eq('race_event_id', eventId).order('created_at', { ascending: true })))
  if (wait.error) return { ok: false, error: wait.error }
  const steps = bookingsOnly ? NOT_READ : await readAll(() => byId(db.from('event_funnel_steps').select('session_id, step, created_at').eq('race_event_id', eventId).order('created_at', { ascending: true })))
  if (steps.error) return { ok: false, error: steps.error }

  const sessions = new Set()
  const bySource = new Map()
  const bucket = (source) => {
    const key = source || 'unknown'
    if (!bySource.has(key)) bySource.set(key, { source: key, label: attributionSourceLabel(key), views: 0, bookings: 0, people: 0 })
    return bySource.get(key)
  }
  // The oldest view still on record: where the conversion window opens.
  let sinceMs = null
  let conversion_since = null
  // Each session's first view on record: what the funnel's window is cut on.
  const firstSeenMs = new Map()
  for (const v of views.rows) {
    if (v.session_id) sessions.add(v.session_id)
    bucket(v.source).views += 1
    const at = Date.parse(v.created_at)
    if (v.session_id && Number.isFinite(at) && !(firstSeenMs.get(v.session_id) <= at)) firstSeenMs.set(v.session_id, at)
    if (Number.isFinite(at) && (sinceMs === null || at < sinceMs)) { sinceMs = at; conversion_since = v.created_at }
  }
  const windowKnown = sinceMs !== null && sessions.size > 0 && !views.capped && !regs.capped
  let registrations = 0
  let bookings = 0
  let people = 0
  const bookedSessions = new Set()

  // The funnel's window and the sessions inside it.
  let funnelSinceMs = null
  const stepped = new Set()
  for (const s of steps.rows) {
    const at = Date.parse(s.created_at)
    if (!Number.isFinite(at)) continue
    if (s.session_id) stepped.add(s.session_id)
    if (funnelSinceMs === null || at < funnelSinceMs) funnelSinceMs = at
  }
  const funnelKnown = windowKnown && funnelSinceMs !== null && !steps.capped
  const inFunnel = (session) => funnelKnown && !!session && firstSeenMs.has(session)
    && (firstSeenMs.get(session) >= funnelSinceMs || stepped.has(session))
  const reached = { started: new Set(), submitted: new Set(), checkout: new Set(), paid: new Set() }
  let tookPayment = false
  for (const s of steps.rows) {
    if (s.step === 'checkout_opened') tookPayment = true
    if (!inFunnel(s.session_id)) continue
    if (s.step === 'form_start') reached.started.add(s.session_id)
    else if (s.step === 'checkout_opened') reached.checkout.add(s.session_id)
  }

  for (const r of regs.rows) {
    const visitor = r.attribution?.session_id
    if (tookMoney(r)) tookPayment = true
    if (inFunnel(visitor) && Date.parse(r.registered_at) >= funnelSinceMs) {
      reached.submitted.add(visitor)
      if (CONVERTED_STATUSES.has(r.status)) {
        reached.paid.add(visitor)
        if (tookMoney(r)) reached.checkout.add(visitor)
      }
    }
    if (r.status === 'cancelled') continue
    registrations += 1
    const session = r.attribution?.session_id
    if (CONVERTED_STATUSES.has(r.status) && windowKnown && session && sessions.has(session) && Date.parse(r.registered_at) >= sinceMs) bookedSessions.add(session)
    if (!BOOKED_STATUSES.has(r.status)) continue
    const heads = entryHeadcount(r)
    bookings += 1
    people += heads
    const b = bucket(r.attribution?.source)
    b.bookings += 1
    b.people += heads
  }
  // Views, the waitlist and the funnel were not read: answer only what was.
  if (bookingsOnly) return { ok: true, stats: { registrations, bookings, people, capped: regs.capped } }

  const waitlist = { waiting: 0, offered: 0, claimed: 0 }
  for (const w of wait.rows) if (w.status in waitlist) waitlist[w.status] += 1

  // A later step implies the earlier ones (see the header).
  for (const s of reached.checkout) reached.submitted.add(s)
  for (const s of reached.submitted) reached.started.add(s)
  let funnel = null
  if (funnelKnown) {
    let visitors = 0
    for (const s of sessions) if (inFunnel(s)) visitors += 1
    funnel = {
      since: new Date(funnelSinceMs).toISOString(),
      visitors,
      started: reached.started.size,
      submitted: reached.submitted.size,
      checkout_opened: reached.checkout.size,
      paid: reached.paid.size,
      took_payment: tookPayment,
    }
  }

  const unique_visitors = sessions.size
  const ranked = [...bySource.values()]
    .filter((x) => x.views > 0 || x.bookings > 0)
    .sort((a, b) => b.views - a.views || b.bookings - a.bookings || a.source.localeCompare(b.source))
  const by_source = ranked.length > MAX_SOURCES + 1
    ? [...ranked.slice(0, MAX_SOURCES), ranked.slice(MAX_SOURCES).reduce(
        (acc, x) => ({ ...acc, views: acc.views + x.views, bookings: acc.bookings + x.bookings, people: acc.people + x.people }),
        { source: 'other', label: attributionSourceLabel('other'), views: 0, bookings: 0, people: 0 },
      )]
    : ranked

  return {
    ok: true,
    stats: {
      views: views.rows.length,
      unique_visitors,
      registrations,
      bookings,
      people,
      visitors_booked: windowKnown ? bookedSessions.size : null,
      conversion_pct: windowKnown ? round1((bookedSessions.size / unique_visitors) * 100) : null,
      conversion_since: windowKnown ? conversion_since : null,
      funnel,
      by_source,
      waitlist,
      capped: views.capped || regs.capped || wait.capped || steps.capped,
    },
  }
}
