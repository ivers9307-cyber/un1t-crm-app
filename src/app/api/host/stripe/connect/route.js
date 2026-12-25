// POST /api/host/stripe/connect — HOSTSETUP.1
//
// The signed-in host starts, or carries on with, their own Stripe setup from
// the portal home: their connected account is made if there is none (once:
// ensureHostConnectedAccount) and a fresh Stripe-hosted onboarding link comes
// back for the browser to go to. The link is minted inside the host's own
// session and never emailed (Stripe's rule).
//
// Only the session's own host, read by its id. Any signed-in login of the
// host may press: a host's logins have no roles. Refused under view-as (403
// view_only), as the billing routes are: a staff member looking at the portal
// does not start a host's Stripe account (staff have their own button in
// Settings, Hosts). A host on the Revolut rail is 404.
//
// 200 { success, data: { url } }; 401 not a host; 403 view_only; 404 not a
// Stripe host; 429 over the per-host budget; 502 Stripe or the save failed
// (never Stripe's own text).
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { rateLimitResponse } from '@/lib/rate-limit'
import { hostStripeLinkForSession } from '@/lib/host-stripe-portal'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withHostAuth(async ({ session, host, db, request }) => {
  if (session.impersonatedBy) return NextResponse.json({ success: false, error: 'view_only' }, { status: 403 })

  let out
  try {
    out = await hostStripeLinkForSession(db, host, request)
  } catch (err) {
    logError('host-stripe-connect', 'host portal Stripe setup failed', { hostId: host.id, err: err?.message })
    return NextResponse.json({ success: false, error: 'Stripe setup could not be started. Try again.' }, { status: 502 })
  }
  if (out.ok) return NextResponse.json({ success: true, data: { url: out.url } })
  if (out.reason === 'limited') return rateLimitResponse(out.limit)
  return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
})
