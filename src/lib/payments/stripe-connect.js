// Stripe Connect payment adapter (EVENTS-HOST.1 / .2).
//
// Third-party-hosted events settle here: a DIRECT charge onto the host's own
// connected account (Stripe-Account header), with a flat per-ticket booking
// fee kept by UN1T as the application_fee_amount. The host is merchant of
// record, so refunds/chargebacks debit the host and money never touches a
// UN1T balance.
//
// EVENTS-HOST.2 adds the onboarding half (create account, hosted onboarding
// link, status retrieval); EVENTS-HOST.3 the charge (createPayment via hosted
// Checkout); EVENTS-HOST.7 the refund (refundPayment on the connected account,
// with the booking-fee return handled by the operator refund route).

import { getStripe } from '../stripe'

export const provider = 'stripe_connect'

/**
 * The `payment_status` values of a Checkout Session that mean the sale is
 * settled (PAYRULES.1). One list for the status read below (getPayment) and
 * the webhook (/api/webhooks/stripe): a session can COMPLETE while still
 * 'unpaid' (a delayed method), and that settles nothing.
 */
export const SETTLED_PAYMENT_STATUSES = ['paid', 'no_payment_required']

// ── Onboarding (EVENTS-HOST.2) ───────────────────────────────────────────────

/**
 * Create a Standard connected account for a host. Standard = host gets the
 * full Stripe dashboard, is merchant of record, and Stripe bears negative-
 * balance liability — the lowest-liability posture for a platform that is not
 * a licensed payments business.
 *
 * `idempotencyKey` (HOSTSETUP.1): a caller that may run twice for one owner
 * (two presses, two tabs, a retry after its own row write failed) passes a
 * key derived from that owner, and Stripe answers the second call with the
 * account it made for the first instead of making another.
 * @returns {Promise<string>} the connected account id (acct_…)
 */
export async function createConnectedAccount({ name, email, hostId, locationId, country = 'IE', idempotencyKey }) {
  const stripe = getStripe()
  const account = await stripe.accounts.create({
    type: 'standard',
    country,
    email: email || undefined,
    business_profile: name ? { name } : undefined,
    metadata: { un1t_host_id: hostId || '', un1t_location_id: locationId || '' },
  }, idempotencyKey ? { idempotencyKey } : undefined)
  return account.id
}

/**
 * Mint a hosted-onboarding Account Link. MUST be presented inside an
 * authenticated operator session (never emailed/SMS'd) — Stripe's rule.
 * @returns {Promise<string>} the onboarding URL to redirect the browser to
 */
export async function createOnboardingLink({ accountId, refreshUrl, returnUrl }) {
  const stripe = getStripe()
  const link = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: refreshUrl,
    return_url: returnUrl,
    type: 'account_onboarding',
    collection_options: { fields: 'eventually_due' },
  })
  return link.url
}

/**
 * Pull the live onboarding/capability status. `return_url` only means the host
 * exited the flow — the truth is here (and via the account.updated webhook).
 * @returns {Promise<{ chargesEnabled: boolean, payoutsEnabled: boolean, detailsSubmitted: boolean, requirementsCurrentlyDue: string[] }>}
 */
export async function retrieveAccountStatus(accountId, { timeoutMs, maxNetworkRetries } = {}) {
  const stripe = getStripe()
  // HOSTSETUP.1: a caller with a deadline of its own (the host portal home,
  // which a page render waits on) passes `timeoutMs` and `maxNetworkRetries`;
  // left out, the call is as it always was. Request options go in the LAST
  // argument, with `undefined` for the params (see getPayment below).
  const requestOpts = {}
  if (Number.isFinite(timeoutMs)) requestOpts.timeout = timeoutMs
  if (Number.isFinite(maxNetworkRetries)) requestOpts.maxNetworkRetries = maxNetworkRetries
  const a = Object.keys(requestOpts).length > 0
    ? await stripe.accounts.retrieve(accountId, undefined, requestOpts)
    : await stripe.accounts.retrieve(accountId)
  return {
    chargesEnabled: !!a.charges_enabled,
    payoutsEnabled: !!a.payouts_enabled,
    detailsSubmitted: !!a.details_submitted,
    requirementsCurrentlyDue: a.requirements?.currently_due || [],
  }
}

// ── Charges (stubbed until the charge slice) ─────────────────────────────────

// A Checkout Session may expire 30 minutes to 24 hours after it is created,
// and Stripe refuses a value outside that. The margins (a minute inside each
// end) keep our clock's drift from Stripe's from turning into a refused
// checkout.
const SESSION_MIN_LIFE_S = 31 * 60
const SESSION_MAX_LIFE_S = 24 * 3600 - 60

/** Seconds in an ISO 8601 duration of days/hours/minutes/seconds (the shape isoDurationFromHours writes, e.g. 'PT48H'); null when it does not parse or is zero. */
function durationSeconds(raw) {
  if (typeof raw !== 'string') return null
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(raw.trim().toUpperCase())
  if (!m) return null
  const total = (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)
  return total > 0 ? total : null
}

/**
 * `expires_at` (Unix seconds) for a session that should stop taking payment
 * when the caller's hold on the sale ends (`expirePendingAfter`, an ISO 8601
 * duration): now + the hold, kept inside Stripe's 30 minutes to 24 hours.
 * null (Stripe's default of 24 hours) when there is no readable hold.
 */
function checkoutExpiresAt(expirePendingAfter, nowMs) {
  const seconds = durationSeconds(expirePendingAfter)
  if (seconds == null) return null
  return Math.floor(nowMs / 1000) + checkoutLifeSeconds(expirePendingAfter)
}

/**
 * How long a Checkout Session made for this hold takes payment, in seconds:
 * checkoutExpiresAt's own clamp, for a caller that tells a person how long
 * their link works. With no readable hold it is Stripe's own limit.
 */
export function checkoutLifeSeconds(expirePendingAfter) {
  const seconds = durationSeconds(expirePendingAfter)
  if (seconds == null) return SESSION_MAX_LIFE_S
  return Math.min(SESSION_MAX_LIFE_S, Math.max(SESSION_MIN_LIFE_S, seconds))
}

/** The buyer's address for `customer_email`, or null: Stripe refuses the whole session for a malformed one. */
function checkoutCustomerEmail(customer) {
  const email = typeof customer?.email === 'string' ? customer.email.trim() : ''
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null
}

/**
 * Create a Stripe Checkout Session as a DIRECT charge on the host's connected
 * account, with UN1T's per-ticket booking fee as the application fee. The
 * customer pays the ticket total PLUS the booking fee (two itemised lines); the
 * host receives the ticket total (less Stripe's own processing fee, which the
 * host bears under direct charges); UN1T keeps the fee. (EVENTS-HOST.3)
 *
 * Uses EMBEDDED checkout (`ui_mode: 'embedded_page'` — Stripe retired the old
 * `'embedded'` value): the buyer completes payment
 * inline on our own /event-pay page — no bounce to checkout.stripe.com. We
 * return the session's `client_secret` (as `checkoutToken`) which the browser
 * mounts via Stripe.js; there is no hosted URL. `redirect_on_completion:
 * 'if_required'` keeps card payments (incl. 3DS, handled in-widget) on-page and
 * only redirects to `return_url` for payment methods that genuinely need it, so
 * success is normally driven by the widget's onComplete + the Stripe webhook.
 * @returns {Promise<{ providerRef: string, checkoutToken: string|null, checkoutUrl: null, state: string, amountCents: number }>}
 */
export async function createPayment({
  amountCents, currency, description, returnUrl, metadata,
  connectedAccountId, applicationFeeCents = 0,
  customer, expirePendingAfter,
}) {
  if (!connectedAccountId) {
    throw new Error('Stripe Connect charge requires the host connected account id.')
  }
  const stripe = getStripe()
  const cur = String(currency || 'EUR').toLowerCase()
  const fee = Math.max(0, Number(applicationFeeCents) || 0)
  const ticketPortion = Math.max(0, Number(amountCents) - fee)

  const lineItems = [{
    price_data: { currency: cur, product_data: { name: description || 'Event entry' }, unit_amount: ticketPortion },
    quantity: 1,
  }]
  if (fee > 0) {
    lineItems.push({
      price_data: { currency: cur, product_data: { name: 'Booking fee' }, unit_amount: fee },
      quantity: 1,
    })
  }

  // STRIPERECON.1 — both optional, and a bad value is left out, never thrown:
  // losing a nicety must not lose a payment.
  const customerEmail = checkoutCustomerEmail(customer)
  const expiresAt = checkoutExpiresAt(expirePendingAfter, Date.now())

  // The callers' `idempotencyKey` is NOT passed to Stripe. Stripe refuses a
  // reused key whose parameters differ, and `expires_at` differs on every
  // call, so re-opening a checkout for the same registration would fail.
  const params = {
    mode: 'payment',
    ui_mode: 'embedded_page',
    line_items: lineItems,
    ...(customerEmail ? { customer_email: customerEmail } : {}),
    ...(expiresAt ? { expires_at: expiresAt } : {}),
    // Direct charge: the application fee is skimmed to the platform; the rest
    // stays on the host's connected account. Omitted entirely when fee is 0.
    payment_intent_data: fee > 0 ? { application_fee_amount: fee } : undefined,
    // Embedded mode rejects success_url/cancel_url. return_url is only followed
    // for redirect-based methods; cards complete inline (onComplete).
    return_url: returnUrl,
    redirect_on_completion: 'if_required',
    metadata: metadata || {},
  }
  const requestOpts = { stripeAccount: connectedAccountId }
  let session
  try {
    session = await stripe.checkout.sessions.create(params, requestOpts)
  } catch (e) {
    // An address that passed our check but Stripe refuses: the prefill is a
    // nicety, so try once more without it. Anything else is thrown as it was.
    if (!customerEmail || !(e?.code === 'email_invalid' || e?.param === 'customer_email')) throw e
    const { customer_email: _dropped, ...withoutEmail } = params
    session = await stripe.checkout.sessions.create(withoutEmail, requestOpts)
  }

  return {
    providerRef: session.id,
    checkoutToken: session.client_secret,
    checkoutUrl: null,
    state: 'pending',
    amountCents: Number(amountCents),
  }
}

/**
 * Retrieve a Checkout Session's live state (on the host's connected account).
 * @returns {Promise<{ state: string, amountCents: number|null }|null>}
 */
// STRIPEACCT.1 — a Stripe resource method is (id, params, OPTIONS) since
// stripe 23. The connected account is a request OPTION (the Stripe-Account
// header), so it always goes in the LAST argument, with `undefined` for the
// params when there are none. `retrieve(id, { stripeAccount })` sends it as a
// query parameter and Stripe refuses the call ("Received unknown parameter:
// stripeAccount"): that broke every host refund and this status read from the
// upgrade on 17 Oct 2026 until 2 Dec 2026. Guard: stripe-connect.wire.test.js
// runs the real library against a fake network.
// `timeoutMs` and `maxNetworkRetries` are for a caller with a deadline of its
// own (the stripe-reconcile cron); left out, the library's defaults apply.
export async function getPayment(providerRef, { connectedAccountId, timeoutMs, maxNetworkRetries } = {}) {
  if (!connectedAccountId) return null
  const stripe = getStripe()
  const requestOpts = { stripeAccount: connectedAccountId }
  if (Number.isFinite(timeoutMs)) requestOpts.timeout = timeoutMs
  if (Number.isFinite(maxNetworkRetries)) requestOpts.maxNetworkRetries = maxNetworkRetries
  const session = await stripe.checkout.sessions.retrieve(providerRef, undefined, requestOpts)
  if (!session) return null
  let state = 'pending'
  if (SETTLED_PAYMENT_STATUSES.includes(session.payment_status)) state = 'completed'
  else if (session.status === 'expired') state = 'cancelled'
  return { state, amountCents: Number.isFinite(session.amount_total) ? session.amount_total : null }
}

/**
 * Refund a Checkout Session's charge on the host's connected account (a DIRECT
 * charge). The refund debits the HOST's balance for the ticket portion. When
 * `refundApplicationFee` is set, Stripe ALSO returns UN1T's booking fee to the
 * host — used on a FULL refund so the customer is made whole and each party
 * gives back exactly what it received. A partial refund leaves the fee with
 * UN1T and comes out of the host's portion. (EVENTS-HOST.7)
 *
 * The refund attaches to the PaymentIntent, not the Checkout Session, so we
 * resolve the intent off the session first (on the connected account).
 *
 * @param {string} providerRef  the Checkout Session id (cs_…)
 * @param {object} opts
 * @param {number} opts.amountCents             refund amount in cents (partial or full)
 * @param {string} [opts.connectedAccountId]    acct_… (REQUIRED — merchant of record)
 * @param {boolean} [opts.refundApplicationFee] also refund UN1T's booking fee
 * @param {string} [opts.idempotencyKey]        Stripe idempotency key (retry-safe)
 * @returns {Promise<{ refundId: string|null }>}
 */
export async function refundPayment(providerRef, {
  amountCents, connectedAccountId, refundApplicationFee = false, idempotencyKey, refundRowId = null,
} = {}) {
  if (!connectedAccountId) {
    throw new Error('Stripe Connect refund requires the host connected account id.')
  }
  const stripe = getStripe()
  const session = await stripe.checkout.sessions.retrieve(providerRef, undefined, { stripeAccount: connectedAccountId })
  // session.payment_intent is the intent id string on an unexpanded retrieve.
  const paymentIntent = session?.payment_intent
  if (!paymentIntent) {
    throw new Error('Stripe Connect refund: session has no payment_intent (not paid).')
  }
  const amt = Math.max(0, Number(amountCents) || 0)
  const params = { payment_intent: paymentIntent }
  if (amt > 0) params.amount = amt          // omit → Stripe refunds the full remaining charge
  if (refundApplicationFee) params.refund_application_fee = true
  // REFUNDCANCEL.1 — the CRM refund row this refund belongs to. The
  // charge.refunded webhook finishes a refund whose answer was lost ONLY when
  // it finds this id on a refund in Stripe (stripe-held-refund.js), so a
  // refund made in the host's dashboard can never stand in for it.
  if (refundRowId) params.metadata = { un1t_order_refund_id: String(refundRowId) }
  const requestOpts = { stripeAccount: connectedAccountId }
  if (idempotencyKey) requestOpts.idempotencyKey = idempotencyKey
  const refund = await stripe.refunds.create(params, requestOpts)
  return { refundId: refund?.id || null }
}
