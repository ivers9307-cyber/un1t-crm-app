// HIREFEE.2 — the one write that records Stripe's refunded total on a venue
// hire fee (shared by the staff refund route and the platform webhook), and
// the webhook's use of it. The total only ever rises; a lower or equal total,
// or a row that is not `charged`, is left alone. Fictional ids only.
import { describe, it, expect, beforeEach } from 'vitest'
import { makeBillingDb, feeOf, HOST, FEE, FEE2 } from '@/lib/host-billing.test-helpers'
import {
  raiseHireFeeRefundedTotal,
  recordHireFeeRefundFromStripe,
  STRIPE_REFUND_REASON,
} from '@/lib/host-hire-fee-refund-sync'

let db
beforeEach(() => {
  db = makeBillingDb()
  Object.assign(feeOf(db), { status: 'charged', stripe_payment_intent_id: 'pi_paid', refunded_amount_cents: 0, refund_reason: null })
  Object.assign(feeOf(db, FEE2), { status: 'charged', stripe_payment_intent_id: 'pi_other', refunded_amount_cents: 0, refund_reason: null })
})

describe('raiseHireFeeRefundedTotal', () => {
  it('raises the total; charged while short of the amount, refunded at it', async () => {
    const a = await raiseHireFeeRefundedTotal(db, { fee: feeOf(db), hostId: HOST, total: 5000 })
    expect(a).toEqual({ row: { status: 'charged', refunded_amount_cents: 5000 }, error: null })
    const b = await raiseHireFeeRefundedTotal(db, { fee: feeOf(db), hostId: HOST, total: 15000, extra: { refund_reason: 'Rest' } })
    expect(b.row).toEqual({ status: 'refunded', refunded_amount_cents: 15000 })
    expect(feeOf(db)).toMatchObject({ status: 'refunded', refunded_amount_cents: 15000, refund_reason: 'Rest' })
  })

  it('never lowers the total nor rewrites an equal one: null row, nothing written', async () => {
    feeOf(db).refunded_amount_cents = 5000
    for (const total of [5000, 3000]) {
      const out = await raiseHireFeeRefundedTotal(db, { fee: feeOf(db), hostId: HOST, total, extra: { refund_reason: 'x' } })
      expect(out).toEqual({ row: null, error: null })
    }
    expect(feeOf(db)).toMatchObject({ refunded_amount_cents: 5000, refund_reason: null })
  })

  it('touches only a charged row of that host', async () => {
    feeOf(db).status = 'waived'
    expect((await raiseHireFeeRefundedTotal(db, { fee: feeOf(db), hostId: HOST, total: 5000 })).row).toBeNull()
    feeOf(db).status = 'charged'
    expect((await raiseHireFeeRefundedTotal(db, { fee: feeOf(db), hostId: 'someone-else', total: 5000 })).row).toBeNull()
    expect(feeOf(db).refunded_amount_cents).toBe(0)
  })

  it('returns the database error', async () => {
    db = makeBillingDb({ errors: { host_hire_fees: { update: { message: 'boom', code: 'XX000' } } } })
    Object.assign(feeOf(db), { status: 'charged', refunded_amount_cents: 0 })
    const out = await raiseHireFeeRefundedTotal(db, { fee: feeOf(db), hostId: HOST, total: 5000 })
    expect(out.row).toBeNull()
    expect(out.error).toMatchObject({ code: 'XX000' })
  })
})

describe('recordHireFeeRefundFromStripe', () => {
  const record = (amountRefunded, paymentIntentId = 'pi_paid') => recordHireFeeRefundFromStripe(db, { paymentIntentId, amountRefunded })

  it('no fee holds that PaymentIntent: no_fee, nothing written', async () => {
    expect(await record(5000, 'pi_unknown')).toEqual({ outcome: 'no_fee' })
    expect(feeOf(db).refunded_amount_cents).toBe(0)
  })

  it("a refund the CRM did not make: the total, 'Refunded in Stripe' and the refund time", async () => {
    const before = Date.now()
    expect(await record(5000)).toEqual({ outcome: 'recorded', feeId: FEE, status: 'charged', refunded_amount_cents: 5000 })
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000, refund_reason: STRIPE_REFUND_REASON })
    expect(Date.parse(feeOf(db).refunded_at)).toBeGreaterThanOrEqual(before)
    expect(STRIPE_REFUND_REASON).toBe('Refunded in Stripe')
    expect(feeOf(db, FEE2).refunded_amount_cents).toBe(0)
  })

  it('when the webhook raises the total, the reason becomes the fixed Stripe text even over an older staff reason', async () => {
    Object.assign(feeOf(db), { refund_reason: 'Event moved', refunded_amount_cents: 5000, refunded_at: '2026-12-01T10:00:00.000Z' })
    expect((await record(15000)).outcome).toBe('recorded')
    expect(feeOf(db)).toMatchObject({ status: 'refunded', refunded_amount_cents: 15000, refund_reason: STRIPE_REFUND_REASON })
    expect(feeOf(db).refunded_at).not.toBe('2026-12-01T10:00:00.000Z')
  })

  it('a total that does not rise leaves the reason and the refund time alone', async () => {
    Object.assign(feeOf(db), { refund_reason: 'Event moved', refunded_amount_cents: 5000, refunded_at: '2026-12-01T10:00:00.000Z' })
    expect((await record(5000)).outcome).toBe('already_recorded')
    expect(feeOf(db)).toMatchObject({ refund_reason: 'Event moved', refunded_at: '2026-12-01T10:00:00.000Z' })
  })

  it('redelivery and out-of-order delivery never lower or double the total', async () => {
    expect((await record(10000)).outcome).toBe('recorded')
    expect((await record(10000)).outcome).toBe('already_recorded')
    expect((await record(5000)).outcome).toBe('already_recorded') // an older event, delivered late
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 10000 })
  })

  it('a fee already refunded in full, waived or skipped is left alone (nothing to retry)', async () => {
    Object.assign(feeOf(db), { status: 'refunded', refunded_amount_cents: 15000 })
    expect((await record(15000)).outcome).toBe('already_recorded')
    for (const status of ['waived', 'skipped']) {
      Object.assign(feeOf(db), { status, refunded_amount_cents: 0 })
      expect((await record(5000)).outcome).toBe('not_charged')
      expect(feeOf(db)).toMatchObject({ status, refunded_amount_cents: 0, refund_reason: null })
    }
  })

  it.each(['outstanding', 'charging', 'pending', 'retry_scheduled'])(
    'a %s fee is not recorded yet: not_settled (the webhook answers 500 so Stripe retries), nothing written',
    async (status) => {
      Object.assign(feeOf(db), { status, refunded_amount_cents: 0 })
      expect((await record(5000)).outcome).toBe('not_settled')
      expect(feeOf(db)).toMatchObject({ status, refunded_amount_cents: 0, refund_reason: null })
    },
  )

  it('throws on a database error (the webhook answers 500 so Stripe retries)', async () => {
    db = makeBillingDb({ errors: { host_hire_fees: { select: { message: 'down', code: 'XX000' } } } })
    await expect(record(5000)).rejects.toThrow(/host hire fees/)
    db = makeBillingDb({ errors: { host_hire_fees: { update: { message: 'down', code: 'XX000' } } } })
    Object.assign(feeOf(db), { status: 'charged', stripe_payment_intent_id: 'pi_paid', refunded_amount_cents: 0 })
    await expect(record(5000)).rejects.toThrow(/host hire fees/)
  })

  it('refuses an amount that is not a whole number of cents: invalid, nothing written', async () => {
    for (const bad of [undefined, -1, 10.5, '500']) {
      expect((await record(bad)).outcome).toBe('invalid')
    }
    expect(feeOf(db).refunded_amount_cents).toBe(0)
  })
})
