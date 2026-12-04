// POST /api/host/billing/fees/[id]/pay/confirm — HIREFEE.1
//
// Body: { payment_intent_id }
//
// After the browser confirms a Pay now payment, the server asks Stripe
// (never the browser) whether it went through: the intent must have
// succeeded, belong to THIS host's customer and carry this fee's id in its
// metadata. Then the fee moves outstanding → charged (paid_via from the
// intent's metadata: 'host_paid' for a Pay now intent, else 'auto') under an
// update guarded on status = 'outstanding', the host is sent a receipt (a
// notifier failure never fails the response), and any other open intent for
// the fee is cancelled, best effort.
//
//   * Already charged with this same intent (a second tap, or the hourly
//     backstop got there first): success, nothing written, no second receipt.
//   * The intent succeeded but the row is in any other state (charging,
//     waived, charged by another intent, ...): nothing is written, the case
//     is logged with logError and the answer is 409 so a person looks at it.
//
// HIREFEE.2 — keeping the card. When the INTENT asked to keep its card
// (setup_future_usage 'off_session' and metadata.save_card, both set by the
// pay route at creation; nothing the browser sends here counts) and the fee
// ends charged with it, the card becomes the host's card on file through
// writeHostCard, with a fresh consent, after Stripe says it is a card
// attached to this host's customer. Saving never fails the payment: a failure
// is logged and the answer says card_saved: false. Once the new card is on
// file, the card it replaced is detached at Stripe (detachReplacedCard, best
// effort; a card a charge in progress has frozen is kept). The card is kept
// only by the request that settled the fee, or by a later one while the fee's
// charged_at is within PAY_NOW_CARD_SAVE_WINDOW_MS (15 minutes: a second tap,
// or the hourly run settling it first). A replay of an old confirm after that
// writes no card and no consent and detaches nothing: card_saved: false.
//
// 200 { success, data: { status: 'charged', card_saved? } }; 400 a bad body or an intent
// that is not this fee's; 401 not a host; 403 view_only; 404 not theirs;
// 409 not paid (yet), or needs a person.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { hostHireFeeIdSchema, hostHirePayConfirmSchema } from '@/lib/schemas'
import { readHostFee, readHostStripeRow, writeHostCard, PAY_NOW_CARD_SAVE_WINDOW_MS } from '@/lib/host-billing'
import {
  retrievePaymentIntent, findFeePaymentIntents, cancelPaymentIntent, readCustomerCard, detachReplacedCard, SAVE_CARD_FLAG,
} from '@/lib/host-hire-stripe'
import { settleOutstandingFee } from '@/lib/host-hire-fee-run'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG_MODULE = 'host-billing-pay'

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
/** @param {boolean|undefined} [cardSaved] present only when the intent asked to keep its card */
const charged = (cardSaved) => NextResponse.json({
  success: true,
  data: { status: 'charged', ...(cardSaved === undefined ? {} : { card_saved: cardSaved }) },
})
const notThisFee = () => NextResponse.json(
  { success: false, code: 'payment_mismatch', error: 'That payment is not for this fee.' },
  { status: 400 },
)
const needsPerson = () => NextResponse.json(
  { success: false, code: 'needs_review', error: 'Your payment went through, but this fee needs a look from the studio. They will be in touch.' },
  { status: 409 },
)
/** Intents that could still be paid later (the charge run's own list). */
const OPEN_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action'])

/**
 * Best effort, once the fee is settled: cancel any other open intent for it
 * (another tab's Pay now), so it cannot be paid a second time. Failures are
 * logged and never fail the response.
 */
async function cancelOtherOpenIntents(customerId, feeId, settledId) {
  try {
    const intents = await findFeePaymentIntents(customerId, feeId)
    for (const pi of intents) {
      if (pi.id === settledId || !OPEN_INTENT_STATUSES.has(pi.status)) continue
      if (!(await cancelPaymentIntent(pi.id))) {
        logWarn(LOG_MODULE, 'could not cancel a leftover open payment for a settled fee', { feeId, paymentIntentId: pi.id })
      }
    }
  } catch (err) {
    logWarn(LOG_MODULE, 'could not list leftover payments for a settled fee', { feeId, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.type ?? 'threw' })
  }
}

const idOf = (v) => (v && typeof v === 'object' ? v.id : v) || null

/** Did the pay route make this intent to keep its card? Read from the intent only. */
const intentKeepsCard = (pi) =>
  pi.setup_future_usage === 'off_session' && pi.metadata?.save_card === SAVE_CARD_FLAG && pi.metadata?.paid_via === 'host_paid'

/**
 * Make the paid intent's card the host's card on file. Never throws: the fee
 * is already settled, so a failure is logged and answered as false.
 * @returns {Promise<boolean>}
 */
async function keepPaidCard({ db, hostRow, pi, feeId, consentBy }) {
  try {
    if (!pi.payment_method) throw new Error('the payment has no payment method')
    if (hostRow.hire_payment_method_id === pi.payment_method) return true // a second tap: already on file
    const card = await readCustomerCard(pi.payment_method, hostRow.stripe_customer_id)
    if (!card) throw new Error("the payment's card is not a card kept for this host")
    if (!(await writeHostCard(db, hostRow.id, card, consentBy))) throw new Error('the host row is gone')
  } catch (err) {
    logError(LOG_MODULE, 'a Pay now payment went through but its card could not be saved', {
      feeId, paymentIntentId: pi.id, err,
    })
    return false
  }
  // HIREFEE.2 — the card it replaced is detached at Stripe, now that the row
  // no longer holds it. Best effort: never throws, never changes the answer.
  await detachReplacedCard(db, { hostId: hostRow.id, oldPaymentMethodId: hostRow.hire_payment_method_id, newPaymentMethodId: pi.payment_method })
  return true
}

export const POST = withHostAuth(async ({ session, host, db, request, params }) => {
  if (session.impersonatedBy) return NextResponse.json({ success: false, error: 'view_only' }, { status: 403 })

  const id = hostHireFeeIdSchema.safeParse(params?.id)
  if (!id.success) return notFound()
  const fee = await readHostFee(db, host.id, id.data)
  if (!fee) return notFound()

  const validation = await validateBody(request, hostHirePayConfirmSchema)
  if (!validation.ok) return validation.response
  const { payment_intent_id: paymentIntentId } = validation.data

  const row = await readHostStripeRow(db, host.id)
  if (!row?.stripe_customer_id) return notThisFee()

  let pi
  try {
    pi = await retrievePaymentIntent(paymentIntentId)
  } catch (err) {
    if (/** @type {any} */ (err)?.type === 'StripeInvalidRequestError') return notThisFee()
    throw err
  }
  if (idOf(pi.customer) !== row.stripe_customer_id || pi.metadata?.hire_fee_id !== fee.id) return notThisFee()
  if (pi.status !== 'succeeded') {
    return NextResponse.json(
      { success: false, code: 'not_paid', error: 'The payment has not gone through yet.' },
      { status: 409 },
    )
  }

  // Only once the fee is charged with this very payment, and only by the
  // request that settled it or within the save window after its charged_at.
  /** @param {{ settledNow: boolean, chargedAt?: string|null }} when */
  const keepCard = async ({ settledNow, chargedAt }) => {
    if (!intentKeepsCard(pi)) return undefined
    if (!settledNow) {
      const at = chargedAt ? Date.parse(chargedAt) : NaN
      if (!Number.isFinite(at) || Date.now() - at > PAY_NOW_CARD_SAVE_WINDOW_MS) return false
    }
    return keepPaidCard({ db, hostRow: row, pi, feeId: fee.id, consentBy: session.authUserId })
  }

  /** @param {any} current */
  const judge = async (current) => {
    if (current?.status === 'charged' && current.stripe_payment_intent_id === pi.id) {
      return charged(await keepCard({ settledNow: false, chargedAt: current.charged_at }))
    }
    logError(LOG_MODULE, 'a succeeded Pay now payment is on a fee that is not outstanding', {
      feeId: fee.id, status: current?.status ?? null, paymentIntentId: pi.id,
    })
    return needsPerson()
  }

  if (fee.status !== 'outstanding') return judge(fee)

  const settled = await settleOutstandingFee(db, fee, {
    paymentIntentId: pi.id,
    paidVia: pi.metadata?.paid_via === 'host_paid' ? 'host_paid' : 'auto',
    host: row,
    event: fee.race_events ?? null,
  })
  if (settled) {
    await cancelOtherOpenIntents(row.stripe_customer_id, fee.id, pi.id)
    return charged(await keepCard({ settledNow: true }))
  }
  // Zero rows: the row left `outstanding` between our read and our write.
  return judge(await readHostFee(db, host.id, fee.id))
})
