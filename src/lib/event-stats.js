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
const BOOKED_STATUSES = new Set(['confirmed', 'no_show'])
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

const round1 = (n) => Math.round(n * 10) / 10

/**
 * @returns {Promise<{ ok: true, stats } | { ok: false, error }>}
 */
export async function loadEventStats(db, eventId) {
  const byId = (q) => q.order('id', { ascending: true })
  const views = await readAll(() => byId(db.from('event_page_views').select('session_id, source, created_at').eq('race_event_id', eventId).order('created_at', { ascending: true })))
  if (views.error) return { ok: false, error: views.error }
  const regs = await readAll(() => byId(db.from('race_registrations').select('status, registered_at, attribution, teams:team_id ( size, team_members ( id ) )').eq('race_event_id', eventId).order('registered_at', { ascending: true })))
  if (regs.error) return { ok: false, error: regs.error }
  const wait = await readAll(() => byId(db.from('event_waitlist').select('status').eq('race_event_id', eventId).order('created_at', { ascending: true })))
  if (wait.error) return { ok: false, error: wait.error }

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
  for (const v of views.rows) {
    if (v.session_id) sessions.add(v.session_id)
    bucket(v.source).views += 1
    const at = Date.parse(v.created_at)
    if (Number.isFinite(at) && (sinceMs === null || at < sinceMs)) { sinceMs = at; conversion_since = v.created_at }
  }
  const windowKnown = sinceMs !== null && sessions.size > 0 && !views.capped && !regs.capped
  let registrations = 0
  let bookings = 0
  let people = 0
  const bookedSessions = new Set()
  for (const r of regs.rows) {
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
  const waitlist = { waiting: 0, offered: 0, claimed: 0 }
  for (const w of wait.rows) if (w.status in waitlist) waitlist[w.status] += 1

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
      by_source,
      waitlist,
      capped: views.capped || regs.capped || wait.capped,
    },
  }
}
