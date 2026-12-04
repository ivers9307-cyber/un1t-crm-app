// GET /api/host/billing — HIREFEE.1
//
// The host's Billing page: the venue hire fee they are charged per event, the
// card on file (brand, last four, expiry), when they gave consent, and their
// own venue hire fees newest first. Every read is scoped to the signed-in
// host's id (withHostAuth → getCurrentHost); host_hire_fees and event_hosts
// carry no location_id, host_id is the boundary. A staff member viewing as the
// host may read this page (writes refuse them).
//
// 200 { success, data: { fee_cents, currency, card | null, consent_at,
//       publishable_key_present, fees: [...] } }; 401 not a host; 404 host gone.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { loadHostBilling } from '@/lib/host-billing'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withHostAuth(async ({ host, db }) => {
  const billing = await loadHostBilling(db, host.id)
  if (!billing) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  return NextResponse.json({
    success: true,
    data: { ...billing, publishable_key_present: !!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY },
  })
})
