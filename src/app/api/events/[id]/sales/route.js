// /api/events/[id]/sales — W19
//
// GET — an event's live sales for the staff phone app's event screen: the
// Signups card's own "People booked" and bookings (loadEventStats), bookings
// over time (loadEventSalesSeries) and the places left. It is what the Teams
// page works out on the server for the web, behind a route, because the app
// cannot read a server page.
//
// `solos_waiting` is how many solo entrants are still waiting for a team (the
// Teams page's own rule, isSoloWaiting), a number only, so the event screen
// need not pull every entry to show its "N solo entrants waiting" way in.
// null when it could not be read.
//
// COUNTS ONLY: no money, no names, no contact details.
//
// Gate, as /api/events/[id]/stats beside it: manager+ holding `races` AT THE
// EVENT'S studio; an event outside the caller's studios is 404 (never 403, so
// ids cannot be enumerated).
//
// A failed stats read is 503: the app says "unavailable", never zeros. The two
// other parts fail on their own, as on the Teams page: `series` is null when
// bookings over time could not be read, and `places.state` is 'unknown' when
// the places left could not be counted.
//
// `places` is the reading every booking gate uses (the register route, the
// move dialog's "N left"): confirmed entries plus unpaid ones still inside the
// event's hold (holdingPlaces), summed per session. 'none' = the event has no
// limit (no session, or a session with no capacity).

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { assertLocationAccessOr404, hasRoleAtLocation } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { MANAGER_ROLES, uuidLike } from '@/lib/schemas'
import { loadEventStats } from '@/lib/event-stats'
import { loadEventSalesSeries } from '@/lib/event-sales-series'
import { loadWaveRegistrations, groupByWave } from '@/lib/registration-move'
import { sumWaveCapacity, spotsLeft } from '@/lib/event-signups'
import { holdingPlaces } from '@/lib/entry-policy'
import { isSoloWaiting } from '@/lib/find-team'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
const forbidden = () => NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
const unavailable = () => NextResponse.json({ success: false, error: 'Unavailable' }, { status: 503 })

/** The places left across the event's sessions, by the booking gates' own count. */
async function readPlaces(db, race, nowMs) {
  const waves = Array.isArray(race.waves) ? race.waves : []
  const capacity = sumWaveCapacity(waves)
  if (capacity === null) return { state: 'none' }
  const unit = race.capacity_mode === 'people' ? 'people' : 'teams'
  const { rows, error } = await loadWaveRegistrations(db, waves.map((w) => w.id))
  if (error) return { state: 'unknown', capacity, unit }
  const byWave = groupByWave(holdingPlaces(rows, nowMs, race))
  let left = 0
  for (const w of waves) left += spotsLeft(w.capacity, byWave.get(w.id) || [], unit, { held: true }) || 0
  return { state: 'known', capacity, unit, left }
}

const SOLO_PAGE = 1000
const SOLO_MAX_PAGES = 10

/**
 * How many solo entrants are waiting for a team, or null when unreadable. A
 * narrow read (the flagged rows only), paged; isSoloWaiting decides.
 */
async function countSolosWaiting(db, eventId) {
  let n = 0
  for (let page = 0; page < SOLO_MAX_PAGES; page += 1) {
    const from = page * SOLO_PAGE
    const { data, error } = await db
      .from('race_registrations')
      .select('id, status, looking_for_team')
      .eq('race_event_id', eventId)
      .eq('looking_for_team', true)
      .order('id', { ascending: true })
      .range(from, from + SOLO_PAGE - 1)
    if (error) return null
    const batch = Array.isArray(data) ? data : []
    n += batch.filter(isSoloWaiting).length
    if (batch.length < SOLO_PAGE) return n
  }
  return n
}

export const GET = withAuth(
  { permission: null, location: false, allow: (user) => hasPermissionAtAnyLocation(user, 'races'), forbiddenMessage: 'Forbidden' },
  async ({ user, db, params }) => {
    const id = params?.id
    if (!uuidLike.safeParse(id).success) return notFound()

    const { data: race, error: raceErr } = await db
      .from('race_events')
      .select('id, location_id, capacity_mode, entry_policy, waves:race_waves ( id, capacity )')
      .eq('id', id)
      .maybeSingle()
    if (raceErr) {
      logWarn('event-sales', 'event read failed', { err: raceErr, eventId: id })
      return unavailable()
    }
    if (!race?.location_id) return notFound()
    const guard = assertLocationAccessOr404(user, race.location_id)
    if (guard) return guard
    if (!hasPermissionForLocation(user, race.location_id, 'races') || !hasRoleAtLocation(user, race.location_id, MANAGER_ROLES)) {
      return forbidden()
    }

    // Bookings only: the page views, waitlist and funnel are not shown here.
    const result = await loadEventStats(db, race.id, { bookingsOnly: true })
    if (!result.ok) {
      logWarn('event-sales', 'stats read failed', { err: result.error, eventId: race.id })
      return unavailable()
    }

    let series = null
    try {
      const seriesRes = await loadEventSalesSeries(db, race.id)
      if (seriesRes.ok) series = seriesRes.series
      else logWarn('event-sales', 'bookings over time unavailable', { reason: seriesRes.reason, err: seriesRes.error, eventId: race.id })
    } catch (e) {
      logWarn('event-sales', 'bookings over time failed', { err: e, eventId: race.id })
    }

    let places = { state: 'unknown' }
    try {
      places = await readPlaces(db, race, Date.now())
    } catch (e) {
      logWarn('event-sales', 'places left failed', { err: e, eventId: race.id })
    }

    let solosWaiting = null
    try {
      solosWaiting = await countSolosWaiting(db, race.id)
    } catch (e) {
      logWarn('event-sales', 'solo count failed', { err: e, eventId: race.id })
    }

    return NextResponse.json({
      success: true,
      data: {
        people: result.stats.people,
        bookings: result.stats.bookings,
        capped: result.stats.capped === true,
        places,
        series,
        solos_waiting: solosWaiting,
      },
    })
  },
)
