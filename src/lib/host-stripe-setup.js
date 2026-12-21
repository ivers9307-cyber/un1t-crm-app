// HOSTSETUP.1 — a host's Stripe account, made once and read from one place.
//
// Three doors start a host's Stripe setup: staff (POST /api/hosts/[id]/stripe/
// connect), the emailed token page (POST /api/public/host-connect/[token]/
// start) and the host's own portal (POST /api/host/stripe/connect). Each used
// to hold its own copy of "create the account if there is none, save its id".
// Two presses, two tabs, or a host and a staff member at the same minute could
// each see no account and each make one; the second save then overwrote the
// first, leaving an orphan account at Stripe.
//
// `ensureHostConnectedAccount` is the one rule, shaped as ensureHostCustomer
// (host-hire-stripe.js) is:
//   1. Stripe is asked with an idempotency key made from the host's id and a
//      short hash of what is sent that can change (the name and the email),
//      so a second call inside Stripe's idempotency window (24 hours) is
//      answered with the FIRST call's account. That covers the double press
//      and the case where Stripe made the account and our row write then
//      failed: the retry gets the same account back and writes it. An edited
//      name or email makes a new key, so Stripe never refuses the old key for
//      carrying different parameters.
//      Stripe also remembers a FAILURE under a key: a 5xx is replayed to every
//      later call for 24 hours. So a call that fails with a Stripe API error
//      (5xx) or an idempotency error is tried ONCE more under a second, fixed
//      key (`…:retry`). A later press takes the same two steps and lands on
//      the same account. Never a loop; a refused request (4xx) is not retried.
//   2. The id is written only where the row still holds none
//      (stripe_connected_account_id IS NULL). When another request wrote
//      first, the row is read again and the STORED id wins.
// Nothing here logs or returns anything but the account id, and the id never
// leaves the server (the portal's own pages never show it).
//
// What is ready is never decided here from a return address: `hostPaymentsState`
// reads the stored facts (kept by the account.updated webhook), and
// `refreshHostStripeStatus` is the live read the staff sync route and the
// token page already do, for a host who has an account that cannot charge yet.

import { createHash } from 'node:crypto'
import { createConnectedAccount, createOnboardingLink, retrieveAccountStatus } from './payments/stripe-connect'
import { registerCheckoutDomainsForAccount } from './payments/apple-pay-domains'
import { PROVIDER_STRIPE_CONNECT, resolvePaymentProvider } from './event-hosts'
import { logWarn } from './log'

/**
 * The idempotency key for a host's one connected account: the host's id and a
 * short hash of the name and email as they are sent to Stripe.
 * @param {{ id: string, name?: string|null, email?: string|null }} host
 */
export function hostAccountIdempotencyKey(host) {
  const sent = JSON.stringify([host?.name || '', host?.email || ''])
  return `host-connect-account:${host.id}:${createHash('sha256').update(sent).digest('hex').slice(0, 16)}`
}
const RETRY_SUFFIX = ':retry'

/** A failure Stripe will replay under the same key: its own 5xx, or its refusal of the key itself. Never a refused request (4xx). */
export function isReplayedStripeFailure(err) {
  if (!err) return false
  if (err.type === 'StripeIdempotencyError') return true
  const status = Number(err.statusCode)
  if (Number.isFinite(status)) return status >= 500
  return err.type === 'StripeAPIError'
}

/** How long the portal home waits on Stripe before it renders from the stored row. */
export const HOST_STRIPE_STATUS_TIMEOUT_MS = 4000
/** A row written this recently is not asked about at Stripe again. */
export const HOST_STRIPE_STATUS_FRESH_MS = 60_000

/** Is this host on the Stripe rail at all? A Revolut host has no Stripe setup. */
export function hostOnStripeRail(host) {
  return !!host && resolvePaymentProvider(host) === PROVIDER_STRIPE_CONNECT
}

/**
 * Where the host's payments setup stands, from the stored row alone. Pure.
 * @param {{ payment_provider?: string, stripe_connected_account_id?: string|null, charges_enabled?: boolean }|null} host
 * @returns {'not_applicable'|'none'|'started'|'ready'}
 *   not_applicable: not on the Stripe rail; none: no account yet;
 *   started: an account that cannot take a payment yet; ready: it can.
 */
export function hostPaymentsState(host) {
  if (!hostOnStripeRail(host)) return 'not_applicable'
  if (!host.stripe_connected_account_id) return 'none'
  return host.charges_enabled === true ? 'ready' : 'started'
}

/**
 * The host's connected account id, created on first use and never twice (see
 * the header). Throws when Stripe or the database refuses; the caller answers
 * with its own fixed text.
 * @param {object} db  service-role client
 * @param {{ id: string, name?: string, email?: string|null, stripe_connected_account_id?: string|null }} host
 * @returns {Promise<string>}
 */
export async function ensureHostConnectedAccount(db, host) {
  if (host.stripe_connected_account_id) return host.stripe_connected_account_id
  const params = { name: host.name, email: host.email, hostId: host.id }
  const key = hostAccountIdempotencyKey(host)
  let accountId
  try {
    accountId = await createConnectedAccount({ ...params, idempotencyKey: key })
  } catch (err) {
    if (!isReplayedStripeFailure(err)) throw err
    // Once, under the second key (see the header). Its own failure is thrown.
    accountId = await createConnectedAccount({ ...params, idempotencyKey: `${key}${RETRY_SUFFIX}` })
  }
  const { data, error } = await db
    .from('event_hosts')
    .update({ stripe_connected_account_id: accountId })
    .eq('id', host.id)
    .is('stripe_connected_account_id', null)
    .select('id')
  if (error) throw new Error(`ensureHostConnectedAccount: could not store the account id: ${error.message}`)
  if (data?.length) return accountId
  // Another request wrote first: its id is the host's account.
  const { data: row, error: readError } = await db
    .from('event_hosts')
    .select('stripe_connected_account_id')
    .eq('id', host.id)
    .single()
  if (readError) throw new Error(`ensureHostConnectedAccount: could not re-read the account id: ${readError.message}`)
  if (!row.stripe_connected_account_id) throw new Error('ensureHostConnectedAccount: the account id was not stored')
  return row.stripe_connected_account_id
}

/**
 * Make sure the host has an account, then mint a fresh Stripe-hosted
 * onboarding link for the browser to go to.
 * @param {object} db
 * @param {object} host  as ensureHostConnectedAccount takes it
 * @param {{ refreshUrl: string, returnUrl: string }} urls
 * @returns {Promise<string>} the onboarding URL
 */
export async function startHostStripeOnboarding(db, host, { refreshUrl, returnUrl }) {
  const accountId = await ensureHostConnectedAccount(db, host)
  return createOnboardingLink({ accountId, refreshUrl, returnUrl })
}

/**
 * The columns a live Stripe status writes on the host row. Pure. One mapping
 * for the staff sync route, the token page's read and the portal's refresh.
 * @param {{ onboarding_completed_at?: string|null }} host
 * @param {{ chargesEnabled: boolean, payoutsEnabled: boolean, detailsSubmitted: boolean, requirementsCurrentlyDue: string[] }} st
 * @param {number} [nowMs]
 */
export function hostStripeStatusUpdates(host, st, nowMs = Date.now()) {
  const updates = {
    charges_enabled: st.chargesEnabled,
    payouts_enabled: st.payoutsEnabled,
    details_submitted: st.detailsSubmitted,
    requirements_currently_due: st.requirementsCurrentlyDue,
  }
  if (st.chargesEnabled && !host?.onboarding_completed_at) {
    updates.onboarding_completed_at = new Date(nowMs).toISOString()
  }
  return updates
}

/**
 * For a host whose account cannot charge yet: ask Stripe how it stands now,
 * store the answer and hand back the host row with it applied. The webhook
 * keeps the row fresh, but a host who has just come back from Stripe should
 * not read "not finished" until it arrives. Never throws: when Stripe or the
 * write fails the host row comes back as it was stored (and a failed write
 * never shows "ready": readiness is only what the row holds).
 *
 * A page render waits on this, so the Stripe read has a deadline
 * (HOST_STRIPE_STATUS_TIMEOUT_MS, no network retries): a timeout is a failed
 * read. Nothing is asked or written under view-as (`viewOnly`: a staff member
 * looking at a host's portal), nor when the row was written in the last
 * minute (`updated_at`, which every write to the row moves, this one's
 * included), so a reload does not ask Stripe again at once.
 * @param {object} db
 * @param {object} host  the stored row (id, payment_provider, stripe_connected_account_id, charges_enabled, onboarding_completed_at, updated_at)
 * @param {{ viewOnly?: boolean, nowMs?: number }} [opts]
 * @returns {Promise<object>} the host row, refreshed when the read and the write both worked
 */
export async function refreshHostStripeStatus(db, host, { viewOnly = false, nowMs = Date.now() } = {}) {
  if (viewOnly) return host
  if (hostPaymentsState(host) !== 'started') return host
  const writtenMs = host.updated_at ? Date.parse(host.updated_at) : NaN
  if (Number.isFinite(writtenMs) && nowMs - writtenMs >= 0 && nowMs - writtenMs < HOST_STRIPE_STATUS_FRESH_MS) return host
  try {
    const st = await retrieveAccountStatus(host.stripe_connected_account_id, {
      timeoutMs: HOST_STRIPE_STATUS_TIMEOUT_MS,
      maxNetworkRetries: 0,
    })
    const updates = hostStripeStatusUpdates(host, st)
    const { error } = await db.from('event_hosts').update(updates).eq('id', host.id)
    if (error) {
      logWarn('host-stripe-setup', 'status not saved', { hostId: host.id, code: error.code ?? null })
      return host
    }
    // HOSTAPPLEPAY.1, as the sync route: best effort, never throws.
    if (st.chargesEnabled) await registerCheckoutDomainsForAccount(db, host.stripe_connected_account_id)
    const { requirements_currently_due: _due, ...shown } = updates
    return { ...host, ...shown }
  } catch (err) {
    logWarn('host-stripe-setup', 'live status unavailable', { hostId: host.id, err: err?.message })
    return host
  }
}
