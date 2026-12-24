// Check-in tab of a host's event page (HOSTCHECKIN.1): the door roster for
// one of the host's OWN events, the same page staff use at
// /events/[id]/checkin (EventCheckinClient), in the host portal's theme and
// talking to /api/host/events/[id]/checkin. The layout above renders the
// header and tabs; this page repeats the gate because a layout is never the
// only gate. Confirmed entries on the door list; unpaid and cancelled ones are
// handed over apart, for the search only (DOORMODE.1).

import { notFound, redirect } from 'next/navigation'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { loadHostEvent } from '@/lib/host-portal'
import { loadCheckinRoster } from '@/lib/event-checkin-write'
import { getLocationZone } from '@/lib/location-time'
import EventCheckinClient from '@/components/EventCheckinClient'

export const dynamic = 'force-dynamic'

// Written out, not built from DOOR_EVENT_COLUMNS: tests/host-event-columns-guard reads a
// loadHostEvent column list only as a literal. Keep it the same as that constant.
const COLUMNS = `id, host_id, kind, location_id,
  waves:race_waves ( id, start_time, label, display_order, capacity ),
  registrations:race_registrations (
    id, status, wave_id, contact_id, placed_into_registration_id,
    teams ( id, name, team_members ( id, name, email, contact_id ) )
  )`

export default async function HostEventCheckin(props) {
  const params = await props.params
  const session = await getCurrentHost()
  if (!session) redirect('/host/login')

  const db = createServerClient()
  const race = await loadHostEvent(db, session.host.id, params.id, COLUMNS)
  if (!race) notFound()

  const roster = await loadCheckinRoster(db, race)
  if (roster.error) throw roster.error
  // DOORMODE.1 — "already checked in at" is written on the event studio's
  // clock; a zone that cannot be read shows no time. An admin viewing as the
  // host sees the list with check-in switched off (the routes refuse it too).
  let zone = null
  try { zone = await getLocationZone(db, race.location_id) } catch { zone = null }

  return (
    <div className="mt-6">
      <EventCheckinClient
        eventId={race.id}
        isRace={(race.kind || 'race') === 'race'}
        registrations={roster.rows}
        others={roster.others}
        zone={zone}
        readOnly={!!session.impersonatedBy}
        apiBase={`/api/host/events/${race.id}/checkin`}
        host
      />
    </div>
  )
}
