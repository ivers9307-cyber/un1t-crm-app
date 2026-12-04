// REFUNDCANCEL.2 — a host refunds the entries of their OWN events.
//
// Richard, 1 Dec 2026: refunds for a host's event are issued by the host, in
// the host portal (owners and masters keep the Orders page as a backstop).
// The money is the host's: every host event is paid on the host's own Stripe
// account, and the refund comes back from it.
//
// Two reads live here; the refund itself is the shared core (runOrderRefund).
//
//   resolveHostOrder     THE FENCE for the host refund route. An order is the
//                        host's to refund only when it is an event entry
//                        payment (source_type race_registration: the entry or
//                        a date change's price difference), paid by
//                        stripe_connect ON THE HOST'S OWN Stripe account, on
//                        an event whose host_id is the host (an event handed
//                        to another host keeps its old orders on the old
//                        host's account: not the new host's to refund). Anything else is null, which the route answers
//                        as 404, so order ids cannot be probed across hosts.
//                        Donations are not refundable by a host. A failed
//                        read THROWS: an unknown owner is never "theirs".
//   readHostRefundables  what the host attendee list offers: for each entry,
//                        its completed stripe_connect orders with something
//                        left to refund, and what a refund could cancel
//                        (booking_state, src/lib/refund-booking.js).
//
// The caller has already signed the host in (withHostAuth).
import { uuidLike } from '@/lib/schemas'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { readBookingStates } from '@/lib/refund-booking'

const HOST_PROVIDER = 'stripe_connect'
const CHUNK = 100

/**
 * @param {object} db  service-role client
 * @param {string} hostId  the signed-in host (event_hosts.id)
 * @param {string} orderId
 * @param {{ connectedAccountId?: string|null }} [opts]  the host's own Stripe account (event_hosts.stripe_connected_account_id)
 * @returns {Promise<object|null>}  the full orders row, or null when it is not theirs
 */
export async function resolveHostOrder(db, hostId, orderId, { connectedAccountId = null } = {}) {
  if (!hostId || !connectedAccountId || !uuidLike.safeParse(orderId).success) return null
  const { data: order, error } = await db.from('orders').select('*').eq('id', orderId).maybeSingle()
  if (error) throw new Error(`host-refund: order read failed: ${error.message}`)
  if (!order || order.source_type !== 'race_registration' || order.payment_provider !== HOST_PROVIDER || !order.source_id) return null
  if (order.connected_account_id !== connectedAccountId) return null

  const { data: payment, error: payErr } = await db.from('race_payments')
    .select('id, race_registration_id')
    .eq('id', order.source_id)
    .maybeSingle()
  if (payErr) throw new Error(`host-refund: payment read failed: ${payErr.message}`)
  if (!payment?.race_registration_id) return null

  const { data: reg, error: regErr } = await db.from('race_registrations')
    .select('id, race:race_events!race_event_id ( id, host_id )')
    .eq('id', payment.race_registration_id)
    .maybeSingle()
  if (regErr) throw new Error(`host-refund: registration read failed: ${regErr.message}`)
  if (!reg?.race?.host_id || reg.race.host_id !== hostId) return null
  return order
}

/**
 * @param {object} db  service-role client
 * @param {string[]} registrationIds  entries of ONE of the host's events (the page has fenced them)
 * @returns {Promise<Map<string, Array<{ order_id: string, label: 'Entry'|'Date change', remaining_cents: number, currency: string, booking_state: string|null }>>>}
 */
export async function readHostRefundables(db, registrationIds, nowMs = Date.now()) {
  const out = new Map()
  const ids = [...new Set((registrationIds || []).filter(Boolean))]
  if (!ids.length) return out

  const payments = new Map()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await db.from('race_payments')
      .select('id, race_registration_id, kind')
      .in('race_registration_id', ids.slice(i, i + CHUNK))
      .order('id')
      .range(0, 999)
    if (error) throw new Error(`host-refund: payments read failed: ${error.message}`)
    for (const p of data || []) payments.set(p.id, p)
  }
  const paymentIds = [...payments.keys()]
  const orders = []
  for (let i = 0; i < paymentIds.length; i += CHUNK) {
    const { data, error } = await db.from('orders')
      .select('id, source_type, source_id, amount_cents, refunded_amount_cents, currency')
      .eq('source_type', 'race_registration')
      .eq('payment_provider', HOST_PROVIDER)
      .eq('status', 'completed')
      .in('source_id', paymentIds.slice(i, i + CHUNK))
    if (error) throw new Error(`host-refund: orders read failed: ${error.message}`)
    orders.push(...(data || []))
  }
  if (!orders.length) return out

  const states = await readBookingStates(db, orders, nowMs)
  for (const o of orders) {
    const remaining = (Number(o.amount_cents) || 0) - (Number(o.refunded_amount_cents) || 0)
    const payment = payments.get(o.source_id)
    if (remaining <= 0 || !payment) continue
    const list = out.get(payment.race_registration_id) || []
    list.push({
      order_id: o.id,
      label: payment.kind === GAP_PAYMENT_KIND ? 'Date change' : 'Entry',
      remaining_cents: remaining,
      currency: o.currency || 'EUR',
      booking_state: states.get(o.id) ?? null,
    })
    out.set(payment.race_registration_id, list)
  }
  // The entry first, then any date change.
  for (const list of out.values()) list.sort((a, b) => (a.label === b.label ? 0 : a.label === 'Entry' ? -1 : 1))
  return out
}
