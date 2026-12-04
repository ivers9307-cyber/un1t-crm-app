// POST /api/host/orders/[id]/refund — REFUNDCANCEL.2
//
// A host refunds an entry of one of their OWN events (Richard, 1 Dec 2026:
// refunds for a host's event are issued by the host; owners and masters keep
// /api/orders/[id]/refund as a backstop). The money comes back from the
// host's own Stripe account.
//
// Body:
//   amount_cents?: number    // partial refund; omit for the whole remaining balance
//   reason: string           // required; stored on the refund row
//   cancel_booking?: boolean // required on a PARTIAL refund of an upcoming
//                            // entry (cancel it, or keep it); a full refund
//                            // always cancels the booking
//
// The fence is resolveHostOrder (src/lib/host-refund.js): an event entry
// payment, paid by stripe_connect on this host's own Stripe account, on an
// event this host owns. Everything
// else (another host's order, a UN1T event, a donation, a Revolut order, an
// unknown id) is 404, so order ids cannot be probed across hosts.
//
// The refund itself is the SAME core the staff route runs (runOrderRefund):
// claim, provider, record, cancel-or-keep the booking, event. It is recorded
// as the host.
//
// An admin VIEWING AS a host is refused (403 view_as): the staff refund is
// owners and masters only, and view-as must never be a way around that gate.
// Staff refund a host's event from the Orders page.
//
// Status codes: 401 not a host session; 403 view-as; 404 not theirs; 400 a bad body or a
// missing choice; otherwise the core's own answer.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { hostMoveActor } from '@/lib/host-move-session'
import { resolveHostOrder } from '@/lib/host-refund'
import { runOrderRefund } from '@/lib/order-refund'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({
  amount_cents: z.number().int().positive().optional(),
  reason: z.string().trim().min(1, 'Give a reason for the refund.').max(500),
  cancel_booking: z.boolean().optional(),
  // The dialog's id for this refund request: a retry carries the same one, so
  // a refund that already went through is never paid again (mig 888).
  request_id: z.string().trim().min(8).max(100).optional(),
})

export const POST = withHostAuth(async ({ session, host, db, request, params }) => {
  if (session.impersonatedBy) {
    return NextResponse.json({ success: false, code: 'view_as', error: 'Refunds are not available while viewing as a host. Refund from the Orders page.' }, { status: 403 })
  }
  const validation = await validateBody(request, Body)
  if (!validation.ok) return validation.response
  const body = validation.data

  const order = await resolveHostOrder(db, host.id, params?.id, { connectedAccountId: host.stripe_connected_account_id ?? null })
  if (!order) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

  const result = await runOrderRefund(db, order, {
    amountCents: body.amount_cents ?? null,
    reason: body.reason,
    cancelBooking: body.cancel_booking,
    requestId: body.request_id ?? null,
    actor: { type: 'host', id: host.id, label: hostMoveActor(session).name },
  })
  return NextResponse.json(result.body, { status: result.status })
})
