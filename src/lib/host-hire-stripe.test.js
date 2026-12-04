// HIREFEE.1 — the one module that talks to Stripe for the venue hire fee.
// getStripe is mocked, so these assert the exact call shape.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

const m = vi.hoisted(() => ({
  customersCreate: vi.fn(),
  setupCreate: vi.fn(),
  setupRetrieve: vi.fn(),
  piCreate: vi.fn(),
  piList: vi.fn(),
  piRetrieve: vi.fn(),
  pmRetrieve: vi.fn(),
  pmDetach: vi.fn(),
  refundsCreate: vi.fn(),
  piCancel: vi.fn(),
}))

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    customers: { create: m.customersCreate },
    setupIntents: { create: m.setupCreate, retrieve: m.setupRetrieve },
    paymentIntents: { cancel: m.piCancel, create: m.piCreate, list: m.piList, retrieve: m.piRetrieve },
    paymentMethods: { retrieve: m.pmRetrieve, detach: m.pmDetach },
    refunds: { create: m.refundsCreate },
  }),
}))

const {
  ensureHostCustomer, createCardSetupIntent, readSetupIntentCard, findFeePaymentIntents,
  chargeSavedCard, cancelPaymentIntent, createPayNowIntent, retrievePaymentIntent, refundHireFee, readRefundedTotal,
  readCustomerCard, detachReplacedCard,
} = await import('./host-hire-stripe.js')
const { logWarn } = await import('@/lib/log')

const fee = {
  id: 'fee_1', amount_cents: 5000, currency: 'EUR', payment_method_id: 'pm_1',
  attempts: 2, race_event_id: 're_1', host_id: 'host_1',
}

beforeEach(() => { Object.values(m).forEach((f) => f.mockReset()); m.piCancel.mockResolvedValue({ status: 'canceled' }) })

// A minimal supabase-style double: the schema snapshot behind createFakeDb does
// not yet carry event_hosts.stripe_customer_id (migration 893 is not in it).
function hostsDb({ updateRows, updateError = null, readValue = null, readError = null }) {
  const calls = []
  const db = {
    calls,
    from(table) {
      calls.push({ table })
      return {
        update(patch) {
          calls.push({ update: patch })
          const q = {
            eq(c, v) { calls.push({ eq: [c, v] }); return q },
            is(c, v) { calls.push({ is: [c, v] }); return q },
            select(cols) { calls.push({ select: cols }); return Promise.resolve({ data: updateRows, error: updateError }) },
          }
          return q
        },
        select(cols) {
          calls.push({ read: cols })
          const q = {
            eq(c, v) { calls.push({ readEq: [c, v] }); return q },
            single() { return Promise.resolve({ data: { stripe_customer_id: readValue }, error: readError }) },
          }
          return q
        },
      }
    },
  }
  return db
}

describe('ensureHostCustomer', () => {
  it('returns the stored id without calling Stripe', async () => {
    const db = hostsDb({})
    expect(await ensureHostCustomer(db, { id: 'h1', stripe_customer_id: 'cus_old' })).toBe('cus_old')
    expect(m.customersCreate).not.toHaveBeenCalled()
    expect(db.calls).toHaveLength(0)
  })

  it('creates a customer with the idempotency key and stores it behind an IS NULL guard', async () => {
    m.customersCreate.mockResolvedValue({ id: 'cus_new' })
    const db = hostsDb({ updateRows: [{ id: 'h1' }] })
    const id = await ensureHostCustomer(db, { id: 'h1', name: 'Host Co', email: 'h@example.com', stripe_customer_id: null })
    expect(id).toBe('cus_new')
    expect(m.customersCreate).toHaveBeenCalledWith(
      { name: 'Host Co', email: 'h@example.com', metadata: { un1t_host_id: 'h1' } },
      { idempotencyKey: 'hire-customer:h1' },
    )
    expect(db.calls).toContainEqual({ update: { stripe_customer_id: 'cus_new' } })
    expect(db.calls).toContainEqual({ eq: ['id', 'h1'] })
    expect(db.calls).toContainEqual({ is: ['stripe_customer_id', null] })
  })

  it('on a zero-row write re-reads and returns the id another request stored', async () => {
    m.customersCreate.mockResolvedValue({ id: 'cus_mine' })
    const db = hostsDb({ updateRows: [], readValue: 'cus_theirs' })
    expect(await ensureHostCustomer(db, { id: 'h1', name: 'n', email: 'e@example.com', stripe_customer_id: null })).toBe('cus_theirs')
    expect(db.calls).toContainEqual({ readEq: ['id', 'h1'] })
  })

  it('throws when the write errors', async () => {
    m.customersCreate.mockResolvedValue({ id: 'cus_new' })
    const db = hostsDb({ updateRows: null, updateError: { message: 'down' } })
    await expect(ensureHostCustomer(db, { id: 'h1', stripe_customer_id: null })).rejects.toThrow(/down/)
  })
})

describe('createCardSetupIntent', () => {
  it('asks for an off-session card setup and returns the client secret', async () => {
    m.setupCreate.mockResolvedValue({ id: 'seti_1', client_secret: 'seti_secret' })
    expect(await createCardSetupIntent('cus_1')).toEqual({ clientSecret: 'seti_secret' })
    expect(m.setupCreate).toHaveBeenCalledWith({
      customer: 'cus_1', usage: 'off_session', payment_method_types: ['card'],
    })
  })
})

describe('readSetupIntentCard', () => {
  const card = { id: 'pm_1', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 } }

  it('returns the card details of a succeeded SetupIntent for this customer', async () => {
    m.setupRetrieve.mockResolvedValue({ status: 'succeeded', customer: 'cus_1', payment_method: 'pm_1' })
    m.pmRetrieve.mockResolvedValue(card)
    expect(await readSetupIntentCard('seti_1', 'cus_1')).toEqual({
      paymentMethodId: 'pm_1', brand: 'visa', last4: '4242', expMonth: 4, expYear: 2030,
    })
  })

  it('returns null when the SetupIntent belongs to another customer', async () => {
    m.setupRetrieve.mockResolvedValue({ status: 'succeeded', customer: 'cus_other', payment_method: 'pm_1' })
    expect(await readSetupIntentCard('seti_1', 'cus_1')).toBeNull()
    expect(m.pmRetrieve).not.toHaveBeenCalled()
  })

  it('returns null unless the SetupIntent succeeded', async () => {
    m.setupRetrieve.mockResolvedValue({ status: 'requires_action', customer: 'cus_1', payment_method: 'pm_1' })
    expect(await readSetupIntentCard('seti_1', 'cus_1')).toBeNull()
  })

  it('returns null when the payment method is not a card', async () => {
    m.setupRetrieve.mockResolvedValue({ status: 'succeeded', customer: 'cus_1', payment_method: 'pm_1' })
    m.pmRetrieve.mockResolvedValue({ id: 'pm_1', type: 'sepa_debit' })
    expect(await readSetupIntentCard('seti_1', 'cus_1')).toBeNull()
  })

  it('accepts an expanded customer object', async () => {
    m.setupRetrieve.mockResolvedValue({ status: 'succeeded', customer: { id: 'cus_1' }, payment_method: { id: 'pm_1' } })
    m.pmRetrieve.mockResolvedValue(card)
    expect((await readSetupIntentCard('seti_1', 'cus_1'))?.paymentMethodId).toBe('pm_1')
  })
})

describe('findFeePaymentIntents', () => {
  it('pages through the customer intents and keeps only this fee', async () => {
    m.piList
      .mockResolvedValueOnce({
        data: [
          { id: 'pi_a', status: 'succeeded', amount: 5000, metadata: { hire_fee_id: 'fee_1', paid_via: 'host_paid' } },
          { id: 'pi_b', status: 'succeeded', amount: 100, metadata: { hire_fee_id: 'fee_other' } },
        ],
        has_more: true,
      })
      .mockResolvedValueOnce({
        data: [{ id: 'pi_c', status: 'requires_payment_method', amount: 5000, metadata: { hire_fee_id: 'fee_1' } }, { id: 'pi_d', status: 'canceled', amount: 1 }],
        has_more: false,
      })
    const out = await findFeePaymentIntents('cus_1', 'fee_1')
    expect(out).toEqual([
      { id: 'pi_a', status: 'succeeded', amount: 5000, metadata: { hire_fee_id: 'fee_1', paid_via: 'host_paid' } },
      { id: 'pi_c', status: 'requires_payment_method', amount: 5000, metadata: { hire_fee_id: 'fee_1' } },
    ])
    expect(m.piList).toHaveBeenNthCalledWith(1, { customer: 'cus_1', limit: 100 })
    expect(m.piList).toHaveBeenNthCalledWith(2, { customer: 'cus_1', limit: 100, starting_after: 'pi_b' })
  })
})

describe('chargeSavedCard', () => {
  it('creates one off-session confirmed intent with the exact parameters and idempotency key', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'succeeded' })
    const out = await chargeSavedCard({ fee, customerId: 'cus_1', description: 'Venue hire' })
    expect(out).toEqual({ kind: 'succeeded', paymentIntentId: 'pi_1' })
    expect(m.piCreate).toHaveBeenCalledTimes(1)
    const [params, opts] = m.piCreate.mock.calls[0]
    expect(params).toEqual({
      amount: 5000, currency: 'eur', customer: 'cus_1', payment_method: 'pm_1',
      off_session: true, confirm: true, payment_method_types: ['card'],
      description: 'Venue hire',
      metadata: { hire_fee_id: 'fee_1', race_event_id: 're_1', host_id: 'host_1', attempt: '2' },
    })
    expect(opts).toEqual({ idempotencyKey: 'hire-fee:fee_1:2' })
    expect(opts.stripeAccount).toBeUndefined()
  })

  it('maps processing', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'processing' })
    expect(await chargeSavedCard({ fee, customerId: 'c', description: 'd' })).toEqual({ kind: 'processing', paymentIntentId: 'pi_1' })
  })

  it('maps requires_action to a needs_action decline', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'requires_action' })
    const out = await chargeSavedCard({ fee, customerId: 'c', description: 'd' })
    expect(out).toMatchObject({ kind: 'declined', class: 'needs_action', paymentIntentId: 'pi_1' })
  })

  it('maps requires_payment_method to a retry decline carrying the last payment error', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'requires_payment_method', last_payment_error: { code: 'card_declined', message: 'Declined' } })
    expect(await chargeSavedCard({ fee, customerId: 'c', description: 'd' })).toEqual({
      kind: 'declined', class: 'retry', code: 'card_declined', message: 'Declined', paymentIntentId: 'pi_1',
    })
  })

  it('turns an authentication_required card error into needs_action', async () => {
    m.piCreate.mockRejectedValue({
      type: 'StripeCardError', code: 'authentication_required', message: 'Needs auth', payment_intent: { id: 'pi_9' },
    })
    expect(await chargeSavedCard({ fee, customerId: 'c', description: 'd' })).toEqual({
      kind: 'declined', class: 'needs_action', code: 'authentication_required', message: 'Needs auth', paymentIntentId: 'pi_9',
    })
  })

  it('prefers decline_code over code and classifies a hard decline', async () => {
    m.piCreate.mockRejectedValue({ type: 'StripeCardError', code: 'card_declined', decline_code: 'stolen_card', message: 'No' })
    const out = await chargeSavedCard({ fee, customerId: 'c', description: 'd' })
    expect(out).toMatchObject({ kind: 'declined', class: 'hard', code: 'stolen_card' })
    expect(out.paymentIntentId).toBeUndefined()
  })

  it('rethrows anything that is not a card error', async () => {
    m.piCreate.mockRejectedValue(new Error('socket hang up'))
    await expect(chargeSavedCard({ fee, customerId: 'c', description: 'd' })).rejects.toThrow('socket hang up')
  })
})

describe('chargeSavedCard cancels a charge awaiting the cardholder', () => {
  const run = () => chargeSavedCard({ fee, customerId: 'c', description: 'd' })

  it('cancels the intent of a thrown authentication_required error', async () => {
    m.piCreate.mockRejectedValue({ type: 'StripeCardError', code: 'authentication_required', message: 'x', payment_intent: { id: 'pi_9' } })
    expect(await run()).toMatchObject({ class: 'needs_action', paymentIntentId: 'pi_9' })
    expect(m.piCancel).toHaveBeenCalledWith('pi_9')
  })

  it('cancels a returned requires_action intent', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'requires_action' })
    await run()
    expect(m.piCancel).toHaveBeenCalledWith('pi_1')
  })

  it('does not cancel on a retry or hard decline', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'requires_payment_method', last_payment_error: { code: 'card_declined' } })
    await run()
    m.piCreate.mockRejectedValue({ type: 'StripeCardError', decline_code: 'stolen_card', payment_intent: { id: 'pi_2' } })
    await run()
    expect(m.piCancel).not.toHaveBeenCalled()
  })

  it('keeps the outcome when the cancel rejects', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'requires_action' })
    m.piCancel.mockRejectedValue(new Error('boom'))
    expect(await run()).toMatchObject({ kind: 'declined', class: 'needs_action', paymentIntentId: 'pi_1' })
  })

  it('throws on a status it does not know instead of reporting a decline', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_1', status: 'requires_capture' })
    await expect(run()).rejects.toThrow('unexpected PaymentIntent status: requires_capture')
  })
})

describe('cancelPaymentIntent', () => {
  it('returns true when cancelled', async () => {
    expect(await cancelPaymentIntent('pi_1')).toBe(true)
  })
  it('returns false for a missing id without calling Stripe', async () => {
    expect(await cancelPaymentIntent(undefined)).toBe(false)
    expect(m.piCancel).not.toHaveBeenCalled()
  })
  it('returns false and does not throw when Stripe refuses', async () => {
    m.piCancel.mockRejectedValue({ code: 'payment_intent_unexpected_state' })
    expect(await cancelPaymentIntent('pi_1')).toBe(false)
    m.piCancel.mockRejectedValue(new Error('network'))
    expect(await cancelPaymentIntent('pi_1')).toBe(false)
  })
})

describe('createPayNowIntent', () => {
  it('creates an on-session intent tagged host_paid, without setup_future_usage', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_2', client_secret: 'pi_2_secret' })
    expect(await createPayNowIntent({ fee, customerId: 'cus_1' })).toEqual({ clientSecret: 'pi_2_secret', paymentIntentId: 'pi_2' })
    const [params, opts] = m.piCreate.mock.calls[0]
    expect(params).toMatchObject({
      amount: 5000, currency: 'eur', customer: 'cus_1', payment_method_types: ['card'],
      metadata: { hire_fee_id: 'fee_1', race_event_id: 're_1', host_id: 'host_1', attempt: '2', paid_via: 'host_paid' },
    })
    expect(params.setup_future_usage).toBeUndefined()
    expect(params.off_session).toBeUndefined()
    expect(params.confirm).toBeUndefined()
    expect(opts?.stripeAccount).toBeUndefined()
  })
})

describe('createPayNowIntent with the saved card (HIREFEE.2)', () => {
  it('attaches the saved card, on-session and unconfirmed, and never returns the card id', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_3', client_secret: 'pi_3_secret' })
    expect(await createPayNowIntent({ fee, customerId: 'cus_1', paymentMethodId: 'pm_saved' })).toEqual({
      clientSecret: 'pi_3_secret', paymentIntentId: 'pi_3',
    })
    const [params] = m.piCreate.mock.calls[0]
    expect(params).toMatchObject({
      amount: 5000, currency: 'eur', customer: 'cus_1', payment_method: 'pm_saved', payment_method_types: ['card'],
      metadata: { hire_fee_id: 'fee_1', paid_via: 'host_paid' },
    })
    expect(params.off_session).toBeUndefined()
    expect(params.confirm).toBeUndefined()
    expect(params.setup_future_usage).toBeUndefined()
    expect(params.metadata.save_card).toBeUndefined()
  })
})

describe('createPayNowIntent that keeps the new card (HIREFEE.2)', () => {
  it('asks Stripe to keep the card for off-session use and marks the intent server-side', async () => {
    m.piCreate.mockResolvedValue({ id: 'pi_4', client_secret: 'pi_4_secret' })
    expect(await createPayNowIntent({ fee, customerId: 'cus_1', saveCard: true })).toEqual({ clientSecret: 'pi_4_secret', paymentIntentId: 'pi_4' })
    const [params] = m.piCreate.mock.calls[0]
    expect(params).toMatchObject({
      setup_future_usage: 'off_session',
      metadata: { hire_fee_id: 'fee_1', paid_via: 'host_paid', save_card: 'true' },
    })
    expect(params.payment_method).toBeUndefined()
    expect(params.off_session).toBeUndefined()
  })
})

describe('retrievePaymentIntent', () => {
  it('returns the fields callers read', async () => {
    m.piRetrieve.mockResolvedValue({ id: 'pi_1', status: 'succeeded', amount: 5000, customer: 'cus_1', metadata: { a: 'b' }, extra: 1 })
    expect(await retrievePaymentIntent('pi_1')).toEqual({
      id: 'pi_1', status: 'succeeded', amount: 5000, customer: 'cus_1', metadata: { a: 'b' },
      setup_future_usage: null, payment_method: null,
    })
  })

  it('returns setup_future_usage and the payment method id (expanded or not)', async () => {
    m.piRetrieve.mockResolvedValue({ id: 'pi_1', status: 'succeeded', amount: 5000, customer: 'cus_1', metadata: {}, setup_future_usage: 'off_session', payment_method: { id: 'pm_9' } })
    expect(await retrievePaymentIntent('pi_1')).toMatchObject({ setup_future_usage: 'off_session', payment_method: 'pm_9' })
  })
})

describe('readCustomerCard (HIREFEE.2)', () => {
  const pm = { id: 'pm_9', type: 'card', customer: 'cus_1', card: { brand: 'mastercard', last4: '4444', exp_month: 3, exp_year: 2031 } }

  it("returns the card's display fields when it is a card attached to this customer", async () => {
    m.pmRetrieve.mockResolvedValue(pm)
    expect(await readCustomerCard('pm_9', 'cus_1')).toEqual({
      paymentMethodId: 'pm_9', brand: 'mastercard', last4: '4444', expMonth: 3, expYear: 2031,
    })
    expect(m.pmRetrieve).toHaveBeenCalledWith('pm_9')
  })

  it('accepts an expanded customer object', async () => {
    m.pmRetrieve.mockResolvedValue({ ...pm, customer: { id: 'cus_1' } })
    expect((await readCustomerCard('pm_9', 'cus_1'))?.paymentMethodId).toBe('pm_9')
  })

  it.each([
    ['attached to another customer', { ...pm, customer: 'cus_2' }],
    ['not attached to any customer', { ...pm, customer: null }],
    ['not a card', { id: 'pm_9', type: 'sepa_debit', customer: 'cus_1' }],
  ])('returns null for a payment method %s', async (_, value) => {
    m.pmRetrieve.mockResolvedValue(value)
    expect(await readCustomerCard('pm_9', 'cus_1')).toBeNull()
  })

  it('returns null without asking Stripe when there is no id', async () => {
    expect(await readCustomerCard(null, 'cus_1')).toBeNull()
    expect(m.pmRetrieve).not.toHaveBeenCalled()
  })
})

describe('refundHireFee', () => {
  it('refunds the exact amount with the caller idempotency key', async () => {
    m.refundsCreate.mockResolvedValue({ id: 're_1' })
    expect(await refundHireFee({ paymentIntentId: 'pi_1', amountCents: 1200, idempotencyKey: 'k1' })).toEqual({ refundId: 're_1' })
    expect(m.refundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_1', amount: 1200 }, { idempotencyKey: 'k1' })
  })

  it('stores the caller metadata on the refund when given', async () => {
    m.refundsCreate.mockResolvedValue({ id: 're_2' })
    await refundHireFee({ paymentIntentId: 'pi_1', amountCents: 500, idempotencyKey: 'k2', metadata: { hire_fee_id: 'f1', reason: 'moved' } })
    expect(m.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: 'pi_1', amount: 500, metadata: { hire_fee_id: 'f1', reason: 'moved' } },
      { idempotencyKey: 'k2' },
    )
  })
})

describe('readRefundedTotal', () => {
  it("returns the payment's charge amount_refunded, in cents", async () => {
    m.piRetrieve.mockResolvedValue({ id: 'pi_1', latest_charge: { id: 'ch_1', amount_refunded: 7500 } })
    expect(await readRefundedTotal('pi_1')).toBe(7500)
    expect(m.piRetrieve).toHaveBeenCalledWith('pi_1', { expand: ['latest_charge'] })
  })

  it('throws when the charge is missing or its total unreadable (never a guessed 0)', async () => {
    for (const latest_charge of [null, 'ch_1', { id: 'ch_1' }]) {
      m.piRetrieve.mockResolvedValue({ id: 'pi_1', latest_charge })
      await expect(readRefundedTotal('pi_1')).rejects.toThrow()
    }
  })
})

// HIREFEE.2 — a card replaced or removed is detached at Stripe, best effort,
// unless a fee row in `charging` has it frozen for its attempt.
describe('detachReplacedCard', () => {
  const HOST_ID = '00000000-0000-4000-8000-0000000000c1'
  const feeRowFor = (over = {}) => ({
    id: '00000000-0000-4000-8000-0000000000e1', race_event_id: '00000000-0000-4000-8000-0000000000d1',
    host_id: HOST_ID, organization_id: '00000000-0000-4000-8000-00000000000a', amount_cents: 5000,
    status: 'pending', charge_due_at: '2026-12-10T09:00:00.000Z', payment_method_id: null, ...over,
  })
  beforeEach(() => { vi.mocked(logWarn).mockClear() })
  const dbWith = (fees = [], errors) => createFakeDb({ tables: { host_hire_fees: fees }, errors })

  it('detaches the old card on the platform account (no stripeAccount option)', async () => {
    m.pmDetach.mockResolvedValue({ id: 'pm_old', customer: null })
    const out = await detachReplacedCard(dbWith(), { hostId: HOST_ID, oldPaymentMethodId: 'pm_old', newPaymentMethodId: 'pm_new' })
    expect(out).toBe('detached')
    expect(m.pmDetach).toHaveBeenCalledTimes(1)
    expect(m.pmDetach.mock.calls[0]).toEqual(['pm_old'])
  })

  it('a removed card (no new one) is detached too', async () => {
    m.pmDetach.mockResolvedValue({ id: 'pm_old' })
    expect(await detachReplacedCard(dbWith(), { hostId: HOST_ID, oldPaymentMethodId: 'pm_old', newPaymentMethodId: null })).toBe('detached')
    expect(m.pmDetach).toHaveBeenCalledWith('pm_old')
  })

  it('never detaches when the old and new card are the same, or there was no old card', async () => {
    const db = dbWith()
    expect(await detachReplacedCard(db, { hostId: HOST_ID, oldPaymentMethodId: 'pm_1', newPaymentMethodId: 'pm_1' })).toBe('same')
    expect(await detachReplacedCard(db, { hostId: HOST_ID, oldPaymentMethodId: null, newPaymentMethodId: 'pm_1' })).toBe('none')
    expect(m.pmDetach).not.toHaveBeenCalled()
    expect(db.calls).toEqual([])
  })

  it('keeps a card a charging fee row has frozen for its attempt', async () => {
    const db = dbWith([feeRowFor({ status: 'charging', payment_method_id: 'pm_old' })])
    expect(await detachReplacedCard(db, { hostId: HOST_ID, oldPaymentMethodId: 'pm_old', newPaymentMethodId: 'pm_new' })).toBe('in_use')
    expect(m.pmDetach).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalled()
    const read = db.calls.find((c) => c.table === 'host_hire_fees')
    expect(read.filters).toEqual(expect.arrayContaining([
      { column: 'host_id', op: 'eq', value: HOST_ID },
      { column: 'status', op: 'eq', value: 'charging' },
      { column: 'payment_method_id', op: 'eq', value: 'pm_old' },
    ]))
  })

  it('a frozen card on a row that is not charging does not stop the detach', async () => {
    m.pmDetach.mockResolvedValue({ id: 'pm_old' })
    const db = dbWith([feeRowFor({ status: 'outstanding', payment_method_id: 'pm_old' })])
    expect(await detachReplacedCard(db, { hostId: HOST_ID, oldPaymentMethodId: 'pm_old', newPaymentMethodId: 'pm_new' })).toBe('detached')
  })

  it('a failed fee read keeps the card (never guesses), logs, and never throws', async () => {
    const db = dbWith([], { host_hire_fees: { select: { message: 'boom', code: 'XX000' } } })
    expect(await detachReplacedCard(db, { hostId: HOST_ID, oldPaymentMethodId: 'pm_old', newPaymentMethodId: 'pm_new' })).toBe('failed')
    expect(m.pmDetach).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalled()
  })

  it('a Stripe failure is logged and never thrown', async () => {
    m.pmDetach.mockRejectedValue(Object.assign(new Error('No such PaymentMethod'), { type: 'StripeInvalidRequestError', code: 'resource_missing' }))
    expect(await detachReplacedCard(dbWith(), { hostId: HOST_ID, oldPaymentMethodId: 'pm_old', newPaymentMethodId: 'pm_new' })).toBe('failed')
    expect(logWarn).toHaveBeenCalledWith('host-hire-stripe', expect.any(String), expect.objectContaining({ paymentMethodId: 'pm_old' }))
  })
})
