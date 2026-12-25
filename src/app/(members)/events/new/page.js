import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import RaceEventForm from '@/components/RaceEventForm'
import { eventOwnerOptions } from '@/lib/event-owner'

export const dynamic = 'force-dynamic'

export default async function NewRacePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'races')) redirect('/')

  // EVENT-OWNER.1 — the owner starts as the active studio and can be changed
  // to another studio of the org where this user runs events. An active
  // studio the picker cannot offer (a host anchor) keeps the old fixed owner.
  const offered = eventOwnerOptions(user, { organizationId: user.activeLocation?.organization_id || null })
  const ownerOptions = offered.some((o) => o.id === user.activeLocation?.id) ? offered : []

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <Link href="/events" className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text md:min-h-0">
        <ArrowLeft size={16} aria-hidden="true" /> Back to events
      </Link>
      <PageHeader
        title="New event"
        context="A race, workshop, seminar, open day, masterclass or lead form. Customers sign up on a public page, and the type you pick decides what it asks."
      />
      <RaceEventForm
        locationId={user.activeLocation?.id}
        ownerName={user.activeLocation?.name || null}
        ownerOptions={ownerOptions}
      />
    </div>
  )
}
