// POST /api/orders/[id]/refund
//
// Operator-initiated refund for a completed order. Owners and masters at
// the order's location, with a reason (REFUNDLEDGER.1, Richard's decision
// 19 Nov 2026).
//
// Body:
//   amount_cents?: number    // partial refund; omit for the whole remaining balance
//   reason: string           // required; stored on the refund row
//   cancel_booking?: boolean // REFUNDCANCEL.1: required on a PARTIAL refund of an
//                            // upcoming event entry (cancel it, or keep it);
//                            // a full refund always cancels the booking
//
// This file signs the caller in, fences the order to their studios and files
// the un1t.online refund card. Steps 2-7 below run in the shared refund core
// (runOrderRefund, src/lib/order-refund.js), which the host route runs too.
//
// Flow (REFUNDLEDGER.1, mig 853):
//   1. Resolve the order + verify caller has access
//   2. Reject an unsupported provider (resolveRefund)
//   3. CLAIM the refund in the database (claim_order_refund): the order row is
//      locked and a 'requested' refund recorded before any money moves, so two
//      refunds can never be in flight on one order. The same amount asked again
//      resumes that refund with the same idempotency key.
//   4. Refund via the order's provider — Revolut (internal events/deposits)
//      or the host's Stripe connected account (third-party events). A FULL
//      refund also returns UN1T's per-ticket booking fee; a partial keeps it.
//   5. Record the answer (finish_order_refund): completed adds to the order's
//      total and flips it to 'refunded' when nothing is left; a refusal frees
//      the order; no answer keeps it held for a retry.
//   6. Cascade to source row (race_payments / cars.deposit_status), and to the
//      event entry by the saved choice (REFUNDCANCEL.1). A paid trial or an
//      offer (ORDERSTRIALS.1, mig 855) changes nothing on its source: the
//      order page says what to undo by hand.
//   7. Emit ORDER_REFUNDED event + apply tag rules
//
// A un1t.online order (a trial or offer the CRM sold through un1t.online)
// never reaches steps 3-7: the CRM does not refund there. It files the
// record-only refund card instead (fileUn1tRefundCard) and answers
// { refund_card_id }.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser, assertLocationAccessOr404, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { validateBody } from '@/lib/validate'
import { logError, logInfo } from '@/lib/log'
import { fileRefundCard } from '@/lib/un1t-online-approval'
import { runOrderRefund } from '@/lib/order-refund'

// Kept importable from here: tests and the role sweep read them off the route.
export { resolveRefund, refundOutcomeUnknown } from '@/lib/order-refund'

// ORDERSTRIALS.1 — the source rows a un1t.online order can come from, and
// where the buyer's un1t.online user id lives on each.
const UN1T_SOURCE_TABLES = Object.freeze({
  trial_purchase: 'trial_purchases',
  offer_purchase: 'offer_purchases',
  staff_payment_link: 'staff_payment_links', // ORDERSMORE.1
  class_fee: 'class_fees',
})

/**
 * ORDERSTRIALS.1 — a un1t.online sale is refunded by hand in un1t.online's
 * owner console: the CRM never refunds there. Refunding the order files the
 * record-only refund card (fileRefundCard) that staff approve once it is done,
 * and leaves the order, and the refund ledger, alone.
 */
async function fileUn1tRefundCard(db, order, { reason, amountCents, actorId }) {
  if (order.status !== 'completed') {
    return NextResponse.json({ success: false, error: `Only completed orders can be refunded (current status: ${order.status}).`, code: 'invalid_status' }, { status: 409 })
  }
  let un1tUserId = null
  const table = UN1T_SOURCE_TABLES[order.source_type]
  if (table) {
    const { data, error } = await db.from(table).select('un1t_user_id').eq('id', order.source_id).maybeSingle()
    if (error) logError('orders-refund', 'un1t.online source row unreadable for the refund card', { err: error, orderId: order.id })
    un1tUserId = data?.un1t_user_id ?? null
  }
  const { approvalId } = await fileRefundCard(db, {
    locationId: order.location_id,
    contactId: order.contact_id || null,
    un1tUserId,
    reason: 'member_request',
    transactionIds: order.payment_provider_ref ? [String(order.payment_provider_ref)] : [],
    amountCents: amountCents ?? Math.max(0, Number(order.amount_cents) - (Number(order.refunded_amount_cents) || 0)),
    currency: order.currency || 'EUR',
    origin: 'staff',
    originRef: order.id,
    note: reason,
  })
  if (!approvalId) {
    return NextResponse.json({ success: false, error: 'Could not file the refund card. Nothing was refunded. Try again.', code: 'refund_card_failed' }, { status: 503 })
  }
  logInfo('orders-refund', 'un1t.online refund card filed', { orderId: order.id, approvalId, actorId })
  return NextResponse.json({
    success: true,
    data: { order_id: order.id, refund_card_id: approvalId, refund_in: 'un1t_online' },
  })
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({
  amount_cents: z.number().int().positive().optional(),
  reason: z.string().trim().min(1, 'Give a reason for the refund.').max(500),
  // REFUNDCANCEL.1 — on a partial refund of an upcoming event entry: cancel
  // the booking (true) or keep it (false). Ignored on a full refund.
  cancel_booking: z.boolean().optional(),
  // The form's id for this refund request: a retry carries the same one, so a
  // refund that already went through is never paid again (mig 888).
  request_id: z.string().trim().min(8).max(100).optional(),
})

// Who may refund: owners and masters at the order's studio (masters pass
// hasRoleAtLocation). REFUNDLEDGER.1 — managers could refund before.
const REFUND_ROLES = Object.freeze(['owner'])
const REFUND_ROLE_ERROR = 'Only owners and masters can refund an order.'

export async function POST(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'orders')) {
    return NextResponse.json({ success: false, error: 'Orders feature is disabled at this location' }, { status: 403 })
  }
  if (!hasRoleAtAnyLocation(user, REFUND_ROLES)) {
    return NextResponse.json({ success: false, error: REFUND_ROLE_ERROR }, { status: 403 })
  }

  const validation = await validateBody(request, Body, { allowEmpty: true })
  if (!validation.ok) return validation.response
  const body = validation.data

  const db = createServerClient()
  const { data: order, error: lookupErr } = await db
    .from('orders')
    .select('*')
    .eq('id', params.id)
    .single()
  if (lookupErr || !order) {
    return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 })
  }

  const guard = assertLocationAccessOr404(user, order.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the order's location, not the caller's active studio.
  if (!hasPermissionForLocation(user, order.location_id, 'orders')) {
    return NextResponse.json({ success: false, error: 'Orders feature is disabled at this location' }, { status: 403 })
  }
  if (!hasRoleAtLocation(user, order.location_id, REFUND_ROLES)) {
    return NextResponse.json({ success: false, error: REFUND_ROLE_ERROR }, { status: 403 })
  }

  if (order.payment_provider === 'un1t_online') {
    return fileUn1tRefundCard(db, order, { reason: body.reason, amountCents: body.amount_cents ?? null, actorId: user.id })
  }

  const result = await runOrderRefund(db, order, {
    amountCents: body.amount_cents ?? null,
    reason: body.reason,
    cancelBooking: body.cancel_booking,
    requestId: body.request_id ?? null,
    actor: { type: 'staff', id: user.id },
  })
  return NextResponse.json(result.body, { status: result.status })
}
