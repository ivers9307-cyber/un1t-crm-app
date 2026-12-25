// GET /api/host/stripe/refresh — HOSTSETUP.1
//
// Stripe sends the host's browser here when an onboarding link has expired or
// was already used. A fresh link is minted for the session's own host and the
// browser goes on to it. Everything else (signed out, view-as, not a Stripe
// host, over the budget, Stripe down) goes back to the portal home, which
// shows the button again; signed out, the home sends them to sign in.
//
// This route never creates an account by being visited with nothing to carry
// on: a host with no account is sent home to press the button.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { getRequestOrigin } from '@/lib/app-url'
import { hostStripeLinkForSession, HOST_STRIPE_HOME } from '@/lib/host-stripe-portal'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const home = (request) => NextResponse.redirect(`${getRequestOrigin(request)}${HOST_STRIPE_HOME}`)

const handler = withHostAuth(async ({ session, host, db, request }) => {
  if (session.impersonatedBy || !host.stripe_connected_account_id) return home(request)
  try {
    const out = await hostStripeLinkForSession(db, host, request)
    return out.ok ? NextResponse.redirect(out.url) : home(request)
  } catch (err) {
    logError('host-stripe-refresh', 'host portal Stripe link failed', { hostId: host.id, err: err?.message })
    return home(request)
  }
})

// A browser is on the other end: a lapsed session goes to the portal (and so
// to sign-in), not to a JSON 401.
export async function GET(request, ctx) {
  const res = await handler(request, ctx)
  return res.status === 401 ? home(request) : res
}
