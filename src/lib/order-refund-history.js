// @ts-check
// REFUNDCANCEL.1 — an order's refunds, for the order page: the amount, when,
// who (staff or a host) and what the refund did to the booking
// (order_refunds.booking_outcome, written by the refund cascade). Display
// only: a failed read answers an empty list and is logged, so the page loads.
// The caller has already fenced the order to the reader's studios.
import { logError } from '@/lib/log'

/**
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {string} orderId
 */
export async function readRefundHistory(db, orderId) {
  try {
    const { data, error } = await db.from('order_refunds')
      .select('id, amount_cents, currency, status, created_at, booking_outcome, booking_error, actor_type, actor_label')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) throw error
    return data || []
  } catch (err) {
    logError('orders', 'refund history unreadable for the order page', { err, orderId })
    return []
  }
}
