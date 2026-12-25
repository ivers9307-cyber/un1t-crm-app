// /events/[id]/control — Race-day operator interface (mig 082).
// Repurposed from /events/[id]/race; sources race_registrations
// instead of bookings.

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { Tv } from 'lucide-react'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { PageHeader, Button } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import RaceControlPanel from '@/components/RaceControlPanel'
import { getLocationBranding } from '@/lib/location-branding'

export const dynamic = 'force-dynamic'

export default async function RaceControlPage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // PAGEGATES.1 — coarse pre-check only; the decision is at the event's
  // location below, the same one the control-board and race routes make.
  if (!hasPermissionAtAnyLocation(user, 'races')) redirect('/')

  const db = createServerClient()
  const { data: race } = await db
    .from('race_events')
    .select('id, name, slug, location_id, race_date, start_time, active, kind')
    .eq('id', params.id)
    .single()

  if (!race) notFound()
  if (assertLocationAccess(user, race.location_id)) notFound()
  if (!hasPermissionForLocation(user, race.location_id, 'races')) redirect('/')

  // Mig 122 (E7): the race-day control panel is race-specific by
  // design — start/finish/reset workflow for live race timing. For
  // other event kinds (workshop, seminar, etc.) we redirect back
  // to the event detail page so the operator never lands on a UI
  // that can't do anything useful.
  if (race.kind && race.kind !== 'race') {
    redirect(`/events/${params.id}/edit`)
  }

  // W1.S2 — the event location's brand labels verified members on the board.
  const { companyName: brand } = await getLocationBranding(db, race.location_id)

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title={race.name}
        context={[
          'Race control',
          formatRecordDay(race.race_date, null, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
          race.start_time && `first wave ${race.start_time.slice(0, 5)}`,
          'refreshes every 2 seconds',
        ].filter(Boolean).join(' · ')}
        action={race.slug && (
          <Button
            as={Link}
            variant="secondary"
            icon={Tv}
            className="max-md:h-11"
            href={`/event/${race.slug}/display`}
            target="_blank"
            rel="noopener noreferrer"
            title="Public TV-friendly board for the studio screen"
          >
            Open TV view
          </Button>
        )}
      />
      <RaceControlPanel raceId={race.id} brand={brand} />
    </div>
  )
}
