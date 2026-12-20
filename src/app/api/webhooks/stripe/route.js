// POST /api/webhooks/stripe — Stripe Connect webhook (EVENTS-HOST.2).
//
// Register ONE endpoint in the Stripe dashboard pointing here, with "listen to
// events on connected accounts" enabled, so host account.updated, checkout,
// refund and dispute events arrive. Its signing secret is
// STRIPE_WEBHOOK_SECRET. The events to tick are listed in
// docs/architecture/INTEGRATIONS.md.
//
// Signature-verified via verifyStripeWebhook (constructEvent) on the RAW body.
// Idempotent: account.updated is a state sync (applying the same account twice
// is harmless), charge.refunded writes Stripe's CUMULATIVE amount_refunded
// absolutely (HOST-PORTAL.7), and a dispute is upserted by Stripe's dispute id
// (STRIPEDISPUTE.1), so no dedup table is needed here. A checkout session
// settles a sale only when Stripe says it is paid (a delayed method completes
// unpaid; the async_payment events then decide). Returns 200 for
// handled/unrecognised events so Stripe doesn't disable the endpoint. The
// non-2xx answers are a bad signature (400), a dispute that could not be
// recorded (500: nothing else re-sends a dispute, so Stripe's own retry is the
// only way a database or Stripe blip does not lose it), and a paid entry or
// donation whose settle FAILED (500, STRIPERECON.1: the money was taken, so
// Stripe is asked to send the event again; the stripe-reconcile cron is the
// second net).

import { NextResponse } from 'next/server'
import { verifyStripeWebhook, getStripe } from '@/lib/stripe'
import { createServerClient } from '@/lib/supabase'
import { resolveRacePaymentByProviderRef } from '@/lib/race-payments'
import { syncOrderFromRacePayment } from '@/lib/orders'
import {
  settleStripeRacePayment, releaseStripeRacePayment, settleStripeDonation, releaseStripeDonation,
} from '@/lib/stripe-checkout-settle'
import { refundPatchFromCharge } from '@/lib/stripe-refund-sync'
import { STRIPE_DISPUTE_EVENTS, recordStripeDispute } from '@/lib/stripe-disputes'
import { finishHeldStripeRefund } from '@/lib/stripe-held-refund'
import { resolveClassBookingPaymentByRef, markClassBookingPaymentStatus } from '@/lib/class-booking-payments'
import { alertClassBookingSale } from '@/lib/sale-alert-sources'
import { ringSaleAfterResponse } from '@/lib/sale-alert'
import { resolveDonationByRef, markDonationRefunded } from '@/lib/donation-payments'
import { publishClassBookingJob } from '@/lib/qstash'
import { logWarn, logError } from '@/lib/log'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { registerCheckoutDomainsForAccount } from '@/lib/payments/apple-pay-domains'
import { SETTLED_PAYMENT_STATUSES } from '@/lib/payments/stripe-connect'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A Checkout Session COMPLETES before the money moves when the buyer pays by a
// delayed method (a bank debit, where the connected account offers one): Stripe
// then says payment_status 'unpaid' and sends
// checkout.session.async_payment_succeeded or _failed later. A sale is settled
// only on a session Stripe itself calls paid, the same rule as the adapter's
// status read (getPayment) and the wallet top-up. The list is the adapter's
// SETTLED_PAYMENT_STATUSES.
const SETTLING_EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded']
// The pending sale is released: 'cancelled' for a checkout nobody finished,
// 'failed' for a delayed payment the bank refused.
const RELEASE_STATE_BY_EVENT = {
  'checkout.session.expired': { state: 'cancelled', donationState: 'expired' },
  'checkout.session.async_payment_failed': { state: 'failed', donationState: 'failed' },
}

// A paid Checkout Session: settle the sale it belongs to. Answers 200, except
// when an entry's or a donation's settle FAILED (STRIPERECON.1). Handled
// outside POST's catch-all on purpose, like a dispute: before this, a lookup or
// a status write that failed was answered 200, Stripe never sent the event
// again, and the buyer had paid for a row left pending. What throws out of the
// entry and donation paths is a failure (a read that errored, a status write
// that failed, a donation whose event row was unreadable), and Stripe's retry
// is safe: the status marks are compare-and-set and a donation's effects are
// stamp-keyed. NOT repaired by a retry (or by the cron): for an entry or a
// price difference, what follows the mark (the confirmation email, landing
// the move) is run only by the observer whose write landed, so a crash
// between the mark and those effects loses them. "Nothing to do" does not throw: a
// session with no row of ours, a compare-and-set another observer won, and an
// email that failed after the settle landed all answer 200.
async function handleSettlingEvent(event) {
  const session = event.data.object
  if (!SETTLED_PAYMENT_STATUSES.includes(session.payment_status)) {
    // Completed, not paid: record nothing and wait for the async event.
    // Anything but 'unpaid' is a status this code does not know: say so.
    if (session.payment_status !== 'unpaid') {
      logWarn('stripe-webhook', 'completed session with an unknown payment_status; nothing settled', {
        sessionId: session.id, paymentStatus: session.payment_status ?? null, type: event.type,
      })
    }
    return NextResponse.json({ received: true })
  }
  const amountCents = Number.isFinite(session.amount_total) ? session.amount_total : null

  if (session.metadata?.domain === 'un1t_class_booking') {
    // A class-funnel intro payment. Separate lifecycle from race_payments
    // (class_booking_requests) — resolve + release are both idempotent, so
    // a Stripe retry after a first successful release is a safe no-op. A
    // failure here is still logged and answered 200, as it always was.
    try {
      const db = createServerClient()
      const row = await resolveClassBookingPaymentByRef(db, session.id)
      if (row) {
        const { released } = await markClassBookingPaymentStatus({
          db,
          request: row,
          providerState: 'completed',
          providerAmount: amountCents,
        })
        if (released) {
          try {
            await publishClassBookingJob(row.id)
          } catch {
            // Queue publish is best-effort here — the row is already 'queued'
            // in the DB, which is the durable guarantee; a drain/poll path
            // still picks it up. Never let a queue hiccup fail the webhook.
          }
          // SALEALERT.1 — the first paid transition: ring the studio's owners and managers.
          ringSaleAfterResponse(() => alertClassBookingSale(db, row, { paidAmountCents: amountCents }))
        }
      }
    } catch (e) {
      logWarn('stripe-webhook', 'handler failed', { err: e, type: event?.type })
    }
    return NextResponse.json({ received: true })
  }

  try {
    const db = createServerClient()
    if (session.metadata?.domain === 'un1t_donation') {
      // CHARITY.7 — resolveDonationByRef throws on a failed read.
      const donation = await resolveDonationByRef(db, session.id)
      if (donation) await settleStripeDonation({ db, donation, amountCents, logModule: 'stripe-webhook' })
    } else {
      // A third-party host's ticket payment (or a move's price difference)
      // succeeded. throwOnError: a failed read is not "no such payment".
      const payment = await resolveRacePaymentByProviderRef(db, session.id, { throwOnError: true })
      if (payment) await settleStripeRacePayment({ db, payment, amountCents, logModule: 'stripe-webhook' })
    }
  } catch (e) {
    logError('stripe-webhook', 'paid session not settled; asking Stripe to redeliver', {
      err: e,
      sessionId: session.id || null,
      type: event.type,
      domain: session.metadata?.domain || null,
      account: event.account || null,
    })
    return NextResponse.json({ success: false, error: 'Payment not settled' }, { status: 500 })
  }
  return NextResponse.json({ received: true })
}

export async function POST(request) {
  const signature = request.headers.get('stripe-signature') || ''
  let event
  try {
    const rawBody = await request.text()
    event = verifyStripeWebhook(rawBody, signature)
  } catch (e) {
    return NextResponse.json(
      { success: false, error: `Invalid Stripe signature: ${e.message || 'unknown'}` },
      { status: 400 },
    )
  }

  // STRIPEDISPUTE.1 — a chargeback or inquiry on a connected account's charge.
  // Outside the catch-all below on purpose: a dispute that was not recorded
  // must NOT answer 200, or it is gone for good (the next dispute event may be
  // weeks away, when it closes). Every write in recordStripeDispute can be
  // repeated, so Stripe's retry finishes the job.
  if (STRIPE_DISPUTE_EVENTS.includes(event.type)) {
    try {
      await recordStripeDispute(createServerClient(), event, getStripe())
    } catch (e) {
      logError('stripe-webhook', 'dispute not recorded; asking Stripe to redeliver', {
        err: e,
        disputeId: event.data?.object?.id || null,
        type: event.type,
        account: event.account || null,
      })
      return NextResponse.json({ success: false, error: 'Dispute not recorded' }, { status: 500 })
    }
    return NextResponse.json({ received: true })
  }

  // STRIPERECON.1 — a paid session. Also outside the catch-all: a settle that
  // FAILED answers 500 so Stripe retries (handleSettlingEvent).
  if (SETTLING_EVENTS.includes(event.type)) return handleSettlingEvent(event)

  try {
    if (event.type === 'account.updated') {
      const account = event.data.object
      const db = createServerClient()
      const { data: host } = await db
        .from('event_hosts')
        .select('id, onboarding_completed_at')
        .eq('stripe_connected_account_id', account.id)
        .maybeSingle()
      if (host) {
        const updates = {
          charges_enabled: !!account.charges_enabled,
          payouts_enabled: !!account.payouts_enabled,
          details_submitted: !!account.details_submitted,
          requirements_currently_due: account.requirements?.currently_due || [],
        }
        if (account.charges_enabled && !host.onboarding_completed_at) {
          updates.onboarding_completed_at = new Date().toISOString()
        }
        await db.from('event_hosts').update(updates).eq('id', host.id)
        // HOSTAPPLEPAY.1 — the first time the host can charge, register our
        // checkout domains on their account (Apple Pay needs it for a direct
        // charge). Best effort; the daily cron covers a miss.
        if (account.charges_enabled && !host.onboarding_completed_at) {
          await registerCheckoutDomainsForAccount(db, account.id)
        }
      }
    } else if (RELEASE_STATE_BY_EVENT[event.type]) {
      // The checkout expired, or a delayed payment failed: no money was taken.
      // Each state machine leaves an already-paid row alone.
      const release = RELEASE_STATE_BY_EVENT[event.type]
      const session = event.data.object
      const db = createServerClient()
      if (session.metadata?.domain === 'un1t_class_booking') {
        const row = await resolveClassBookingPaymentByRef(db, session.id)
        if (row) await markClassBookingPaymentStatus({ db, request: row, providerState: release.state, providerAmount: null })
        return NextResponse.json({ received: true })
      }
      if (session.metadata?.domain === 'un1t_donation') {
        const donation = await resolveDonationByRef(db, session.id)
        if (donation) await releaseStripeDonation({ db, donation, state: release.donationState })
        return NextResponse.json({ received: true })
      }
      const payment = await resolveRacePaymentByProviderRef(db, session.id)
      if (payment) await releaseStripeRacePayment({ db, payment, state: release.state })
    } else if (event.type === 'charge.refunded') {
      // A refund issued Stripe-side (host dashboard refund) never hits our
      // staff refund route, so sync it into race_payments here or
      // aggregateHostRevenue silently overstates. (Disputes are NOT this
      // event — Stripe emits charge.dispute.* for those, handled above.)
      // Direct charges live on the CONNECTED account,
      // so the checkout-session lookup must be scoped via stripeAccount:
      // event.account. Own try/catch: a sync failure is logged at error level
      // but still 200s (Stripe re-delivers charge.refunded on later refunds,
      // and the absolute write self-heals).
      try {
        const charge = event.data.object
        const paymentIntentId =
          typeof charge.payment_intent === 'string'
            ? charge.payment_intent
            : charge.payment_intent?.id || null
        const db = createServerClient()
        let session = null
        if (paymentIntentId) {
          const sessions = await getStripe().checkout.sessions.list(
            { payment_intent: paymentIntentId, limit: 1 },
            event.account ? { stripeAccount: event.account } : undefined,
          )
          session = sessions?.data?.[0] || null
        }
        if (!session) {
          // No checkout session for this payment_intent. Hosts run their own
          // Standard Stripe accounts, so refunds on charges taken outside the
          // events platform are NORMAL traffic here — not an error, just fall
          // through to the 200.
          if (process.env.NODE_ENV !== 'production') {
            console.warn('[stripe-webhook] charge.refunded: no checkout session for charge', charge.id)
          }
        } else {
          const payment = await resolveRacePaymentByProviderRef(db, session.id)
          if (!payment) {
            // CHARITY.7 — not a race payment: a donation's Checkout Session
            // lives in `donations`. A Stripe-side refund is recorded with no
            // staff actor (markDonationRefunded only moves paid -> refunded,
            // so redeliveries and unpaid rows are no-ops).
            const donation = await resolveDonationByRef(db, session.id)
            if (donation) {
              await markDonationRefunded({ db, donationId: donation.id, byProfileId: null })
            } else {
              // A session WAS found but neither ledger has a row for it — one
              // of our own checkouts with no ledger row. That's an anomaly
              // worth surfacing (still 200s below).
              logError('stripe-webhook', 'charge.refunded: no matching race_payment', {
                chargeId: charge.id,
                sessionId: session.id,
                account: event.account || null,
              })
            }
          } else {
            if (payment.kind === GAP_PAYMENT_KIND) {
              // EVENT-MOVE.5 — a refunded price difference does NOT un-settle
              // its move: whether the customer still owes it is staff's call.
              logWarn('stripe-webhook', 'charge.refunded on a move_gap payment; the move stays settled, staff decide', {
                paymentId: payment.id, moveId: payment.registration_move_id || null,
              })
            }
            // REFUNDCANCEL.1 — if this refund was started in the CRM or the host
            // portal and its answer was lost, finish it now and cancel (or keep)
            // the booking by the choice saved with it. A refund made in Stripe's
            // dashboard is never mistaken for it (stripe-held-refund.js).
            // It reads this payment's own order, asks Stripe for the charge's
            // refunds only when a refund is actually held, and finishes it only
            // on a refund carrying the held row's id. It never throws.
            await finishHeldStripeRefund(db, {
              paymentId: payment.id,
              listRefunds: async () => (await getStripe().refunds.list(
                { payment_intent: paymentIntentId, limit: 100 },
                event.account ? { stripeAccount: event.account } : undefined,
              ))?.data || [],
            })
            const patch = refundPatchFromCharge(charge, payment, new Date().toISOString())
            if (patch) {
              // Atomic monotonic write: the filter re-checks the cumulative in
              // the UPDATE itself, so only a strictly-greater amount lands —
              // two concurrent deliveries (e.g. 1000 and 5000) can't end below
              // the true total. Zero rows updated just means another delivery
              // already wrote >=.
              const { error: upErr } = await db
                .from('race_payments')
                .update(patch)
                .eq('id', payment.id)
                .or(`refunded_amount_cents.is.null,refunded_amount_cents.lt.${patch.refunded_amount_cents}`)
                .select('id')
              if (upErr) {
                // A swallowed write failure would 200 (so Stripe never
                // retries) with zero trace — log it before falling through.
                logError('stripe-webhook', 'charge.refunded: race_payments update failed', {
                  err: upErr,
                  paymentId: payment.id,
                })
              } else {
                // Project into orders so the staff ledger converges — the
                // staff refund route computes its cumulative from the ORDERS
                // row, so skipping this lets a later staff refund regress
                // race_payments. Re-read the payment fresh (rather than
                // spreading the patch) so orders reflects whichever concurrent
                // delivery won, including when our own write matched 0 rows.
                const { data: fresh } = await db
                  .from('race_payments')
                  .select('*')
                  .eq('id', payment.id)
                  .maybeSingle()
                if (fresh) await syncOrderFromRacePayment({ db, payment: fresh })
              }
            }
          }
        }
      } catch (e) {
        logError('stripe-webhook', 'charge.refunded sync failed', {
          err: e,
          chargeId: event.data?.object?.id || null,
          account: event.account || null,
        })
      }
    }
    // Payout events are not handled: safely ignored (200) here.
  } catch (e) {
    // Logged, not surfaced: returning non-2xx would make Stripe retry + risk
    // auto-disabling the endpoint. The state will re-sync on the next event.
    logWarn('stripe-webhook', 'handler failed', { err: e, type: event?.type })
  }

  return NextResponse.json({ received: true })
}
