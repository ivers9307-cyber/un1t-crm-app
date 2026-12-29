// GET /api/mobile/host-events — "My events" in the staff app (HOSTAPP.1): the
// events run by the host this staff login is linked to, in the shape the
// studio's events list has (shapeEventForList). host_id is the whole scope: it
// comes from the session, never the request. Also the studios a new event may be
// held at.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { EVENT_LIST_COLUMNS, loadWaitingCounts, shapeEventForList } from '@/lib/event-list-facts'
import { eventToday } from '@/lib/event-day'
import { listVenueStudios } from '@/lib/event-venue-studio'
import { orderEventsForBrowse } from '@shared/events'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withHostAuth(async ({ host, db }) => {
  const { data, error } = await db
    .from('race_events')
    .select(EVENT_LIST_COLUMNS)
    .eq('host_id', host.id)
    .order('race_date', { ascending: false })
    .limit(200)
  if (error) {
    logError('host-app', 'events read failed', { err: error, hostId: host.id })
    return NextResponse.json({ success: false, error: 'Your events could not be read. Try again.' }, { status: 500 })
  }
  const rows = data || []
  const now = Date.now()
  const todayById = new Map(rows.map((r) => [r.id, eventToday(r, now)]))
  const [waiting, studios] = await Promise.all([
    loadWaitingCounts(db, rows.filter((r) => !r.race_date || r.race_date >= todayById.get(r.id)).map((r) => r.id)),
    listVenueStudios(db, host.organization_id),
  ])
  // They are all this host's: its own name on every line says nothing.
  const shaped = rows.map((r) => ({ ...shapeEventForList(r, { now, waiting }), hosted_by: null }))
  const { upcoming, past } = orderEventsForBrowse(shaped, (e) => todayById.get(e.id))
  return NextResponse.json({
    success: true,
    data: [...upcoming.map((e) => ({ ...e, is_upcoming: true })), ...past.map((e) => ({ ...e, is_upcoming: false }))],
    studios,
  })
}, { app: true })
