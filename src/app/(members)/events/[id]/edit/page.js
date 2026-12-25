import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { redirect, notFound } from 'next/navigation'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess, hasRoleAtLocation } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import RaceEventForm from '@/components/RaceEventForm'
import { eventOwnerOptions } from '@/lib/event-owner'
import { ADMIN_ROLES } from '@/lib/schemas'

export const dynamic = 'force-dynamic'

export default async function EditRacePage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // PAGEGATES.1 — coarse pre-check only; the decision is at the event's
  // location below, the same one every /api/events/[id]* route makes.
  if (!hasPermissionAtAnyLocation(user, 'races')) redirect('/')

  const db = createServerClient()
  // CRITICAL: pull waves alongside the race. `select('*')` only
  // returns race_events columns; without the explicit waves join,
  // the form receives race.waves = undefined and treats every save
  // as "no existing waves", which causes the diff-and-apply path
  // in /api/events/[id] to delete + re-insert ALL waves on every
  // edit. Operators saw this as "my new wave didn't save" because
  // their existing capacity / label values were also being wiped.
  const { data: race } = await db
    .from('race_events')
    .select(`
      *,
      waves:race_waves ( id, start_time, capacity, label, display_order )
    `)
    .eq('id', params.id)
    .single()

  if (!race) notFound()
  if (assertLocationAccess(user, race.location_id)) notFound()
  if (!hasPermissionForLocation(user, race.location_id, 'races')) redirect('/')

  // EVENT-OWNER.1 — an admin here may move a non-host event to another studio
  // where they are also an admin (PUT /api/events/[id] re-judges it). Everyone
  // else sees the owning studio, read-only.
  const ownerLoc = (user.locations || []).find((l) => l.id === race.location_id) || null
  const canMove = !race.host_id && hasRoleAtLocation(user, race.location_id, ADMIN_ROLES)
  const ownerOptions = canMove
    ? eventOwnerOptions(user, { organizationId: ownerLoc?.organization_id || null, requireAdmin: true })
    : []

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <Link href="/events" className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text md:min-h-0">
        <ArrowLeft size={16} aria-hidden="true" /> Back to events
      </Link>
      <PageHeader title="Edit event" context={race.name} />
      <RaceEventForm race={race} locationId={race.location_id} ownerName={ownerLoc?.name || null} ownerOptions={ownerOptions} />
    </div>
  )
}
