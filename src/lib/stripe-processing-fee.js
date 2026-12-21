// HOSTEARN.1 — what Stripe took for processing one host event payment.
//
// A host's event payment is a DIRECT charge on the host's own Stripe account:
// Stripe's processing fee comes out of the HOST's balance, so a host's net is
// not known without it. The only honest source is Stripe's own record of the
// charge, its balance transaction. This module reads that once, when a payment
// completes, and stores it on race_payments.provider_fee_cents (mig 919).
//
// The fee is never worked out from a percentage. Anything short of Stripe's
// own figure (no charge yet, no balance transaction yet, a balance in another
// currency, a failed read or write) leaves the column NULL, which every reader
// shows as "not recorded" (host-revenue.js). Nothing here throws: a payment
// has already completed, and its fee is information, not part of settling it.

import { getStripe } from './stripe'
import { logWarn } from './log'

const SCOPE = 'stripe-processing-fee'
const STRIPE_RAIL = 'stripe_connect'
// One read's limit. A fee is information: a slow Stripe leaves it unrecorded
// (the backfill passes the payment and can be run again) rather than holding
// a webhook or a backfill page past its own deadline.
const READ_TIMEOUT_MS = 10_000

/**
 * The processing fee in a Stripe balance transaction, in minor units, or null
 * when it cannot be read as a fee in `currency`. A balance transaction's `fee`
 * also holds the platform's booking fee (fee_details type application_fee),
 * which the BUYER paid on top and is not a cost of the host's ticket, so the
 * answer is the sum of every other fee line (Stripe's fee and any tax on it).
 * Pure.
 */
export function processingFeeFromBalanceTransaction(bt, currency) {
  if (!bt || typeof bt !== 'object' || !Array.isArray(bt.fee_details)) return null
  const want = String(currency || '').toLowerCase()
  if (!want || String(bt.currency || '').toLowerCase() !== want) return null
  let total = 0
  for (const d of bt.fee_details) {
    if (d?.type === 'application_fee') continue
    const amount = Number(d?.amount)
    if (!Number.isInteger(amount) || amount < 0) return null
    if (String(d?.currency || '').toLowerCase() !== want) return null
    total += amount
  }
  return total
}

/** Whether a payment is one whose fee Stripe can be asked for. Pure. */
function feeReadable(payment) {
  if (!payment?.id || payment.payment_provider !== STRIPE_RAIL) return false
  if (!payment.payment_provider_ref || !payment.connected_account_id) return false
  return Number(payment.amount_cents) > 0
}

// One Stripe read: the payment's Checkout Session with its charge's balance
// transaction. Throws what Stripe throws.
async function fetchProcessingFee(client, payment) {
  // The connected account is a request OPTION: it goes in the LAST argument
  // (STRIPEACCT.1).
  const session = await client.checkout.sessions.retrieve(
    payment.payment_provider_ref,
    { expand: ['payment_intent.latest_charge.balance_transaction'] },
    { stripeAccount: payment.connected_account_id, timeout: READ_TIMEOUT_MS },
  )
  const bt = session?.payment_intent?.latest_charge?.balance_transaction
  return processingFeeFromBalanceTransaction(bt, payment.currency)
}

/**
 * FEEBACKFILL.1 — read a payment's processing fee from Stripe and store
 * NOTHING: the preview half of the backfill. `reason` says why there is no
 * fee: 'not_eligible' (not a Stripe Connect payment with something paid),
 * 'not_readable' (Stripe has no usable balance transaction) or 'read_failed'
 * (the call to Stripe failed). Never throws.
 *
 * @param {object} payment  the same shape recordStripeProcessingFee takes
 * @param {{ stripe?: object }} [deps]
 * @returns {Promise<{ fee: number|null, reason: string|null }>}
 */
export async function readStripeProcessingFee(payment, { stripe = null } = {}) {
  if (!feeReadable(payment)) return { fee: null, reason: 'not_eligible' }
  try {
    const fee = await fetchProcessingFee(stripe || getStripe(), payment)
    return fee === null ? { fee: null, reason: 'not_readable' } : { fee, reason: null }
  } catch (e) {
    logWarn(SCOPE, 'processing fee preview read failed', { err: e, paymentId: payment.id })
    return { fee: null, reason: 'read_failed' }
  }
}

/**
 * Read a completed Stripe Connect payment's processing fee from Stripe and
 * store it. Writes only a row whose fee is still NULL, so a repeat is
 * harmless. Returns the fee it stored, or null when it stored nothing.
 *
 * @param {object} db  service-role client
 * @param {{ id: string, payment_provider?: string, payment_provider_ref?: string, connected_account_id?: string|null, currency?: string, amount_cents?: number }} payment
 * @param {{ stripe?: object }} [deps]
 * @returns {Promise<number|null>}
 */
export async function recordStripeProcessingFee(db, payment, { stripe = null } = {}) {
  try {
    if (!feeReadable(payment)) return null
    const fee = await fetchProcessingFee(stripe || getStripe(), payment)
    if (fee === null) {
      logWarn(SCOPE, 'no processing fee readable from Stripe yet; left unrecorded', { paymentId: payment.id })
      return null
    }
    const { error } = await db
      .from('race_payments')
      .update({ provider_fee_cents: fee })
      .eq('id', payment.id)
      .is('provider_fee_cents', null)
    if (error) {
      logWarn(SCOPE, 'processing fee read but NOT stored', { err: error, paymentId: payment.id })
      return null
    }
    return fee
  } catch (e) {
    logWarn(SCOPE, 'processing fee read failed; left unrecorded', { err: e, paymentId: payment?.id || null })
    return null
  }
}
