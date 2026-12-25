// HOSTSETUP.1 — the host portal's own door to Stripe setup, shared by its two
// routes (POST /api/host/stripe/connect, GET /api/host/stripe/refresh).
//
// The session names the host; the row is read fresh by that id and nothing in
// the request can name another. Both routes spend one per-host budget, since
// each mints a Stripe Account Link (and the first may create the account).
// Stripe sends the browser back to the origin it left from, where the session
// cookie lives: the portal is served on the CRM host, the partner host and
// each tenant host, and a return to another of them would land signed out.
// The return address carries no claim: the home page reads the stored row.

import { getRequestOrigin } from './app-url'
import { checkRateLimit } from './rate-limit'
import { hostOnStripeRail, startHostStripeOnboarding } from './host-stripe-setup'

export const HOST_STRIPE_START_LIMIT = Object.freeze({ max: 10, windowMs: 15 * 60_000 })
export const HOST_STRIPE_HOME = '/host'
export const HOST_STRIPE_REFRESH = '/api/host/stripe/refresh'

const SETUP_COLS = 'id, name, email, payment_provider, stripe_connected_account_id'

/**
 * @param {object} db  service-role client
 * @param {{ id: string }} host  the session's host
 * @param {Request} request
 * @returns {Promise<{ ok: true, url: string } | { ok: false, reason: 'limited', limit: object } | { ok: false, reason: 'not_found' }>}
 *   Throws when Stripe or the database refuses.
 */
export async function hostStripeLinkForSession(db, host, request) {
  // Fails open inside checkRateLimit: a limiter that cannot be read never
  // stops a host setting up payments.
  const limit = await checkRateLimit(db, `host-stripe-start:${host.id}`, HOST_STRIPE_START_LIMIT)
  if (!limit.allowed) return { ok: false, reason: 'limited', limit }

  const { data: row, error } = await db.from('event_hosts').select(SETUP_COLS).eq('id', host.id).maybeSingle()
  if (error) throw new Error(`host stripe setup: the host row could not be read: ${error.message}`)
  // A Revolut host has no Stripe setup: the same answer as a row that is gone.
  if (!row || !hostOnStripeRail(row)) return { ok: false, reason: 'not_found' }

  const origin = getRequestOrigin(request)
  const url = await startHostStripeOnboarding(db, row, {
    refreshUrl: `${origin}${HOST_STRIPE_REFRESH}`,
    returnUrl: `${origin}${HOST_STRIPE_HOME}`,
  })
  return { ok: true, url }
}
