// POST /api/host/billing/setup-intent — HIREFEE.1
//
// Starts "add a card": the host's Stripe Customer on the PLATFORM account
// (created on first use) and a card-only SetupIntent for off-session use. The
// browser confirms it with the Payment Element, then calls
// /api/host/billing/card to save it with consent. Nothing is charged.
//
// Refused under view-as (403 view_only): a staff member viewing as the host
// cannot save a card, so there is nothing for them to start (and no customer
// is created on their visit).
//
// 200 { success, data: { clientSecret } }; 401 not a host; 403 view_only.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { readHostStripeRow } from '@/lib/host-billing'
import { ensureHostCustomer, createCardSetupIntent } from '@/lib/host-hire-stripe'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withHostAuth(async ({ session, host, db }) => {
  if (session.impersonatedBy) return NextResponse.json({ success: false, error: 'view_only' }, { status: 403 })

  const row = await readHostStripeRow(db, host.id)
  if (!row) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

  const customerId = await ensureHostCustomer(db, row)
  const { clientSecret } = await createCardSetupIntent(customerId)
  return NextResponse.json({ success: true, data: { clientSecret } })
})
