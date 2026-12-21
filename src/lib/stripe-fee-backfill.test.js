// FEEBACKFILL.1 — the processing-fee backfill: a dry run stores nothing, a
// live run stores Stripe's own figure only where none is stored, and the
// cursor moves past a payment Stripe cannot answer for.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('./stripe', () => ({ getStripe: () => { throw new Error('no ambient Stripe client in a test') } }))

const { backfillStripeProcessingFees } = await import('./stripe-fee-backfill.js')

const ACCT = 'acct_host'
const HOST = { id: 'a0000000-0000-4000-8000-0000000000a0', stripe_connected_account_id: ACCT }
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`
const pay = (n, over = {}) => ({
  id: id(n), payment_provider: 'stripe_connect', status: 'completed', payment_provider_ref: `cs_${n}`,
  connected_account_id: ACCT, currency: 'EUR', amount_cents: 4700, provider_fee_cents: null, ...over,
})

// Stripe answers by Checkout Session id: a fee in cents, null for "no balance
// transaction yet", or an Error to throw.
function makeStripe(fees) {
  const retrieve = vi.fn(async (ref) => {
    const fee = fees[ref]
    if (fee instanceof Error) throw fee
    const balance_transaction = fee == null ? null : { currency: 'eur', fee_details: [{ type: 'stripe_fee', amount: fee, currency: 'eur' }, { type: 'application_fee', amount: 200, currency: 'eur' }] }
    return { payment_intent: { latest_charge: { balance_transaction } } }
  })
  return { retrieve, client: { checkout: { sessions: { retrieve } } } }
}

let db
beforeEach(() => {
  db = createFakeDb({ tables: { race_payments: [
    pay(1), pay(2), pay(3),
    pay(4, { provider_fee_cents: 99 }),                 // already recorded
    pay(5, { status: 'abandoned' }),                    // never paid
    pay(6, { payment_provider: 'revolut', connected_account_id: null }),
    pay(7, { connected_account_id: 'acct_other' }),     // another host's
    pay(8, { amount_cents: 0 }),                        // nothing charged
  ] } })
})
const feeOf = (n) => db.tables.race_payments.find((r) => r.id === id(n)).provider_fee_cents

describe('backfillStripeProcessingFees', () => {
  it('a dry run reads every outstanding fee and stores nothing', async () => {
    const stripe = makeStripe({ cs_1: 93, cs_2: 101, cs_3: 88 })
    const s = await backfillStripeProcessingFees(db, { host: HOST, stripe: stripe.client })
    expect(s).toMatchObject({ dry: true, outstanding: 3, scanned: 3, readable: 3, written: 0, unreadable: 0, fee_total_cents: 282, amount_total_cents: 14100, done: true, next_after: id(3) })
    expect([1, 2, 3].map(feeOf)).toEqual([null, null, null])
    expect(db.calls.some((c) => c.op === 'update' || c.update)).toBe(false)
    // The connected account rides in the LAST argument (STRIPEACCT.1).
    expect(stripe.retrieve.mock.calls[0][2]).toEqual({ stripeAccount: ACCT, timeout: 10_000 })
  })

  it('a live run stores Stripe\'s figure on this host\'s unrecorded payments only', async () => {
    const stripe = makeStripe({ cs_1: 93, cs_2: 101, cs_3: 88 })
    const s = await backfillStripeProcessingFees(db, { host: HOST, dry: false, stripe: stripe.client })
    expect(s).toMatchObject({ dry: false, scanned: 3, readable: 3, written: 3, fee_total_cents: 282 })
    expect([1, 2, 3].map(feeOf)).toEqual([93, 101, 88])
    expect(feeOf(4)).toBe(99)
    expect([5, 6, 7, 8].map(feeOf)).toEqual([null, null, null, null])
    expect(stripe.retrieve).toHaveBeenCalledTimes(3)
  })

  it('a payment Stripe cannot answer for is counted, left unrecorded and passed', async () => {
    const stripe = makeStripe({ cs_1: null, cs_2: new Error('stripe down'), cs_3: 88 })
    const s = await backfillStripeProcessingFees(db, { host: HOST, dry: false, stripe: stripe.client })
    expect(s).toMatchObject({ scanned: 3, readable: 1, written: 1, unreadable: 2, unreadable_ids: [id(1), id(2)], next_after: id(3), done: true })
    expect([1, 2, 3].map(feeOf)).toEqual([null, null, 88])
  })

  it('fills a payment that was later refunded in full: its fee was still charged', async () => {
    db.tables.race_payments.push(pay(9, { status: 'refunded' }))
    const stripe = makeStripe({ cs_1: 93, cs_2: 101, cs_3: 88, cs_9: 77 })
    const s = await backfillStripeProcessingFees(db, { host: HOST, dry: false, stripe: stripe.client })
    expect(s).toMatchObject({ outstanding: 4, scanned: 4, written: 4 })
    expect(feeOf(9)).toBe(77)
  })

  it('pages by the cursor, oldest id first', async () => {
    const stripe = makeStripe({ cs_1: 93, cs_2: 101, cs_3: 88 })
    const first = await backfillStripeProcessingFees(db, { host: HOST, limit: 2, stripe: stripe.client })
    expect(first).toMatchObject({ scanned: 2, next_after: id(2), done: false, outstanding: 3 })
    const second = await backfillStripeProcessingFees(db, { host: HOST, limit: 2, after: first.next_after, stripe: stripe.client })
    expect(second).toMatchObject({ scanned: 1, next_after: id(3), done: true, fee_total_cents: 88 })
  })

  it('stops at its deadline and says there is more', async () => {
    const stripe = makeStripe({ cs_1: 93, cs_2: 101, cs_3: 88 })
    let t = 0
    const s = await backfillStripeProcessingFees(db, { host: HOST, stripe: stripe.client, now: () => (t += 30_000), deadlineMs: 45_000 })
    expect(s.scanned).toBeLessThan(3)
    expect(s.done).toBe(false)
    expect(s.next_after).toBe(id(s.scanned))
  })

  it('a host with no Stripe account has nothing to do and Stripe is not called', async () => {
    const stripe = makeStripe({})
    const s = await backfillStripeProcessingFees(db, { host: { id: HOST.id, stripe_connected_account_id: null }, dry: false, stripe: stripe.client })
    expect(s).toMatchObject({ outstanding: 0, scanned: 0, done: true })
    expect(stripe.retrieve).not.toHaveBeenCalled()
  })

  it('a failed read of the payments throws instead of reporting nothing to do', async () => {
    db = createFakeDb({ tables: { race_payments: [pay(1)] }, errors: { race_payments: { select: { message: 'down' } } } })
    await expect(backfillStripeProcessingFees(db, { host: HOST, stripe: makeStripe({}).client })).rejects.toThrow(/fee backfill/)
  })
})
