// HOSTEARN.1 — Stripe's processing fee for a host event payment: read from
// Stripe's own balance transaction, stored once, never estimated.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
const getStripe = vi.fn()
vi.mock('./stripe', () => ({ getStripe: () => getStripe() }))

const { processingFeeFromBalanceTransaction, recordStripeProcessingFee } = await import('./stripe-processing-fee.js')
const { logWarn } = await import('./log')

const bt = (over = {}) => ({
  currency: 'eur',
  fee: 293,
  fee_details: [
    { type: 'stripe_fee', amount: 93, currency: 'eur' },
    { type: 'application_fee', amount: 200, currency: 'eur' },
  ],
  ...over,
})
const payment = (over = {}) => ({
  id: 'pay-1', payment_provider: 'stripe_connect', payment_provider_ref: 'cs_1',
  connected_account_id: 'acct_host', currency: 'EUR', amount_cents: 4700, ...over,
})

function makeDb({ error = null } = {}) {
  const writes = []
  return {
    writes,
    from(table) {
      const w = { table, filters: [] }
      const b = {
        update: (patch) => { w.patch = patch; writes.push(w); return b },
        eq: (c, v) => { w.filters.push(['eq', c, v]); return b },
        is: (c, v) => { w.filters.push(['is', c, v]); return Promise.resolve({ error }) },
      }
      return b
    },
  }
}
function makeStripe(session) {
  const retrieve = vi.fn(async () => session)
  return { retrieve, client: { checkout: { sessions: { retrieve } } } }
}
const sessionWith = (balanceTransaction) => ({ payment_intent: { latest_charge: { balance_transaction: balanceTransaction } } })

beforeEach(() => { logWarn.mockClear(); getStripe.mockReset() })

describe('processingFeeFromBalanceTransaction', () => {
  it('is Stripe\'s fee lines without the booking fee the buyer paid', () => {
    expect(processingFeeFromBalanceTransaction(bt(), 'EUR')).toBe(93)
  })

  it('adds tax on the fee and reads a fee of nothing as zero', () => {
    expect(processingFeeFromBalanceTransaction(bt({ fee_details: [{ type: 'stripe_fee', amount: 93, currency: 'eur' }, { type: 'tax', amount: 21, currency: 'eur' }] }), 'eur')).toBe(114)
    expect(processingFeeFromBalanceTransaction(bt({ fee_details: [] }), 'eur')).toBe(0)
  })

  it('is unknown, never a guess, when Stripe gives no usable record', () => {
    expect(processingFeeFromBalanceTransaction(null, 'eur')).toBeNull()
    expect(processingFeeFromBalanceTransaction('txn_1', 'eur')).toBeNull() // not expanded
    expect(processingFeeFromBalanceTransaction({ currency: 'eur', fee: 93 }, 'eur')).toBeNull() // no fee lines
    expect(processingFeeFromBalanceTransaction(bt({ currency: 'gbp' }), 'eur')).toBeNull() // settled in another currency
    expect(processingFeeFromBalanceTransaction(bt({ fee_details: [{ type: 'stripe_fee', amount: 93, currency: 'gbp' }] }), 'eur')).toBeNull()
    expect(processingFeeFromBalanceTransaction(bt({ fee_details: [{ type: 'stripe_fee', amount: 'x', currency: 'eur' }] }), 'eur')).toBeNull()
    expect(processingFeeFromBalanceTransaction(bt(), '')).toBeNull()
  })
})

describe('recordStripeProcessingFee', () => {
  it('reads the charge on the host\'s account and stores the fee on a row that has none', async () => {
    const db = makeDb()
    const { client, retrieve } = makeStripe(sessionWith(bt()))
    expect(await recordStripeProcessingFee(db, payment(), { stripe: client })).toBe(93)
    // The connected account is the LAST argument (STRIPEACCT.1).
    expect(retrieve).toHaveBeenCalledWith('cs_1', { expand: ['payment_intent.latest_charge.balance_transaction'] }, { stripeAccount: 'acct_host', timeout: 10_000 })
    expect(db.writes).toEqual([{ table: 'race_payments', patch: { provider_fee_cents: 93 }, filters: [['eq', 'id', 'pay-1'], ['is', 'provider_fee_cents', null]] }])
  })

  it('asks Stripe nothing for a payment that is not a paid Stripe Connect charge', async () => {
    const db = makeDb()
    const { client, retrieve } = makeStripe(sessionWith(bt()))
    for (const p of [payment({ payment_provider: 'revolut' }), payment({ connected_account_id: null }), payment({ payment_provider_ref: null }), payment({ amount_cents: 0 }), null]) {
      expect(await recordStripeProcessingFee(db, p, { stripe: client })).toBeNull()
    }
    expect(retrieve).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
  })

  it('writes nothing when Stripe has no balance transaction yet', async () => {
    const db = makeDb()
    const { client } = makeStripe(sessionWith(null))
    expect(await recordStripeProcessingFee(db, payment(), { stripe: client })).toBeNull()
    expect(db.writes).toEqual([])
    expect(logWarn).toHaveBeenCalled()
  })

  it('never throws: a Stripe failure, a missing key and a failed write all leave the fee unrecorded', async () => {
    const boom = { checkout: { sessions: { retrieve: vi.fn(async () => { throw new Error('stripe down') }) } } }
    expect(await recordStripeProcessingFee(makeDb(), payment(), { stripe: boom })).toBeNull()
    getStripe.mockImplementation(() => { throw new Error('STRIPE_SECRET_KEY is not configured') })
    expect(await recordStripeProcessingFee(makeDb(), payment())).toBeNull()
    const { client } = makeStripe(sessionWith(bt()))
    expect(await recordStripeProcessingFee(makeDb({ error: { message: 'column does not exist' } }), payment(), { stripe: client })).toBeNull()
    expect(logWarn).toHaveBeenCalledTimes(3)
  })
})
