// BIZBRIEF.1 — the weekly business brief's numbers for ONE studio.
//
// loadBusinessMetrics answers how the studio's member base and activity moved
// over the last seven complete days ("this week": the seven local days that
// end yesterday) against the seven before ("last week"). Run on a Monday that
// is Monday to Sunday against the Monday to Sunday before.
//
// Counts only: no name, no contact id, no money. Three kinds of number:
//
//   STANDING (a count at a moment): active members, paused, behind on
//   payment, class pack holders. "Now" is read live through the membership
//   read seam (memberStanding: Glofox or un1t.online, by the studio's own
//   source, never its name). "A week ago" is the nightly membership_snapshots
//   row dated seven days before today (active_recurring, paused, behind,
//   class_packs). paused and behind are recorded only since mig 898, so an
//   older row has none: unknown, and the brief says there is no figure yet.
//
//   FLOWS (events in a window): joined, cancelled, pauses started and ended,
//   newly behind and cleared (the seam's memberWeekFlows; what a platform
//   keeps no log of is null).
//
//   ACTIVITY (rows in a window, this studio's own tables): class visits,
//   classes run, trials bought on the website, new contacts.
//
// UNKNOWN IS NEVER ZERO. Each read stands alone: one that throws leaves its
// numbers null and is named in `unknown_reads`; the others still answer. A
// studio on no membership platform has no brief (NoBusinessPlatformError).
//
// Every query here is scoped to the one location.

import { addDaysIn, dayStartMsIn } from '@/lib/location-time'
import { READS_BY_SOURCE } from '@/lib/membership/reads'
import { membershipStateForPage } from '@/lib/membership/state-for-page'
import { logError } from '@/lib/log'

const SCOPE = 'studio-agents/business-brief'

/** The snapshot days read for the trend: today and the three weeks before. */
export const TREND_WEEKS = 4

export class NoBusinessPlatformError extends Error {
  constructor(source) {
    super(`no membership platform (${source ?? 'none'})`)
    this.name = 'NoBusinessPlatformError'
  }
}

const whole = (n) => (Number.isInteger(n) && n >= 0 ? n : null)

async function headCount(query, what) {
  const { count, error } = await query
  if (error) throw new Error(`${what}: ${error.message}`)
  return count || 0
}

/**
 * @param {object} db service-role client
 * @param {{ studio: { id: string, name: string }, today: string, zone: string }} args
 *   `today` is the studio's own calendar day, 'YYYY-MM-DD'
 */
export async function loadBusinessMetrics(db, { studio, today, zone }) {
  const state = await membershipStateForPage(db, studio.id)
  if (!state?.source) throw new Error("business brief: the studio's membership source could not be read")
  const reads = Object.hasOwn(READS_BY_SOURCE, state.source) ? READS_BY_SOURCE[state.source] : null
  if (typeof reads?.memberStanding !== 'function' || typeof reads?.memberWeekFlows !== 'function') {
    throw new NoBusinessPlatformError(state.source)
  }

  const day = (offset) => addDaysIn(today, offset, zone)
  const isoAt = (dayStr) => new Date(dayStartMsIn(dayStr, zone)).toISOString()
  const thisWeek = { from: day(-7), to: day(-1), fromIso: isoAt(day(-7)), toIso: isoAt(today) }
  const lastWeek = { from: day(-14), to: day(-8), fromIso: isoAt(day(-14)), toIso: isoAt(day(-7)) }

  const unknown = []
  const attempt = async (name, fn) => {
    try {
      return await fn()
    } catch (err) {
      unknown.push(name)
      logError(SCOPE, 'read failed', { err, read: name, locationId: studio.id })
      return null
    }
  }

  const windowCounts = (name, build) => attempt(name, async () => {
    const [now, before] = await Promise.all([
      headCount(build(thisWeek), name),
      headCount(build(lastWeek), name),
    ])
    return { this_week: now, last_week: before }
  })
  const between = (query, column, week) => query.gte(column, week.fromIso).lt(column, week.toIso)

  const [standing, snapshots, flowsNow, flowsBefore, visits, classes, trials, contacts] = await Promise.all([
    attempt('member_standing', () => reads.memberStanding(db, studio.id)),
    attempt('member_history', async () => {
      const { data, error } = await db
        .from('membership_snapshots')
        .select('snapshot_date, active_recurring, class_packs, paused, behind')
        .eq('location_id', studio.id)
        .gte('snapshot_date', day(-7 * (TREND_WEEKS - 1)))
        .lte('snapshot_date', today)
        .order('snapshot_date', { ascending: true })
        .limit(100)
      if (error) throw new Error(error.message)
      return new Map((data || []).map((row) => [String(row.snapshot_date).slice(0, 10), row]))
    }),
    attempt('member_flows', () => reads.memberWeekFlows(db, studio.id, thisWeek)),
    attempt('member_flows_last_week', () => reads.memberWeekFlows(db, studio.id, lastWeek)),
    windowCounts('class_visits', (week) => between(db.from('class_bookings')
      .select('id', { count: 'exact', head: true })
      .eq('location_id', studio.id)
      .eq('attended', true), 'starts_at', week)),
    windowCounts('classes_run', (week) => between(db.from('class_occurrences')
      .select('id', { count: 'exact', head: true })
      .eq('location_id', studio.id)
      .is('cancelled_at', null), 'starts_at', week)),
    // TRIALHAND.1 — a trial a person closed as refunded is not a trial bought:
    // its paid_at stays (the payment did happen), so the status says so. The
    // column is never null (mig 762), so neq drops nothing else.
    windowCounts('trials_bought', (week) => between(db.from('trial_purchases')
      .select('id', { count: 'exact', head: true })
      .eq('location_id', studio.id)
      .neq('status', 'refunded'), 'paid_at', week)),
    windowCounts('new_contacts', (week) => between(db.from('contact_studios')
      .select('contact_id', { count: 'exact', head: true })
      .eq('location_id', studio.id), 'first_seen_at', week)),
  ])

  const snap = (dayStr, column) => (snapshots ? whole(snapshots.get(dayStr)?.[column]) : null)
  const weekAgo = day(-7)
  const pair = (now, column) => ({ now: whole(now), last_week: snap(weekAgo, column) })
  const flow = (key) => ({ this_week: flowsNow ? whole(flowsNow[key]) : null, last_week: flowsBefore ? whole(flowsBefore[key]) : null })
  const window = (counts) => counts ?? { this_week: null, last_week: null }

  // Oldest first, ending on today's own figure: the live count, else tonight's row.
  const activeNow = whole(standing?.active) ?? snap(today, 'active_recurring')
  const trend = []
  for (let weeks = TREND_WEEKS - 1; weeks >= 1; weeks -= 1) {
    trend.push({ date: day(-7 * weeks), active: snap(day(-7 * weeks), 'active_recurring') })
  }
  trend.push({ date: today, active: activeNow })

  return {
    date: today,
    studio: { id: studio.id, name: studio.name },
    this_week: { from: thisWeek.from, to: thisWeek.to },
    last_week: { from: lastWeek.from, to: lastWeek.to },
    members: {
      active: { now: activeNow, last_week: snap(weekAgo, 'active_recurring') },
      paused: pair(standing?.paused, 'paused'),
      behind: pair(standing?.behind, 'behind'),
      // Pack holders have no live read of their own here: tonight's row against last week's.
      pack_holders: { now: snap(today, 'class_packs'), last_week: snap(weekAgo, 'class_packs') },
      trend,
      joined: flow('joined'),
      cancelled: flow('cancelled'),
      pauses_started: flow('pausesStarted'),
      pauses_ended: flow('pausesEnded'),
      newly_behind: flow('newlyBehind'),
      cleared: flow('cleared'),
    },
    activity: {
      class_visits: window(visits),
      classes_run: window(classes),
      trials_bought: window(trials),
      new_contacts: window(contacts),
    },
    unknown_reads: unknown,
  }
}
