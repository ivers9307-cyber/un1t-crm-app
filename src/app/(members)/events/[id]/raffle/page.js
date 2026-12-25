// /events/[id]/raffle — RAFFLE.1: the till, the sales list and the draw for a
// charity event's raffle. Same gate as the donations page: races at the
// event's studio; another studio's event is a 404.

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import RafflePanel from '@/components/raffle/RafflePanel'
import { ArrowLeft } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default async function EventRafflePage(props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermissionAtAnyLocation(user, 'races')) redirect('/')

  const db = createServerClient()
  const { data: race } = await db
    .from('race_events')
    .select('id, name, location_id')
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
      <PageHeader title="Raffle" context={race.name} />
      <RafflePanel raceId={race.id} />
    </div>
  )
}
