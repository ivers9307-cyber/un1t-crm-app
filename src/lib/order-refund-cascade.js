// REFUNDCONFIRM.1 — what a recorded refund does to the order's source row,
// in ONE place: the refund route (when the provider answers) and the Revolut
// refund check in the reconcile cron (when it confirms a refund the route
// never heard back about) both call it, so the two can never disagree.
//
//   race_registration  race_payments follows the order's refunded total, and
//                      (REFUNDCANCEL.1) the ENTRY follows the choice saved on
//                      the refund row: see "The booking" below
//   donation           a FULL refund marks the donation refunded (it leaves
//                      the event's total)
//   car_deposit        a FULL refund marks the deposit refunded
//   anything else      nothing: a refunded trial, offer, class booking,
//                      payment link or fee changes nothing it bought
//
// The booking (REFUNDCANCEL.1, mig 885). Richard, 1 Dec 2026: a full refund
// cancels the upcoming booking, a partial refund cancels it only if the person
// refunding chose that. The choice is order_refunds.cancel_booking, saved when
// the refund was claimed, and the caller hands that row in as `refund`. With
// it, an event entry order is judged NOW (readBookingContexts) and:
//
//   cancelled / already_cancelled  the entry was cancelled (cancelRaceRegistration)
//   kept                           the choice was to keep it
//   not_upcoming                   the event has been
//   team_blocked                   a placed solo or a team solos were placed
//                                  into: left for staff
//   not_applicable                 a move's price difference
//   failed                         the read or the cancel failed; booking_error says why
//
// The outcome is written to the refund row ONCE (booking_outcome IS NULL in
// the update): the refund route and the Stripe webhook can both finish the
// same refund seconds apart, and the second must answer what the first did,
// not "already cancelled". Money first: nothing here throws or undoes a refund.
//
// Every write is best-effort: the money has already gone back and the order
// already says so, so a failed write is logged to be put right by hand and
// never thrown. Each write is idempotent, so running it twice is harmless.
import { logError } from '@/lib/log'
import { markDonationRefunded } from '@/lib/donation-payments'
import { readBookingContexts, bookingOutcomeFor } from '@/lib/refund-booking'
import { cancelRaceRegistration } from '@/lib/race-cancel'

const LOG = 'orders-refund'

/**
 * @param {object} db  service-role client
 * @param {{ id: string, source_type: string, source_id: string }} order
 * @param {{ isFull: boolean, refundedTotal: number, actorId?: string|null, nowIso?: string, refund?: { id: string, cancel_booking: boolean|null } }} args
 * @returns {Promise<{ sourceKind: string|null, bookingOutcome?: string|null, bookingError?: string|null }>}
 *   sourceKind is race_payments.kind, for the route's tag rules (a refunded
 *   price difference skips them). The booking keys are present only when a
 *   refund row was handed in.
 */
export async function applyRefundToSource(db, order, { isFull, refundedTotal, actorId = null, nowIso = new Date().toISOString(), refund = undefined }) {
  let sourceKind = null
  if (order.source_type === 'race_registration') {
    const { data, error } = await db.from('race_payments')
      .update({ status: isFull ? 'refunded' : 'completed', refunded_at: nowIso, refunded_amount_cents: refundedTotal })
      .eq('id', order.source_id)
      .select('kind')
    if (error) logError(LOG, 'refund issued but race_payments was NOT updated', { err: error, orderId: order.id, paymentId: order.source_id })
    else sourceKind = data?.[0]?.kind || null
  } else if (order.source_type === 'donation' && isFull) {
    try {
      await markDonationRefunded({ db, donationId: order.source_id, byProfileId: actorId })
    } catch (err) {
      logError(LOG, 'refund issued but the donation was NOT marked refunded', { err, orderId: order.id, donationId: order.source_id })
    }
  } else if (order.source_type === 'car_deposit' && isFull) {
    const { error } = await db.from('cars').update({ deposit_status: 'refunded' }).eq('id', order.source_id)
    if (error) logError(LOG, 'refund issued but cars.deposit_status was NOT updated', { err: error, orderId: order.id, carId: order.source_id })
  }
  if (!refund?.id) return { sourceKind }
  if (order.source_type !== 'race_registration') return { sourceKind, bookingOutcome: null, bookingError: null }
  const booking = await settleBooking(db, order, refund)
  return { sourceKind, ...booking }
}

/** Decide, act, and save the outcome once. Never throws. */
async function settleBooking(db, order, refund) {
  let outcome
  let bookingError = null
  try {
    const ctx = (await readBookingContexts(db, [order])).get(order.id) || { state: null, registrationId: null }
    outcome = bookingOutcomeFor({ cancelBooking: refund.cancel_booking, state: ctx.state })
    if (outcome === 'cancel') {
      const result = await cancelRaceRegistration(db, ctx.registrationId)
      if (result.ok) outcome = result.alreadyCancelled ? 'already_cancelled' : 'cancelled'
      else { outcome = 'failed'; bookingError = String(result.error || 'cancel refused').slice(0, 500) }
    }
  } catch (err) {
    outcome = 'failed'
    bookingError = String(err?.message || err).slice(0, 500)
  }
  if (outcome === 'failed') {
    logError(LOG, 'refund issued but the booking was NOT cancelled: cancel it by hand', { orderId: order.id, refundId: refund.id, reason: bookingError })
  }
  try {
    const { data: wrote, error } = await db.from('order_refunds')
      .update({ booking_outcome: outcome, booking_error: bookingError })
      .eq('id', refund.id)
      .is('booking_outcome', null)
      .select('id')
    if (error) throw error
    if (!wrote?.length) {
      // Another path settled this refund's booking first: answer what it saved.
      const { data: saved, error: readErr } = await db.from('order_refunds')
        .select('booking_outcome, booking_error')
        .eq('id', refund.id)
        .maybeSingle()
      if (readErr) throw readErr
      if (saved?.booking_outcome) return { bookingOutcome: saved.booking_outcome, bookingError: saved.booking_error ?? null }
    }
  } catch (err) {
    logError(LOG, 'booking outcome not saved on the refund row', { err, orderId: order.id, refundId: refund.id, outcome })
  }
  return { bookingOutcome: outcome, bookingError }
}
