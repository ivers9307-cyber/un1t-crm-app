// REFUNDCANCEL.1 — the refund core: everything a refund of an order does once
// the caller is allowed to make it. Two routes run it and nothing else may
// move this money: the staff route (/api/orders/[id]/refund, owners and
// masters) and the host route (/api/host/orders/[id]/refund, a host's own
// event entries). Each route does its own sign-in and fencing, then hands the
// order here, so the two can never drift.
//
// Flow (REFUNDLEDGER.1, mig 853; REFUNDCANCEL.1, mig 885):
//   1. Reject an unsupported provider (resolveRefund)
//   2. Settle the BOOKING CHOICE (src/lib/refund-booking.js): a full refund of
//      an upcoming event entry always cancels it (the caller cannot say keep);
//      a partial refund needs the caller's choice, and is refused with
//      booking_choice_required, before anything is claimed, without one.
//   3. CLAIM the refund in the database (claim_order_refund): the order row is
//      locked and a 'requested' refund recorded, WITH the choice, before any
//      money moves. The same amount asked again resumes that refund with the
//      same idempotency key and its FIRST choice. A repeat of a request that
//      already completed, or of a refund a late path recorded, is answered
//      already_confirmed there, under the lock, and no money moves (mig 888).
//   4. Refund via the order's provider — Revolut, or the host's Stripe
//      connected account. A FULL refund also returns UN1T's per-ticket booking
//      fee; a partial keeps it.
//   5. Record the answer (finish_order_refund).
//   6. Cascade to the source row and the booking (applyRefundToSource). Money
//      first: a cancel that fails never fails the refund; the answer carries
//      booking_outcome and staff cancel by hand.
//   7. Emit ORDER_REFUNDED + apply tag rules.
//
// It answers { status, body } for the route to send. It never reads a session.
import { RevolutError } from '@/lib/revolut'
import { paymentsFor } from '@/lib/payments'
import { emitEvent, applyTagRules, EVENT_TYPES } from '@/lib/contact-events'
import { logError } from '@/lib/log'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { applyRefundToSource } from '@/lib/order-refund-cascade'
import { readBookingStates } from '@/lib/refund-booking'

export const BOOKING_CHOICE_REQUIRED = 'Choose whether to cancel the booking or keep it.'

const answer = (status, body) => ({ status, body })

/**
 * REFUNDLEDGER.1 — did the provider definitely refuse, or might the refund
 * have gone through? Fails closed: only a 4xx answer (not 408 or 429) is a
 * definite refusal, from Revolut or Stripe. A timeout, a network error, a 5xx,
 * a Stripe connection or API error, or anything unrecognised might have paid
 * out, so the claim stays held and a retry reuses its idempotency key.
 */
export function refundOutcomeUnknown(e) {
  if (e instanceof RevolutError && (e.code === 'timeout' || e.code === 'network')) return true
  if (e?.type === 'StripeConnectionError' || e?.type === 'StripeAPIError') return true
  // The same idempotency key with different parameters: Stripe already holds a
  // request under that key, so a refund may exist. Never a definite refusal.
  if (e?.type === 'StripeIdempotencyError') return true
  const status = Number(e?.status ?? e?.statusCode) || 0
  return !(status >= 400 && status < 500 && status !== 408 && status !== 429)
}

// claim_order_refund's refusals, in this route's words.
const CLAIM_REFUSALS = {
  not_found: () => ({ status: 404, error: 'Order not found' }),
  invalid_status: (r) => ({ status: 409, error: `Only completed orders can be refunded (current status: ${r.status}).` }),
  already_refunded: () => ({ status: 409, error: 'This order has already been fully refunded.' }),
  refund_exceeds_order: (r) => ({ status: 400, error: `That is more than the ${r.remaining_cents} cents left to refund on this order.` }),
  refund_in_progress: (r) => ({ status: 409, error: `Another refund of ${r.amount_cents} cents on this order has not finished. Retry that same amount to finish it before refunding a different amount.` }),
  refund_needs_check: (r) => ({ status: 409, error: `A refund of ${r.amount_cents} cents on this order was started over 20 hours ago and never confirmed. Check the payment provider to see whether it went through before refunding again; it cannot be retried from here.` }),
}

/**
 * Pure decision logic for whether an order can be refunded and what
 * amount to refund. Extracted so it can be unit-tested without an HTTP
 * request or DB round-trip.
 *
 * Returns { ok: true, refundAmount } or { ok: false, code, error, status }.
 */
export function resolveRefund(order, requestedAmountCents) {
  if (order.status !== 'completed') {
    return {
      ok: false,
      code: 'invalid_status',
      error: `Only completed orders can be refunded (current status: ${order.status}).`,
      status: 409,
    }
  }
  // Revolut (internal/UN1T events, deposits) and Stripe Connect (third-party
  // host events — refunded on the host's own connected account) are both
  // supported. Any other provider (e.g. legacy/free) still routes to a manual
  // refund. (EVENTS-HOST.7)
  if (!['revolut', 'stripe_connect'].includes(order.payment_provider)) {
    return {
      ok: false,
      code: 'unsupported_provider',
      error: 'Refunds are only supported for Revolut- or Stripe-paid orders. Issue a manual refund via your provider.',
      status: 400,
    }
  }
  if (order.payment_provider === 'stripe_connect' && !order.connected_account_id) {
    return {
      ok: false,
      code: 'no_connected_account',
      error: 'Stripe-paid order is missing the host connected account — cannot refund automatically.',
      status: 422,
    }
  }
  if (!order.payment_provider_ref) {
    return {
      ok: false,
      code: 'no_provider_ref',
      error: 'Order is missing a payment reference — cannot refund.',
      status: 422,
    }
  }
  // Refunds are cumulative: a partial refund leaves the order 'completed'
  // (see the handler), so guard against the REMAINING refundable balance,
  // not the gross total — otherwise a second partial refund could push the
  // total refunded past what was captured.
  const alreadyRefunded = Number(order.refunded_amount_cents) || 0
  const remaining = Number(order.amount_cents) - alreadyRefunded
  if (remaining <= 0) {
    return {
      ok: false,
      code: 'already_refunded',
      error: 'This order has already been fully refunded.',
      status: 409,
    }
  }
  if (requestedAmountCents && requestedAmountCents > remaining) {
    return {
      ok: false,
      code: 'refund_exceeds_order',
      error: `Refund amount (${requestedAmountCents}) exceeds the remaining refundable balance (${remaining}) on this ${order.amount_cents}-cent order.`,
      status: 400,
    }
  }
  const refundAmount = requestedAmountCents || remaining
  const newRefundedTotal = alreadyRefunded + refundAmount
  return {
    ok: true,
    refundAmount,
    newRefundedTotal,
    // True when this refund clears the remaining balance → order becomes 'refunded'.
    isFull: newRefundedTotal >= Number(order.amount_cents),
  }
}

/**
 * @param {object} db  service-role client
 * @param {object} order  the full orders row, already fenced by the route
 * @param {{ amountCents?: number|null, reason: string, cancelBooking?: boolean, requestId?: string|null, actor: { type: 'staff'|'host', id: string, label?: string|null } }} args
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function runOrderRefund(db, order, { amountCents = null, reason, cancelBooking = undefined, requestId = null, actor }) {
  // Partial vs full — delegates all guards to the pure resolveRefund helper.
  const resolution = resolveRefund(order, amountCents)
  if (!resolution.ok) {
    return answer(resolution.status, { success: false, error: resolution.error, code: resolution.code })
  }

  // REFUNDCANCEL.1 — the booking choice, settled before anything is claimed.
  // An unreadable state never blocks the money: the refund goes ahead with
  // the intent it was given and the cascade judges the booking afresh.
  let bookingState
  let stateKnown = true
  try {
    bookingState = (await readBookingStates(db, [order])).get(order.id) ?? null
  } catch (err) {
    stateKnown = false
    logError('orders-refund', 'booking state unreadable before a refund; refunding anyway', { err, orderId: order.id })
  }
  const isPartial = !resolution.isFull
  if (stateKnown && bookingState === 'upcoming' && isPartial && typeof cancelBooking !== 'boolean') {
    return answer(400, { success: false, error: BOOKING_CHOICE_REQUIRED, code: 'booking_choice_required' })
  }
  let cancelIntent
  if (stateKnown && (bookingState === null || bookingState === 'gap')) cancelIntent = null
  else if (!isPartial) cancelIntent = true
  else cancelIntent = typeof cancelBooking === 'boolean' ? cancelBooking : null

  // REFUNDLEDGER.1 — claim before any money moves. The order row is locked
  // inside the function, so a second refund cannot pass the same balance check.
  const { data: claim, error: claimErr } = await db.rpc('claim_order_refund', {
    p_order_id: order.id,
    p_amount_cents: amountCents ?? null,
    p_reason: reason,
    p_actor_id: actor.id,
    p_cancel_booking: cancelIntent,
    p_actor_type: actor.type,
    p_actor_label: actor.label ?? null,
    // The id of the request that asked for this refund (the form mints one
    // when it opens, and a new one when the amount changes). The claim
    // answers a repeat of a completed request "already done" (mig 888).
    p_request_id: requestId ?? null,
  })
  if (claimErr || !claim) {
    logError('orders-refund', 'refund claim failed', { err: claimErr, orderId: order.id })
    return answer(503, { success: false, error: 'Could not start the refund. Nothing was refunded. Try again.', code: 'claim_failed' })
  }
  if (!claim.ok) {
    const refusal = (CLAIM_REFUSALS[claim.code] || (() => ({ status: 409, error: 'This order cannot be refunded right now.' })))(claim)
    return answer(refusal.status, { success: false, error: refusal.error, code: claim.code })
  }
  // REFUNDCANCEL.1 — this refund had ALREADY gone through. The claim, under
  // the order lock, found a completed refund that is this very request (same
  // request id), or one a late path (the Stripe webhook, the Revolut check)
  // recorded for this amount in the last 24 hours. Without this a retry after
  // a lost answer would claim a NEW refund under a NEW key and pay out twice.
  // Nothing is claimed and no money moves; the screen says it already went
  // through, with what the first one did to the booking.
  if (claim.already_confirmed === true) {
    return answer(200, {
      success: true,
      data: {
        order_id: order.id,
        refunded_amount_cents: claim.amount_cents,
        refunded_at: claim.finished_at ?? null,
        refund_id: null,
        revolut_refund_id: null,
        already_confirmed: true,
        booking_outcome: claim.booking_outcome ?? null,
        booking_error: claim.booking_error ?? null,
      },
    })
  }
  const refundAmount = claim.amount_cents
  const finish = (status, providerRefundId = null, error = null) => db.rpc('finish_order_refund', {
    p_refund_id: claim.refund_id, p_status: status, p_provider_refund_id: providerRefundId, p_error: error,
  })

  // Dispatch to the order's payment provider. Revolut → refundOrder, which
  // sends the idempotency key below as the Idempotency-Key header (REVPAY.1);
  // Stripe Connect → a refund on the host's connected account, same key.
  // The key is the claimed refund's own, so a resumed refund resends the
  // SAME key and the provider returns the refund it already made.
  // A FULL refund also returns UN1T's booking fee (refundApplicationFee) so the
  // customer is made whole; a PARTIAL refund keeps the fee and comes out of the
  // host's portion. Provider errors → a clean 502. (EVENTS-HOST.7)
  let refundResult = null
  try {
    refundResult = await paymentsFor(order.payment_provider).refundPayment(order.payment_provider_ref, {
      amountCents: refundAmount,
      currency: order.currency || 'EUR',
      description: reason,
      connectedAccountId: order.connected_account_id || null,
      refundApplicationFee: claim.is_full,
      idempotencyKey: claim.idempotency_key,
      // Stripe only: the refund carries this row's id (see stripe-held-refund.js).
      refundRowId: claim.refund_id,
    })
  } catch (e) {
    const status = e instanceof RevolutError ? Math.min(Math.max(e.status || 502, 400), 599) : 502
    // REVPAY.1 — no answer (timeout / network) or a 5xx means the provider may
    // have refunded anyway. The claim stays held ('unknown'), so no other
    // amount can be refunded until this one is retried and answered. Only a
    // definite refusal releases it (refundOutcomeUnknown, for every provider).
    const outcomeUnknown = refundOutcomeUnknown(e)
    const { error: finishErr } = await finish(outcomeUnknown ? 'unknown' : 'failed', null, String(e?.message || 'provider error').slice(0, 500))
    if (finishErr) logError('orders-refund', 'refund outcome not recorded on the claim', { err: finishErr, orderId: order.id, refundId: claim.refund_id })
    if (outcomeUnknown) {
      logError('orders-refund', 'refund outcome unknown (no answer or 5xx from the provider)', { err: e, orderId: order.id, provider: order.payment_provider })
      return answer(status, {
        success: false,
        error: `The payment provider did not confirm this refund (${e.message || 'no answer'}). It may have gone through. Retry the SAME refund to check: it is idempotent and will not pay out twice.`,
        code: 'provider_outcome_unknown',
      })
    }
    return answer(status, {
      success: false,
      error: `Refund failed: ${e.message || 'unknown'}`,
      code: 'provider_error',
    })
  }

  // REFUNDLEDGER.1 — the money has gone back. Record it on the claim; the
  // function adds it to the order's total and status. If that write fails the
  // claim stays 'requested', so a retry of the same amount resumes it with the
  // same key and records it then. The cascade and events wait for that retry.
  const { data: finished, error: finishErr } = await finish('completed', refundResult?.refundId || null)
  if (finishErr || !finished?.ok) {
    logError('orders-refund', 'refund issued but NOT recorded', {
      err: finishErr, orderId: order.id, refundId: claim.refund_id, providerRefundId: refundResult?.refundId || null,
    })
    return answer(500, {
      success: false,
      error: 'The refund went through with the payment provider, but it could not be recorded here. Retry the SAME refund (same amount) to record it: it will not pay out twice.',
      code: 'refund_not_recorded',
      data: { order_id: order.id, refund_id: refundResult?.refundId || null },
    })
  }
  const nowIso = new Date().toISOString()
  const isFull = finished.is_full === true
  const refundedTotal = Number(finished.refunded_total_cents) || 0

  // Cascade to source (REFUNDCONFIRM.1: one helper, shared with the Revolut
  // refund check). EVENT-MOVE.5 — it answers the payment's kind: a refunded
  // price difference (move_gap) skips the tag rules below.
  // REFUNDCANCEL.1 — the refund row rides along with its SAVED choice (a
  // resumed refund keeps the one it was first claimed with), and the cascade
  // answers what happened to the booking. A staff actor is a profile; a host
  // is not, so markDonationRefunded's byProfileId only ever gets a profile id.
  const savedChoice = claim.cancel_booking ?? null
  const { sourceKind, bookingOutcome = null, bookingError = null } = await applyRefundToSource(db, order, {
    isFull, refundedTotal, actorId: actor.type === 'staff' ? actor.id : null, nowIso,
    refund: { id: claim.refund_id, cancel_booking: savedChoice },
  })
  const choiceFromEarlier = claim.resumed === true && typeof cancelBooking === 'boolean' && isPartial
    && typeof savedChoice === 'boolean' && savedChoice !== cancelBooking

  // Event + tag re-evaluation. Best-effort — refund is already
  // committed to Revolut + DB.
  try {
    await emitEvent({
      db,
      eventType: EVENT_TYPES.ORDER_REFUNDED,
      contactEmail: order.contact_email,
      contactId: order.contact_id || null,
      locationId: order.location_id,
      sourceType: order.source_type,
      sourceId: order.source_id,
      metadata: {
        amount_cents: refundAmount,
        currency: order.currency,
        reason,
        actor_id: actor.id,
        actor_type: actor.type,
      },
    })
    if (order.contact_id && sourceKind !== GAP_PAYMENT_KIND) {
      await applyTagRules({ db, contactId: order.contact_id })
    }
  } catch (e) {
    console.warn(`[orders-refund] event/tag sync failed for order ${order.id}: ${e?.message || e}`)
  }

  return answer(200, {
    success: true,
    data: {
      order_id: order.id,
      refunded_amount_cents: refundAmount,
      refunded_at: nowIso,
      refund_id: refundResult?.refundId || null,
      // Back-compat alias — same value; populated for Revolut as before.
      revolut_refund_id: order.payment_provider === 'revolut' ? (refundResult?.refundId || null) : null,
      booking_outcome: bookingOutcome,
      booking_error: bookingError,
      ...(choiceFromEarlier ? { choice_from_earlier: true } : {}),
    },
  })
}
