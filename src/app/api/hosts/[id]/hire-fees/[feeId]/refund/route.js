// POST /api/hosts/[id]/hire-fees/[feeId]/refund — HIREFEE.1
//
// Body: { amount_cents?, reason, request_id }
//
// Owners and masters (as for an order; a manager is 403) refund a charged
// venue hire fee, in full (amount omitted: everything not yet refunded) or in
// part, on its PaymentIntent on the PLATFORM account. Only a `charged` fee (a
// part-refunded one stays `charged`) with a recorded PaymentIntent. A fee
// already `refunded` answers 200 with `already_refunded` and Stripe is not
// called (a repeat of the full refund that was recorded).
//
// In this order:
//   0. SYNC: for a `charged` row with a PaymentIntent, Stripe's refunded total
//      is read and written first (syncRefundedTotal below), so a refund made
//      earlier but never recorded (its total read failed) is repaired by the
//      next request. A REQUEST THAT DISCOVERS UNRECORDED MONEY NEVER ALSO MOVES
//      MONEY: when this sync changed the row, no refund is created. Fully
//      refunded → 200 already_refunded; otherwise 409 already_part_refunded
//      with the fresh row, so staff check the amount before refunding more.
//      THIS SYNC FAILS CLOSED: when the total cannot be read, or the write (or
//      the re-read) fails, no refund is created and the answer is 503. Refusing
//      for a moment can be undone; a second refund against a stale row cannot;
//   1. the amount is checked BEFORE Stripe: a positive whole number no larger
//      than amount_cents - refunded_amount_cents of the row (400);
//   2. Stripe refunds it with the key hire-refund:<fee.id>:<request_id>, so the
//      same request repeated (a double click, a retry after a timeout) is the
//      same refund; the reason and who refunded go on the refund's metadata.
//      The same key with different values is a 409. A refund Stripe refuses
//      is a 409 after the row is synced, carrying the fresh row;
//   3. STRIPE'S RUNNING TOTAL IS THE TRUTH. The sync again: the total refunded
//      on the payment is written as refunded_amount_cents (never "what was
//      read plus this amount"), `refunded` once it reaches amount_cents, in one
//      update guarded by status = 'charged' AND refunded_amount_cents < total
//      (raiseHireFeeRefundedTotal, shared with the platform Stripe webhook).
//      The same update stores the reason typed as refund_reason (HIREFEE.2,
//      mig 899; a later partial refund replaces it with the newest) with who
//      refunded, when and the Stripe refund id.
//      Zero rows: another request (or this one, repeated) already recorded
//      this total or more; the row is read again and returned, 200, with
//      `recorded` true only when it does hold at least that total. So a repeat
//      never counts twice and concurrent refunds converge. When the total
//      cannot be read after the refund was made, nothing is written (no
//      guessed number), it is logged, and the answer is 200 with
//      `recorded: false`: pressing Refund on the fee again records it in step
//      0 and stops there, or step 0 fails and that request stops with a 503.
//      Either way no second refund is made.
//   4. THE WEBHOOK MAY RECORD THE TOTAL FIRST: charge.refunded reaches
//      /api/webhooks/stripe-platform, which writes the same total (and
//      'Refunded in Stripe' when the row had no reason) before step 3 does, so
//      step 3 matches nothing. When the row then holds exactly this request's
//      total and not this refund's id, the details of step 3 (reason, who,
//      when, refund id) are written on their own, guarded on that total. A
//      later total on the row means a newer refund owns them: left alone.
// Nothing else changes: not the event, not the host's card, not any other fee.
//
// The host in the caller's organisation and the fee that host's, else 404.
// 200 { success, data: { status, refunded_amount_cents, recorded } |
//   { recorded: false, message } | { …, already_refunded: true } };
// 400 bad amount or body; 403 not owner or master; 409 not refundable now;
// 503 the fee could not be checked with Stripe, nothing refunded.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { loadHostForOrg } from '@/lib/hosts'
import { staffHireFeeRefundSchema } from '@/lib/schemas'
import { HIRE_FEE_REFUND_ROLES, activeOrgId, readStaffHireFee, refundableCents } from '@/lib/host-hire-fee-staff'
import { refundHireFee, readRefundedTotal } from '@/lib/host-hire-stripe'
import { raiseHireFeeRefundedTotal } from '@/lib/host-hire-fee-refund-sync'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG_MODULE = 'host-hire-fee-refund'
const GATE = {
  permission: null,
  location: false,
  roles: [...HIRE_FEE_REFUND_ROLES],
  forbiddenMessage: 'Only owners and masters can refund a venue hire fee.',
}

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
const conflict = (code, error, data) => NextResponse.json({ success: false, code, error, ...(data ? { data } : {}) }, { status: 409 })
const rowView = (f) => ({ status: f.status, refunded_amount_cents: f.refunded_amount_cents ?? 0 })
const CHECK_FAILED = 'Could not check this fee with Stripe. Nothing was refunded. Try again in a moment.'
const SENT_NOT_RECORDED = 'Refund sent. Press Refund on this fee again to update the record; no second refund will be made.'

/**
 * Read Stripe's refunded total for the fee's payment and write it, under the
 * guard status = 'charged' AND refunded_amount_cents < total (`refunded` once
 * the total reaches amount_cents). Throws when the total cannot be read.
 * @returns {Promise<{ total: number, row: any }>} the row after the sync (re-read when nothing was written)
 */
async function syncRefundedTotal(db, fee, hostId, extra = {}) {
  const total = await readRefundedTotal(fee.stripe_payment_intent_id)
  const { row: written, error } = await raiseHireFeeRefundedTotal(db, { fee, hostId, total, extra })
  if (error) {
    logError(LOG_MODULE, 'could not record the refunded total', { feeId: fee.id, total, code: error.code ?? null })
    throw new Error(`host hire fees: refund record failed (${error.code ?? 'no code'})`)
  }
  if (written) return { total, written: true, row: { ...fee, ...written } }
  return { total, written: false, row: (await readStaffHireFee(db, hostId, fee.id)) ?? fee }
}

/**
 * Step 4 (see the header): the total was recorded by someone else (the
 * platform webhook) at exactly this request's total, without this refund's
 * details. Write them, guarded on that total. Never fails the response: the
 * money is recorded either way.
 */
async function recordDetailsAfterOtherWriter(db, result, hostId, details) {
  const row = result.row
  if (result.written || row.refunded_amount_cents !== result.total || row.stripe_refund_id === details.stripe_refund_id) return row
  const { data, error } = await db
    .from('host_hire_fees')
    .update(details)
    .eq('id', row.id)
    .eq('host_id', hostId)
    .in('status', ['charged', 'refunded'])
    .eq('refunded_amount_cents', result.total)
    .select('status, refunded_amount_cents')
  if (error) {
    logWarn(LOG_MODULE, 'refund recorded but its reason and details were not', { feeId: row.id, code: error.code ?? null })
    return row
  }
  return data?.length ? { ...row, ...details, ...data[0] } : row
}

export const POST = withAuth({ ...GATE, schema: staffHireFeeRefundSchema }, async ({ user, db, params, input }) => {
  const orgId = activeOrgId(user)
  if (!orgId) return NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 })
  const host = await loadHostForOrg(db, params?.id, orgId)
  if (!host) return notFound()
  const fee = await readStaffHireFee(db, host.id, params?.feeId)
  if (!fee) return notFound()

  if (fee.status === 'refunded') {
    return NextResponse.json({ success: true, data: { ...rowView(fee), already_refunded: true } })
  }

  // (0) Sync the row with Stripe's refunded total before judging anything.
  let row = fee
  if (fee.status === 'charged' && fee.stripe_payment_intent_id) {
    try {
      row = (await syncRefundedTotal(db, fee, host.id)).row
    } catch (err) {
      // Fail closed: the row may be behind Stripe, so nothing is refunded.
      logError(LOG_MODULE, 'could not sync the refunded total before the refund; nothing refunded', {
        feeId: fee.id, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.type ?? 'threw',
      })
      return NextResponse.json({ success: false, error: CHECK_FAILED }, { status: 503 })
    }
    if (row.status === 'refunded') {
      return NextResponse.json({ success: true, data: { ...rowView(row), already_refunded: true } })
    }
    // Unrecorded money was found and recorded: stop here, move no money.
    if ((row.refunded_amount_cents ?? 0) !== (fee.refunded_amount_cents ?? 0)) {
      const done = new Intl.NumberFormat('en-IE', { style: 'currency', currency: row.currency || 'EUR' }).format((row.refunded_amount_cents ?? 0) / 100)
      return conflict(
        'already_part_refunded',
        `A refund of ${done} was already made on this fee and is now recorded. Check the amount and try again if you still want to refund more.`,
        rowView(row),
      )
    }
  }

  // (1) What may be refunded, judged before Stripe is called.
  const remaining = refundableCents(row)
  if (remaining <= 0) {
    return conflict('not_refundable', 'Only a paid fee with something left to refund can be refunded. Refresh to see its state.')
  }
  const amount = input.amount_cents ?? remaining
  if (amount > remaining) {
    const most = new Intl.NumberFormat('en-IE', { style: 'currency', currency: row.currency || 'EUR' }).format(remaining / 100)
    return NextResponse.json({ success: false, error: `At most ${most} can be refunded on this fee.` }, { status: 400 })
  }

  // (2) The refund at Stripe.
  let refund
  try {
    refund = await refundHireFee({
      paymentIntentId: row.stripe_payment_intent_id,
      amountCents: amount,
      idempotencyKey: `hire-refund:${row.id}:${input.request_id}`,
      metadata: { hire_fee_id: row.id, reason: input.reason, refunded_by: user.id },
    })
  } catch (err) {
    const e = /** @type {any} */ (err)
    if (e?.type === 'StripeIdempotencyError') {
      logWarn(LOG_MODULE, 'refund request id reused with different values; nothing refunded', { feeId: row.id })
      return conflict('refund_request_changed', 'This refund was already sent with different details. Close the dialog, refresh and start again.')
    }
    if (e?.type !== 'StripeInvalidRequestError') throw err
    logWarn(LOG_MODULE, 'Stripe refused the refund; nothing recorded', { feeId: row.id, code: e.code ?? null })
    // Repair the row before answering: the refusal may be because more was
    // refunded than the row shows.
    let fresh = row
    try {
      fresh = (await syncRefundedTotal(db, row, host.id)).row
    } catch (syncErr) {
      logWarn(LOG_MODULE, 'could not sync the refunded total after a refusal', { feeId: row.id, code: /** @type {any} */ (syncErr)?.code ?? /** @type {any} */ (syncErr)?.type ?? 'threw' })
    }
    return conflict('refund_refused', 'Stripe refused the refund, so nothing was refunded. Check the payment in Stripe.', rowView(fresh))
  }

  // (3) Record Stripe's running total.
  const details = {
    refunded_at: new Date().toISOString(),
    refunded_by: user.id,
    stripe_refund_id: refund.refundId,
    refund_reason: input.reason,
  }
  let result
  try {
    result = await syncRefundedTotal(db, row, host.id, details)
  } catch (err) {
    logError(LOG_MODULE, 'a refund went through at Stripe but was not recorded yet; the next refund request records it', {
      feeId: row.id, refundId: refund.refundId, amountCents: amount, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.type ?? 'threw',
    })
    return NextResponse.json({ success: true, data: { recorded: false, message: SENT_NOT_RECORDED } })
  }
  const recorded = (result.row.refunded_amount_cents ?? 0) >= result.total
  // (4) The webhook may have recorded this total first.
  if (recorded) result.row = await recordDetailsAfterOtherWriter(db, result, host.id, details)
  return NextResponse.json({
    success: true,
    data: { ...rowView(result.row), recorded, ...(recorded ? {} : { message: SENT_NOT_RECORDED }) },
  })
})
