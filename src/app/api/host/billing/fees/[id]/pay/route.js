// POST /api/host/billing/fees/[id]/pay — HIREFEE.1
//
// Pay now: the host pays an OUTSTANDING venue hire fee on the page, with the
// saved card or a new one (the bank's approval step is available because the
// host is present). Returns the client secret of a card-only PaymentIntent on
// the PLATFORM account for the row's own amount_cents (never re-computed).
//
// Never twice, in this order:
//   1. only an `outstanding` row of THIS host (another host's or an unknown
//      id is 404; any other status is 409: `charging` is a charge under way);
//   2. Stripe is asked for the fee's PaymentIntents: one that succeeded
//      settles the fee (paid_via from its metadata) and answers
//      { already_paid: true }; one processing answers 409;
//   3. every open intent for the fee is cancelled, so open intents never
//      stack; one that will not cancel (it may just have been paid) is 409
//      and nothing is created;
//   4. the new intent is created, and its id stored on the row by an update
//      guarded on status = 'outstanding' and on the intent id read in step 1.
//      When that matches no row the fee was claimed meanwhile (staff Retry
//      now, or a second Pay now tab): the new intent is cancelled
//      and the answer is 409. A client secret is only ever returned for an
//      intent recorded on an outstanding row.
// /pay/confirm settles the fee after the browser confirms; the hourly run's
// backstop settles it if the tab is closed first.
//
// HIREFEE.2 — the body (optional, hostHirePayStartSchema) says which way:
//   * { use_saved_card: true }: the intent is made on the host's saved card
//     (read here, never sent by the browser), still on-session and confirmed
//     in the browser (confirmCardPayment), so a 3-D Secure step runs on the
//     page. A host with no saved card or no consent is 409 no_saved_card
//     before anything at Stripe.
//   * { save_card: true }: a new card the host asked to keep; the intent asks
//     Stripe to keep it (setup_future_usage) and /pay/confirm saves it.
//   * neither: a new card, not kept (as before).
// Steps 1-4 are the same for every way.
//
// 200 { success, data: { clientSecret } | { already_paid: true } } (the saved
// card's id never leaves the server: the intent already has it attached);
// 400 a bad body; 401 not a host; 403 view_only; 404 not theirs; 409 not payable now.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { hostHireFeeIdSchema, hostHirePayStartSchema } from '@/lib/schemas'
import { readHostFee, readHostStripeRow } from '@/lib/host-billing'
import { ensureHostCustomer, findFeePaymentIntents, cancelPaymentIntent, createPayNowIntent } from '@/lib/host-hire-stripe'
import { settleOutstandingFee } from '@/lib/host-hire-fee-run'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG_MODULE = 'host-billing-pay'
/** Intents that could still be paid later (the charge run's own list). */
const OPEN_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action'])
const IN_FLIGHT_STATUSES = new Set(['processing', 'requires_capture'])

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
const conflict = (code, error) => NextResponse.json({ success: false, code, error }, { status: 409 })

export const POST = withHostAuth(async ({ session, host, db, request, params }) => {
  if (session.impersonatedBy) return NextResponse.json({ success: false, error: 'view_only' }, { status: 403 })

  const id = hostHireFeeIdSchema.safeParse(params?.id)
  if (!id.success) return notFound()
  const fee = await readHostFee(db, host.id, id.data)
  if (!fee) return notFound()

  const validation = await validateBody(request, hostHirePayStartSchema, { allowEmpty: true })
  if (!validation.ok) return validation.response
  const useSavedCard = validation.data.use_saved_card === true
  const saveCard = validation.data.save_card === true

  if (fee.status !== 'outstanding') {
    return conflict('not_payable', fee.status === 'charging'
      ? 'A payment for this fee is already being taken. Check back in a few minutes.'
      : 'This fee has nothing to pay.')
  }

  const row = await readHostStripeRow(db, host.id)
  if (!row) return notFound()
  // The saved card goes with its consent; without both there is nothing to use.
  const savedCardId = useSavedCard && row.hire_consent_at ? row.hire_payment_method_id : null
  if (useSavedCard && !savedCardId) {
    return conflict('no_saved_card', 'There is no saved card to pay with. Use a different card.')
  }
  const customerId = await ensureHostCustomer(db, row)

  // (2) What Stripe already holds for this fee.
  const intents = await findFeePaymentIntents(customerId, fee.id)
  const paid = intents.find((pi) => pi.status === 'succeeded')
  if (paid) {
    const settled = await settleOutstandingFee(db, fee, {
      paymentIntentId: paid.id,
      paidVia: paid.metadata?.paid_via === 'host_paid' ? 'host_paid' : 'auto',
      host: row,
      event: fee.race_events ?? null,
    })
    if (!settled) {
      // The row left `outstanding` meanwhile. Fine when it is charged with this
      // payment (the run settled it); anything else is money on a fee that is
      // no longer owed, for a person to look at.
      const now = await readHostFee(db, host.id, fee.id)
      if (!(now?.status === 'charged' && now.stripe_payment_intent_id === paid.id)) {
        logError(LOG_MODULE, 'a succeeded payment is on a fee that is not outstanding', {
          feeId: fee.id, status: now?.status ?? null, paymentIntentId: paid.id,
        })
      }
    }
    return NextResponse.json({ success: true, data: { already_paid: true } })
  }
  if (intents.some((pi) => IN_FLIGHT_STATUSES.has(pi.status))) {
    return conflict('payment_processing', 'A payment for this fee is still going through. Check back in a few minutes.')
  }

  // (3) No open intent may be paid behind the new one.
  for (const pi of intents.filter((i) => OPEN_INTENT_STATUSES.has(i.status))) {
    if (!(await cancelPaymentIntent(pi.id))) {
      return conflict('payment_in_progress', 'A payment for this fee is in progress. Check back in a few minutes.')
    }
  }

  // (4) The new intent, for the row's own amount, recorded on a row still outstanding.
  // Guarded on the intent id read above too, so of two Pay now calls racing
  // only one records its intent; the other matches no row and cancels its own.
  const created = await createPayNowIntent({ fee, customerId, paymentMethodId: savedCardId, saveCard })
  let q = db
    .from('host_hire_fees')
    .update({ stripe_payment_intent_id: created.paymentIntentId })
    .eq('id', fee.id)
    .eq('host_id', host.id)
    .eq('status', 'outstanding')
  q = fee.stripe_payment_intent_id ? q.eq('stripe_payment_intent_id', fee.stripe_payment_intent_id) : q.is('stripe_payment_intent_id', null)
  const { data, error } = await q.select('id')
  if (error || !data?.length) {
    await cancelPaymentIntent(created.paymentIntentId)
    if (error) {
      logError(LOG_MODULE, 'could not record the Pay now intent; it was cancelled', { feeId: fee.id, code: error.code ?? null })
      return NextResponse.json({ success: false, error: 'Something went wrong. Try again.' }, { status: 500 })
    }
    return conflict('not_payable', 'A payment for this fee is already being taken. Check back in a few minutes.')
  }
  return NextResponse.json({ success: true, data: { clientSecret: created.clientSecret } })
})
