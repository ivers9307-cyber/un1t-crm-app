// POST /api/webhooks/stripe-platform — Stripe events on the PLATFORM account
// (HIREFEE.2).
//
// Venue hire fees are charged on the platform account (host-hire-stripe.js),
// so their charge.refunded events never reach /api/webhooks/stripe, which is
// the Connect endpoint (events on connected accounts). Register a SEPARATE
// endpoint in the Stripe dashboard pointing here, listening to events on
// your account (NOT connected accounts), with only `charge.refunded`. Its
// signing secret is STRIPE_PLATFORM_WEBHOOK_SECRET, with no fallback: until it
// is set every delivery answers 500 with a logged error and nothing is done.
//
// charge.refunded: the charge's PaymentIntent names the venue hire fee
// (host_hire_fees.stripe_payment_intent_id; no fee → some other platform
// charge, 200). Stripe's CUMULATIVE amount_refunded is written through the
// same guarded-upward write as the staff refund route
// (raiseHireFeeRefundedTotal): it only ever raises the total, so a redelivery
// or an older event delivered late changes nothing. When this webhook is the
// writer that raises the total it stamps refunded_at and records the reason
// 'Refunded in Stripe' (a staff refund it beat is re-labelled by the staff
// route). Nobody is notified; no sale alert.
//
// A fee row that IS matched but whose charge is not recorded yet (outstanding,
// charging, pending, retry_scheduled) answers 500, logged with logWarn, so
// Stripe retries until the charge is recorded. A waived, skipped or refunded
// row, and a total not higher than the recorded one, answer 200.
//
// Limit: the fee is found by host_hire_fees.stripe_payment_intent_id. A charge
// whose fee row has no intent id recorded yet (the attempt died before
// writing it) cannot be told apart from an unrelated platform charge, so it
// answers 200 and is not retried; the staff refund route records Stripe's
// total the next time anyone refunds that fee.
//
// Answers: 400 bad signature; 500 secret unset, a database error while
// recording, or a fee not settled yet (so Stripe retries); otherwise 200
// { success: true }, including a connected-account event sent here by mistake
// (event.account set) and every event type other than charge.refunded, which
// are ignored.

import { NextResponse } from 'next/server'
import { verifyStripePlatformWebhook, isStripePlatformWebhookConfigured } from '@/lib/stripe'
import { createServerClient } from '@/lib/supabase'
import { recordHireFeeRefundFromStripe } from '@/lib/host-hire-fee-refund-sync'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG_MODULE = 'stripe-platform-webhook'
const ok = () => NextResponse.json({ success: true })

export async function POST(request) {
  if (!isStripePlatformWebhookConfigured()) {
    logError(LOG_MODULE, 'STRIPE_PLATFORM_WEBHOOK_SECRET is not set; delivery refused, nothing recorded', {})
    return NextResponse.json({ success: false, error: 'Platform webhook is not configured' }, { status: 500 })
  }

  let event
  try {
    const rawBody = await request.text()
    event = verifyStripePlatformWebhook(rawBody, request.headers.get('stripe-signature') || '')
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid Stripe signature' }, { status: 400 })
  }

  // A connected account's event does not belong on this endpoint.
  if (event.account) return ok()
  if (event.type !== 'charge.refunded') return ok()

  const charge = /** @type {any} */ (event.data?.object)
  const pi = charge?.payment_intent
  const paymentIntentId = typeof pi === 'string' ? pi : (pi && typeof pi === 'object' ? pi.id : null)
  if (!paymentIntentId) return ok()

  let result
  try {
    result = await recordHireFeeRefundFromStripe(createServerClient(), { paymentIntentId, amountRefunded: charge.amount_refunded })
  } catch (err) {
    logError(LOG_MODULE, 'could not record a venue hire fee refund; Stripe will retry', {
      eventId: event.id, chargeId: charge?.id ?? null, code: /** @type {any} */ (err)?.code ?? 'threw',
    })
    return NextResponse.json({ success: false, error: 'Could not record the refund' }, { status: 500 })
  }

  if (result.outcome === 'not_settled') {
    logWarn(LOG_MODULE, 'a refund arrived for a venue hire fee whose charge is not recorded yet; Stripe will retry', {
      eventId: event.id, chargeId: charge?.id ?? null,
    })
    return NextResponse.json({ success: false, error: 'The fee is not settled yet' }, { status: 500 })
  }
  if (result.outcome === 'ambiguous') {
    logError(LOG_MODULE, 'two venue hire fees hold one PaymentIntent; refund not recorded', { eventId: event.id, chargeId: charge?.id ?? null })
  } else if (result.outcome === 'invalid' || result.outcome === 'not_charged') {
    logWarn(LOG_MODULE, 'venue hire fee refund not recorded', { eventId: event.id, chargeId: charge?.id ?? null, outcome: result.outcome })
  }
  return ok()
}
