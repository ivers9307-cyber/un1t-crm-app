// /events/promo-codes — operator management of event checkout discount codes
// (EVENTS-PROMO.1). Lists the active location's codes and offers a create
// form + per-row activate/delete. The money-path (validation + redemption on
// the public register route) is untouched by this surface — this is admin CRUD
// only, backed by /api/promo-codes.
//
// Gated identically to the API it drives: Manager+ AND the `races` permission
// (a discount is a money lever, so it sits at the same level as the events
// surface it applies to). Non-managers with `races` can still see /events but
// not this page — they'd only get 403s from the CRUD API.

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { MANAGER_ROLES } from '@/lib/schemas'
import { PageHeader } from '@/components/ui'
import PromoCodesManager from '@/components/PromoCodesManager'

export const dynamic = 'force-dynamic'

export default async function PromoCodesPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // Same gate as /api/promo-codes: Manager+ with the events (`races`) key.
  if (!MANAGER_ROLES.includes(user.role) || !hasPermission(user, 'races')) redirect('/')

  const activeLocationId = user.activeLocation?.id || null

  // Own-location events only for the picker + the Scope column's name map. A
  // promo code can only be tied to an event at THIS location (the POST route
  // rejects a cross-location event_id), so shared events owned elsewhere are
  // deliberately excluded — offering them would just produce a 400 on submit.
  let events = []
  if (activeLocationId) {
    const { data } = await createServerClient()
      .from('race_events')
      .select('id, name, race_date, kind, active')
      .eq('location_id', activeLocationId)
      .order('race_date', { ascending: false })
    events = data || []
  }

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <Link href="/events" className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text md:min-h-0">
        <ArrowLeft size={16} aria-hidden="true" /> Back to events
      </Link>
      <PageHeader
        title="Promo codes"
        context="Discount codes customers can enter at event checkout. Tie a code to one event, or let it work on any event at this location."
      />
      <PromoCodesManager events={events} />
    </div>
  )
}
