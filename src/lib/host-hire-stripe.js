// HIREFEE.1 — the only place the venue hire fee talks to Stripe.
//
// Charges go to the PLATFORM's own Stripe account (never a connected account),
// so no call here passes a `stripeAccount` option. The hourly charge run and
// the host routes import these names; the money rules live in host-hire-fee.js.

import { getStripe } from '@/lib/stripe'
import { classifyDecline } from '@/lib/host-hire-fee'
import { logWarn } from '@/lib/log'

const idOf = (v) => (v && typeof v === 'object' ? v.id : v) || null

function feeMetadata(fee) {
  return {
    hire_fee_id: fee.id,
    race_event_id: fee.race_event_id,
    host_id: fee.host_id,
    attempt: String(fee.attempts),
  }
}

/**
 * The host's Stripe Customer id, created on first use. The write is guarded on
 * stripe_customer_id IS NULL; when another request got there first the stored
 * id wins.
 */
export async function ensureHostCustomer(db, host) {
  if (host.stripe_customer_id) return host.stripe_customer_id
  const customer = await getStripe().customers.create(
    { name: host.name, email: host.email, metadata: { un1t_host_id: host.id } },
    { idempotencyKey: `hire-customer:${host.id}` },
  )
  const { data, error } = await db
    .from('event_hosts')
    .update({ stripe_customer_id: customer.id })
    .eq('id', host.id)
    .is('stripe_customer_id', null)
    .select('id')
  if (error) throw new Error(`ensureHostCustomer: could not store the customer id: ${error.message}`)
  if (data?.length) return customer.id
  const { data: row, error: readError } = await db
    .from('event_hosts')
    .select('stripe_customer_id')
    .eq('id', host.id)
    .single()
  if (readError) throw new Error(`ensureHostCustomer: could not re-read the customer id: ${readError.message}`)
  return row.stripe_customer_id
}

/**
 * HIREFEE.2 — detach a host's old card at Stripe once the database no longer
 * holds it (replaced by a new card, or removed by staff). Call it only AFTER
 * that write succeeded. Best effort: it never throws, and a failure is logged.
 *
 * Never detached:
 *   * the same card as the new one, or no old card ('same' / 'none');
 *   * a card a fee row in `charging` has frozen for its attempt ('in_use'):
 *     a fresh attempt charges its frozen card without comparing it with the
 *     host's current card again (only a resumed attempt does), so detaching
 *     it mid-attempt could fail a charge already under way. Such a card stays
 *     attached at Stripe; it is never charged again, since every later claim
 *     takes the host's current card;
 *   * any card when that check cannot be read ('failed').
 * @param {import('@/lib/supabase').Db} db
 * @param {{ hostId: string, oldPaymentMethodId: string|null|undefined, newPaymentMethodId?: string|null }} args
 * @returns {Promise<'detached'|'same'|'none'|'in_use'|'failed'>}
 */
export async function detachReplacedCard(db, { hostId, oldPaymentMethodId, newPaymentMethodId = null }) {
  if (!oldPaymentMethodId) return 'none'
  if (oldPaymentMethodId === newPaymentMethodId) return 'same'
  try {
    const { data, error } = await db
      .from('host_hire_fees')
      .select('id')
      .eq('host_id', hostId)
      .eq('status', 'charging')
      .eq('payment_method_id', oldPaymentMethodId)
      .limit(1)
    if (error) {
      logWarn('host-hire-stripe', 'old card not detached: the charging check could not be read', { hostId, paymentMethodId: oldPaymentMethodId, code: error.code ?? null })
      return 'failed'
    }
    if (data?.length) {
      logWarn('host-hire-stripe', 'old card not detached: a charge in progress has it frozen', { hostId, paymentMethodId: oldPaymentMethodId, feeId: data[0].id })
      return 'in_use'
    }
    await getStripe().paymentMethods.detach(oldPaymentMethodId)
    return 'detached'
  } catch (err) {
    logWarn('host-hire-stripe', 'old card could not be detached at Stripe', { hostId, paymentMethodId: oldPaymentMethodId, err })
    return 'failed'
  }
}

/** A SetupIntent that saves a card for later off-session charges. */
export async function createCardSetupIntent(customerId) {
  const si = await getStripe().setupIntents.create({
    customer: customerId,
    usage: 'off_session',
    payment_method_types: ['card'],
  })
  return { clientSecret: si.client_secret }
}

/** The saved card behind a finished SetupIntent, or null if it is not this customer's succeeded card. */
export async function readSetupIntentCard(setupIntentId, customerId) {
  const stripe = getStripe()
  const si = await stripe.setupIntents.retrieve(setupIntentId)
  if (si.status !== 'succeeded' || idOf(si.customer) !== customerId) return null
  const pmId = idOf(si.payment_method)
  if (!pmId) return null
  const pm = await stripe.paymentMethods.retrieve(pmId)
  return cardFields(pm)
}

function cardFields(pm) {
  if (pm?.type !== 'card' || !pm.card) return null
  return {
    paymentMethodId: pm.id,
    brand: pm.card.brand,
    last4: pm.card.last4,
    expMonth: pm.card.exp_month,
    expYear: pm.card.exp_year,
  }
}

/**
 * HIREFEE.2 — the display fields of a card attached to THIS customer (a card
 * kept by a Pay now payment with setup_future_usage), or null when it is not
 * a card or not this customer's.
 */
export async function readCustomerCard(paymentMethodId, customerId) {
  if (!paymentMethodId) return null
  const pm = await getStripe().paymentMethods.retrieve(paymentMethodId)
  if (!customerId || idOf(pm?.customer) !== customerId) return null
  return cardFields(pm)
}

/** Every PaymentIntent of this customer that carries this fee's id in its metadata. */
export async function findFeePaymentIntents(customerId, feeId) {
  const stripe = getStripe()
  const found = []
  let startingAfter
  for (;;) {
    const page = await stripe.paymentIntents.list({
      customer: customerId,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    })
    for (const pi of page.data) {
      if (pi.metadata?.hire_fee_id === feeId) {
        found.push({ id: pi.id, status: pi.status, amount: pi.amount, metadata: pi.metadata })
      }
    }
    if (!page.has_more || page.data.length === 0) break
    startingAfter = page.data[page.data.length - 1].id
  }
  return found
}

// The raw charge attempt; chargeSavedCard wraps it with the cancel step.
async function attemptCharge({ fee, customerId, description }) {
  let pi
  try {
    pi = await getStripe().paymentIntents.create(
      {
        amount: fee.amount_cents,
        currency: String(fee.currency).toLowerCase(),
        customer: customerId,
        payment_method: fee.payment_method_id,
        off_session: true,
        confirm: true,
        payment_method_types: ['card'],
        description,
        metadata: feeMetadata(fee),
      },
      { idempotencyKey: `hire-fee:${fee.id}:${fee.attempts}` },
    )
  } catch (err) {
    if (err?.type === 'StripeCardError') {
      return {
        kind: 'declined',
        class: classifyDecline(err),
        code: err.decline_code || err.code,
        message: err.message,
        paymentIntentId: err.payment_intent?.id,
      }
    }
    throw err
  }
  if (pi.status === 'succeeded') return { kind: 'succeeded', paymentIntentId: pi.id }
  if (pi.status === 'processing') return { kind: 'processing', paymentIntentId: pi.id }
  if (pi.status === 'requires_action') {
    const error = { code: 'authentication_required' }
    return {
      kind: 'declined',
      class: classifyDecline(error),
      code: error.code,
      message: 'The card needs authentication',
      paymentIntentId: pi.id,
    }
  }
  if (pi.status === 'requires_payment_method') {
    return {
      kind: 'declined',
      class: 'retry',
      code: pi.last_payment_error?.code,
      message: pi.last_payment_error?.message,
      paymentIntentId: pi.id,
    }
  }
  // Anything else (requires_capture, canceled, ...) is not a result we can
  // judge: throw so the attempt is left for the next run.
  throw new Error(`unexpected PaymentIntent status: ${pi.status}`)
}

/**
 * Cancel an open PaymentIntent so it cannot be completed later. Best effort:
 * true when cancelled, false when there is nothing to cancel or Stripe refused.
 */
export async function cancelPaymentIntent(id) {
  if (!id) return false
  try {
    await getStripe().paymentIntents.cancel(id)
    return true
  } catch (err) {
    if (err?.code !== 'payment_intent_unexpected_state') {
      logWarn('host-hire-stripe', 'cancelPaymentIntent failed', { paymentIntentId: id, err })
    }
    return false
  }
}

/**
 * One off-session charge of the saved card. A card decline comes back as an
 * outcome; any other failure (network, 5xx, idempotency clash, unknown status)
 * throws so the caller can leave the attempt to the next run. A charge that
 * needs the cardholder's approval is cancelled so it cannot be paid twice.
 */
export async function chargeSavedCard(args) {
  const outcome = await attemptCharge(args)
  if (outcome.kind === 'declined' && outcome.class === 'needs_action' && outcome.paymentIntentId) {
    await cancelPaymentIntent(outcome.paymentIntentId)
  }
  return outcome
}

/** The metadata flag, set only here at creation, that asks /pay/confirm to keep the card. */
export const SAVE_CARD_FLAG = 'true'

/**
 * An on-session PaymentIntent the host pays by hand, confirmed in the browser
 * (so the bank's approval step can run on the page). Never off_session, never
 * confirmed here.
 *   * paymentMethodId: the host's saved card is attached; the browser confirms
 *     the intent with confirmCardPayment(clientSecret) alone. The card id is
 *     never returned: it stays on the server.
 *   * saveCard: a new card the host asked to keep: setup_future_usage
 *     'off_session' plus metadata.save_card, which /pay/confirm reads from the
 *     intent itself (never from the browser) before it saves the card.
 */
export async function createPayNowIntent({ fee, customerId, paymentMethodId = null, saveCard = false }) {
  const pi = await getStripe().paymentIntents.create({
    amount: fee.amount_cents,
    currency: String(fee.currency).toLowerCase(),
    customer: customerId,
    payment_method_types: ['card'],
    ...(paymentMethodId ? { payment_method: paymentMethodId } : {}),
    ...(saveCard && !paymentMethodId ? { setup_future_usage: 'off_session' } : {}),
    metadata: {
      ...feeMetadata(fee),
      paid_via: 'host_paid',
      ...(saveCard && !paymentMethodId ? { save_card: SAVE_CARD_FLAG } : {}),
    },
  })
  return { clientSecret: pi.client_secret, paymentIntentId: pi.id }
}

export async function retrievePaymentIntent(id) {
  const pi = await getStripe().paymentIntents.retrieve(id)
  return {
    id: pi.id,
    status: pi.status,
    amount: pi.amount,
    customer: pi.customer,
    metadata: pi.metadata,
    setup_future_usage: pi.setup_future_usage ?? null,
    payment_method: idOf(pi.payment_method),
  }
}

/**
 * Refund part or all of a charged fee on its platform PaymentIntent.
 * `metadata` (optional) is stored on the Stripe refund: the staff refund
 * route puts the fee id, the reason and who refunded there, as
 * host_hire_fees has no column for the reason.
 */
export async function refundHireFee({ paymentIntentId, amountCents, idempotencyKey, metadata }) {
  const refund = await getStripe().refunds.create(
    { payment_intent: paymentIntentId, amount: amountCents, ...(metadata ? { metadata } : {}) },
    { idempotencyKey },
  )
  return { refundId: refund.id }
}

/**
 * Stripe's running total refunded on a fee's payment, in cents: the
 * `amount_refunded` of the PaymentIntent's charge. The staff refund route
 * records this total (never "what it read plus this amount"), so a repeated
 * or concurrent refund converges on the truth. Throws when the total cannot
 * be read; the caller must not guess one.
 * @param {string} paymentIntentId
 * @returns {Promise<number>}
 */
export async function readRefundedTotal(paymentIntentId) {
  const pi = await getStripe().paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] })
  const total = pi?.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge.amount_refunded : undefined
  if (!Number.isInteger(total) || total < 0) throw new Error(`readRefundedTotal: no readable refunded total on ${paymentIntentId}`)
  return total
}
