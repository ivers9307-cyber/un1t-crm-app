// POST /api/hosts/[id]/hire-fees/[feeId]/waive — HIREFEE.1
//
// Body: { reason }
//
// Staff waive a venue hire fee the host has not paid and that is not being
// charged (status in WAIVABLE: pending, retry_scheduled, outstanding; never
// `charging`, never `charged`). Recorded with who, when and why.
//
// Never waive a paid fee, in this order:
//   1. Stripe is asked for the fee's PaymentIntents (skipped when the host has
//      no Stripe customer: nothing can have been paid). One that succeeded
//      means the fee is paid: nothing is waived, an outstanding row is settled
//      as charged, and the answer is 409 already_paid. One still processing
//      is 409.
//   2. Every open intent for the fee (a Pay now page left open, say) is
//      cancelled; one that will not cancel may just have been paid, so the
//      answer is 409 and nothing is waived.
//   3. The write is guarded on the status, attempts and payment intent id read
//      before step 1, so a charge run or a Pay now that took the fee (or
//      recorded a new payment for it) meanwhile wins: zero rows is 409.
//
// Manager+ (ADMIN_ROLES on the active role); the host in the caller's
// organisation and the fee that host's, else 404.
// 200 { success, data: { fee } }; 400 no reason; 409 not waivable now.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { loadHostForOrg } from '@/lib/hosts'
import { staffHireFeeWaiveSchema } from '@/lib/schemas'
import { HIRE_FEE_STAFF_ROLES, activeOrgId, readStaffHireFee } from '@/lib/host-hire-fee-staff'
import { WAIVABLE } from '@/lib/host-hire-fee'
import { readHostStripeRow } from '@/lib/host-billing'
import { findFeePaymentIntents, cancelPaymentIntent } from '@/lib/host-hire-stripe'
import { settleOutstandingFee } from '@/lib/host-hire-fee-run'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG_MODULE = 'host-hire-fee-waive'
const GATE = { permission: null, location: false, roles: [...HIRE_FEE_STAFF_ROLES], forbiddenMessage: 'Manager+ required' }
/** Intents that could still be paid later (the charge run's own list). */
const OPEN_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action'])
const IN_FLIGHT_STATUSES = new Set(['processing', 'requires_capture'])

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
const conflict = (code, error) => NextResponse.json({ success: false, code, error }, { status: 409 })
const NOT_WAIVABLE = 'This fee cannot be waived now: it is being charged, already paid or already closed. Refresh to see its state.'
const FEE_CHANGED = 'This fee changed while it was being waived (a charge or a payment by the host may have started). Nothing was waived. Refresh and try again.'

export const POST = withAuth({ ...GATE, schema: staffHireFeeWaiveSchema }, async ({ user, db, params, input }) => {
  const orgId = activeOrgId(user)
  if (!orgId) return NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 })
  const host = await loadHostForOrg(db, params?.id, orgId)
  if (!host) return notFound()
  const fee = await readStaffHireFee(db, host.id, params?.feeId)
  if (!fee) return notFound()
  if (!WAIVABLE.includes(fee.status)) return conflict('not_waivable', NOT_WAIVABLE)

  // (1) What Stripe holds for this fee.
  const stripeRow = await readHostStripeRow(db, host.id)
  if (!stripeRow) return notFound()
  if (stripeRow.stripe_customer_id) {
    let intents
    try {
      intents = await findFeePaymentIntents(stripeRow.stripe_customer_id, fee.id)
    } catch (err) {
      logWarn(LOG_MODULE, 'could not list the fee\'s payments; nothing waived', { feeId: fee.id, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.type ?? 'threw' })
      return conflict('stripe_unavailable', 'Stripe could not be reached to check this fee has not been paid. Nothing was waived. Try again.')
    }
    const paid = intents.find((pi) => pi.status === 'succeeded')
    if (paid) {
      if (fee.status === 'outstanding') {
        const settled = await settleOutstandingFee(db, fee, {
          paymentIntentId: paid.id,
          paidVia: paid.metadata?.paid_via === 'host_paid' ? 'host_paid' : 'auto',
          host: stripeRow,
        })
        if (!settled) logError(LOG_MODULE, 'a paid fee left outstanding meanwhile; the charge run reconciles it', { feeId: fee.id, paymentIntentId: paid.id })
      }
      return conflict('already_paid', 'This fee has already been paid, so it was not waived. Refresh to see it. Refund it instead if the host should not pay.')
    }
    if (intents.some((pi) => IN_FLIGHT_STATUSES.has(pi.status))) {
      return conflict('payment_processing', 'A payment for this fee is still going through. Check back in a few minutes.')
    }

    // (2) No open payment may be completed after the waive.
    for (const pi of intents.filter((i) => OPEN_INTENT_STATUSES.has(i.status))) {
      if (!(await cancelPaymentIntent(pi.id))) {
        return conflict('payment_in_progress', 'A payment for this fee is in progress, so it was not waived. Check back in a few minutes.')
      }
    }
  }

  // (3) The guarded write.
  let q = db
    .from('host_hire_fees')
    .update({
      status: 'waived',
      waived_at: new Date().toISOString(),
      waived_by: user.id,
      waive_reason: input.reason,
      next_attempt_at: null,
      charge_started_at: null,
    })
    .eq('id', fee.id)
    .eq('host_id', host.id)
    .in('status', [...WAIVABLE])
    .eq('status', fee.status)
    .eq('attempts', fee.attempts)
  // A Pay now records its new intent before it hands the host a secret, so an
  // intent id that changed since the fee was read is a payment this waive never saw.
  q = fee.stripe_payment_intent_id ? q.eq('stripe_payment_intent_id', fee.stripe_payment_intent_id) : q.is('stripe_payment_intent_id', null)
  const { data, error } = await q.select('id, status, waived_at, waive_reason')
  if (error) throw new Error(`host hire fees: waive failed (${error.code ?? 'no code'})`)
  if (!data?.length) return conflict('fee_changed', FEE_CHANGED)
  return NextResponse.json({ success: true, data: { fee: data[0] } })
})
