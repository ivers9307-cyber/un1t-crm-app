// @ts-check
// REFUNDCANCEL.1 — a Stripe refund the refund route never heard back about.
//
// Every host event is paid on the host's Stripe account. When the route's
// call to Stripe times out, the refund row (order_refunds, mig 853) stays
// 'unknown' (or 'requested', if the answer came but could not be recorded).
// The money has usually gone back, but nothing recorded it, so the booking
// the refund was meant to cancel stayed live. The Revolut reconcile cron
// settles Revolut's held refunds (revolut-refund-confirm.js); this is the
// Stripe twin, driven by the charge.refunded webhook.
//
// HOW IT KNOWS. A refund the CRM creates carries its refund row's id as
// Stripe metadata (REFUND_ROW_METADATA_KEY, written by the Stripe adapter's
// refundPayment). A held row is finished only when the charge's refunds in
// Stripe include one carrying THAT id that has SUCCEEDED. A pending refund
// can still fail, so it completes nothing and cancels nothing: the row stays
// held and a retry of the same amount settles it under the same key. Amounts are not
// compared: a refund made in the host's Stripe dashboard carries no id, so
// however large it is it can never stand in for a held row. That keeps the
// rule "a dashboard refund cancels nothing" true even while a CRM refund is
// held, and it means a held row whose refund Stripe refused is never
// finished by a later, unrelated refund.
//
// With no held row this does nothing and never calls Stripe.
// Never throws: the webhook answers 200 whatever happens here.
import { logError } from '@/lib/log'
import { applyRefundToSource } from '@/lib/order-refund-cascade'

const LOG = 'stripe-held-refund'
const NOT_FINISHED = Object.freeze({ finished: false })
/** The Stripe refund metadata key holding order_refunds.id. */
export const REFUND_ROW_METADATA_KEY = 'un1t_order_refund_id'

/**
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {{ paymentId: string|null|undefined,
 *   listRefunds: () => Promise<Array<{ id?: string, status?: string|null, metadata?: Record<string, string>|null }>> }} args
 *   paymentId is the race_payments row the webhook resolved from the charge
 *   (Stripe-signed), so the order read here is that payment's own order and
 *   nothing wider. listRefunds reads the charge's refunds from Stripe, on the
 *   host's account.
 * @returns {Promise<{ finished: boolean, bookingOutcome?: string|null }>}
 */
export async function finishHeldStripeRefund(db, { paymentId, listRefunds }) {
  if (!paymentId) return NOT_FINISHED
  /** @type {string|null} */
  let orderId = null
  try {
    const { data: order, error: orderErr } = await db.from('orders')
      .select('id, source_type, source_id')
      .eq('source_type', 'race_registration')
      .eq('source_id', paymentId)
      .maybeSingle()
    if (orderErr) throw orderErr
    if (!order?.id) return NOT_FINISHED
    orderId = order.id
    const { data: rows, error } = await db.from('order_refunds')
      .select('id, cancel_booking')
      .eq('order_id', order.id)
      .eq('provider', 'stripe_connect')
      .in('status', ['requested', 'unknown'])
      .limit(1) // the database allows one open refund per order
    if (error) throw error
    const held = rows?.[0]
    if (!held) return NOT_FINISHED

    const ours = (await listRefunds() || []).find((r) => r?.metadata?.[REFUND_ROW_METADATA_KEY] === held.id)
    if (!ours || ours.status !== 'succeeded') return NOT_FINISHED

    // p_late marks the row "recorded by a late path" in the same write (mig
    // 887): the refund core reads that mark to answer a retry "it already went
    // through" instead of claiming a second refund.
    // The generated types call the text arguments non-null; the function takes NULL for p_error.
    const finishArgs = /** @type {any} */ ({ p_refund_id: held.id, p_status: 'completed', p_provider_refund_id: ours.id ?? null, p_error: null, p_late: true })
    const { data: finished, error: finishErr } = await db.rpc('finish_order_refund', finishArgs)
    const done = /** @type {{ ok?: boolean, is_full?: boolean, refunded_total_cents?: number } | null} */ (finished)
    if (finishErr || !done?.ok) {
      logError(LOG, 'Stripe confirmed a held refund but it could not be recorded', { err: finishErr, refundId: held.id, orderId: order.id })
      return NOT_FINISHED
    }
    const { bookingOutcome = null } = await applyRefundToSource(db, order, {
      isFull: done.is_full === true,
      refundedTotal: Number(done.refunded_total_cents) || 0,
      refund: { id: held.id, cancel_booking: held.cancel_booking ?? null },
    })
    return { finished: true, bookingOutcome }
  } catch (err) {
    logError(LOG, 'held Stripe refund check failed', { err, paymentId, orderId })
    return NOT_FINISHED
  }
}
