// /events/[id]/donations — staff view of an event's card donations: totals,
// the list, the CSV hand-over for the charity and "Mark as refunded".

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import EventDonationsList from '@/components/EventDonationsList'
import { hasRoleAtLocation } from '@/lib/role-at-location'
import { formatRecordDay } from '@/lib/record-time'
import { MANAGER_ROLES } from '@/lib/schemas'
import { ArrowLeft } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default async function EventDonationsPage(props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // PAGEGATES.1 — coarse pre-check only; the decision is at the event's
  // location below, the same one every donations route makes.
  if (!hasPermissionAtAnyLocation(user, 'races')) redirect('/')

  const db = createServerClient()
  const { data: race } = await db
    .from('race_events')
    .select('id, name, location_id, race_date')
    .eq('id', params.id)
    .single()
  if (!race) notFound()

  if (assertLocationAccess(user, race.location_id)) notFound()
  if (!hasPermissionForLocation(user, race.location_id, 'races')) redirect('/')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <Link href="/events" className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text md:min-h-0">
        <ArrowLeft size={16} aria-hidden="true" /> Back to events
      </Link>
      <PageHeader
        title="Donations"
        context={[race.name, formatRecordDay(race.race_date, null, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(' · ')}
      />
      {/* Mark as refunded calls POST /api/events/[id]/donations/[donationId]/refunded,
          which requires MANAGER_ROLES at the event's studio. */}
      <EventDonationsList
        raceId={race.id}
        canMarkRefunded={hasRoleAtLocation(user, race.location_id, MANAGER_ROLES)}
      />
    </div>
  )
}
