// STRIPERECON.1 — the Stripe Checkout reconcile: which rows it lists (window,
// rail, backoff, budget) and what it does with Stripe's answer. The settle and
// release helpers it shares with the webhook are mocked (their own behaviour
// is the webhook's tests'), so each test pins only what this module decides.
// The database is the schema-checked fake, so a column this module names that
// the database does not have fails here.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/race-payments', () => ({ resolveRacePaymentByProviderRef: vi.fn() }))
vi.mock('@/lib/donation-payments', () => ({ resolveDonationByRef: vi.fn() }))
vi.mock('@/lib/stripe-checkout-settle', () => ({
  settleStripeRacePayment: vi.fn(),
  releaseStripeRacePayment: vi.fn(),
  settleStripeDonation: vi.fn(),
  releaseStripeDonation: vi.fn(),
}))
vi.mock('@/lib/payments', () => ({ paymentsFor: vi.fn() }))
vi.mock('@/lib/log', () => ({ logInfo: vi.fn(), logWarn: vi.fn(), logError: vi.fn() }))

import {
  runStripeReconcile, selectBatch, isDue, DOMAINS,
  STRIPE_RECONCILE_MIN_AGE_MS, STRIPE_RECONCILE_MAX_AGE_MS, STRIPE_RECONCILE_BUDGET,
} from './stripe-reconcile'
import { RECONCILE_TICK_MS } from './reconcile-backoff'
import { resolveRacePaymentByProviderRef } from '@/lib/race-payments'
import { resolveDonationByRef } from '@/lib/donation-payments'
import {
  settleStripeRacePayment, releaseStripeRacePayment, settleStripeDonation, releaseStripeDonation,
} from '@/lib/stripe-checkout-settle'
import { paymentsFor } from '@/lib/payments'
import { logError, logWarn } from '@/lib/log'

const NOW = new Date('2026-12-19T12:00:00Z')
const MIN = 60_000
const HOUR = 60 * MIN
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString()

const payment = (over = {}) => ({
  id: 'p1', status: 'pending', kind: 'entry', payment_provider: 'stripe_connect', payment_provider_ref: 'cs_p1',
  connected_account_id: 'acct_host', created_at: ago(30 * MIN), ...over,
})
const donation = (over = {}) => ({
  id: 'd1', status: 'awaiting_payment', payment_provider: 'stripe_connect', payment_provider_ref: 'cs_d1',
  connected_account_id: 'acct_host', race_event_id: 'ev1', created_at: ago(30 * MIN), ...over,
})

let db
const seed = (tables, errors) => { db = createFakeDb({ tables: { race_payments: [], donations: [], ...tables }, errors }) }
const byRef = (table) => async (_db, ref) => db.tables[table].find((r) => r.payment_provider_ref === ref) || null
const run = (over = {}) => runStripeReconcile({ db, now: NOW, getPayment: vi.fn(async () => ({ state: 'pending', amountCents: 1000 })), ...over })

beforeEach(() => {
  vi.clearAllMocks()
  seed({})
  resolveRacePaymentByProviderRef.mockImplementation((d, ref) => byRef('race_payments')(d, ref))
  resolveDonationByRef.mockImplementation((d, ref) => byRef('donations')(d, ref))
  settleStripeRacePayment.mockResolvedValue({ applied: { status: 'completed' } })
  releaseStripeRacePayment.mockResolvedValue({ applied: { status: 'abandoned' } })
  settleStripeDonation.mockResolvedValue({ changed: true })
  releaseStripeDonation.mockResolvedValue({ changed: true })
})

describe('the window and the backoff', () => {
  it('is 10 minutes to 3 days, 50 provider calls a tick, two domains', () => {
    expect(STRIPE_RECONCILE_MIN_AGE_MS).toBe(10 * MIN)
    expect(STRIPE_RECONCILE_MAX_AGE_MS).toBe(3 * 24 * HOUR)
    expect(STRIPE_RECONCILE_BUDGET).toBe(50)
    expect(DOMAINS).toEqual(['race_payment', 'donation'])
  })
  it('a row is due every tick while under two hours old, and never outside the window', () => {
    const nowMs = NOW.getTime()
    expect(isDue({ id: 'a', createdAtMs: nowMs - 9 * MIN, nowMs })).toBe(false)
    expect(isDue({ id: 'a', createdAtMs: nowMs - 11 * MIN, nowMs })).toBe(true)
    expect(isDue({ id: 'a', createdAtMs: nowMs - 119 * MIN, nowMs })).toBe(true)
    for (let t = 0; t < 24; t++) {
      expect(isDue({ id: 'a', createdAtMs: nowMs - 73 * HOUR, nowMs: nowMs + t * RECONCILE_TICK_MS })).toBe(false)
    }
  })
  it('an older row is due one tick in 4, then one in 24, so a stuck row leaves the head of the queue', () => {
    const nowMs = NOW.getTime()
    const dueTicks = (ageMs, ticks) => Array.from({ length: ticks }, (_, t) => {
      const at = nowMs + t * RECONCILE_TICK_MS
      return isDue({ id: 'row-x', createdAtMs: at - ageMs, nowMs: at })
    }).filter(Boolean).length
    expect(dueTicks(5 * HOUR, 8)).toBe(2)
    expect(dueTicks(30 * HOUR, 48)).toBe(2)
  })
  it('selectBatch takes due rows oldest first, id breaking ties, up to the budget', () => {
    const rows = [
      { domain: 'race_payment', id: 'b', ref: 'cs_b', createdAt: ago(20 * MIN) },
      { domain: 'race_payment', id: 'a', ref: 'cs_a', createdAt: ago(20 * MIN) },
      { domain: 'donation', id: 'c', ref: 'cs_c', createdAt: ago(40 * MIN) },
      { domain: 'donation', id: 'young', ref: 'cs_y', createdAt: ago(2 * MIN) },
      { domain: 'donation', id: 'noref', ref: null, createdAt: ago(40 * MIN) },
    ]
    const { batch, due, overBudget } = selectBatch(rows, NOW.getTime(), 2)
    expect(batch.map((r) => r.id)).toEqual(['c', 'a'])
    expect(due).toBe(3)
    expect(overBudget).toBe(1)
  })
})

describe('which rows are candidates', () => {
  it('lists only pending Stripe Connect rows with a session and a connected account, inside the window', async () => {
    seed({
      race_payments: [
        payment({ id: 'ok', payment_provider_ref: 'cs_ok' }),
        payment({ id: 'gap', payment_provider_ref: 'cs_gap', kind: 'move_gap' }),
        payment({ id: 'revolut', payment_provider_ref: 'ord_1', payment_provider: 'revolut', connected_account_id: null }),
        payment({ id: 'done', payment_provider_ref: 'cs_done', status: 'completed' }),
        payment({ id: 'noref', payment_provider_ref: null }),
        payment({ id: 'noacct', payment_provider_ref: 'cs_noacct', connected_account_id: null }),
        payment({ id: 'young', payment_provider_ref: 'cs_young', created_at: ago(5 * MIN) }),
        payment({ id: 'old', payment_provider_ref: 'cs_old', created_at: ago(4 * 24 * HOUR) }),
      ],
      donations: [
        donation({ id: 'dok', payment_provider_ref: 'cs_dok' }),
        donation({ id: 'drev', payment_provider_ref: 'ord_2', payment_provider: 'revolut', connected_account_id: null }),
        donation({ id: 'dpaid', payment_provider_ref: 'cs_dpaid', status: 'paid' }),
        donation({ id: 'dnoacct', payment_provider_ref: 'cs_dnoacct', connected_account_id: null }),
      ],
    })
    const getPayment = vi.fn(async () => ({ state: 'pending', amountCents: 1000 }))
    const { healthy, counts } = await run({ getPayment })
    expect(healthy).toBe(true)
    expect(counts.candidates).toBe(3)
    expect(getPayment.mock.calls.map(([ref]) => ref).sort()).toEqual(['cs_dok', 'cs_gap', 'cs_ok'])
    expect(getPayment).toHaveBeenCalledWith('cs_ok', { connectedAccountId: 'acct_host' })
    expect(counts).toMatchObject({ checked: 3, still_pending: 3, settled: 0, provider_calls: 3 })
    expect(settleStripeRacePayment).not.toHaveBeenCalled()
    expect(settleStripeDonation).not.toHaveBeenCalled()
  })

  it('pages a list longer than one page', async () => {
    seed({ race_payments: Array.from({ length: 620 }, (_, i) => payment({ id: `p${String(i).padStart(4, '0')}`, payment_provider_ref: `cs_${i}` })) })
    const { counts } = await run()
    expect(counts.candidates).toBe(620)
    expect(counts.due).toBe(620)
    expect(counts.checked).toBe(50)
    expect(counts.over_budget).toBe(570)
  })

  it('with nothing due makes no provider call and is healthy', async () => {
    const getPayment = vi.fn()
    const { healthy, counts } = await run({ getPayment })
    expect(healthy).toBe(true)
    expect(getPayment).not.toHaveBeenCalled()
    expect(counts).toMatchObject({ candidates: 0, due: 0, checked: 0, provider_calls: 0, list_failed: [] })
  })

  it('uses the Stripe Connect adapter when no reader is injected', async () => {
    seed({ race_payments: [payment()] })
    const adapterGet = vi.fn(async () => ({ state: 'pending', amountCents: 1000 }))
    paymentsFor.mockReturnValue({ getPayment: adapterGet })
    const { counts } = await runStripeReconcile({ db, now: NOW })
    expect(paymentsFor).toHaveBeenCalledWith('stripe_connect')
    expect(adapterGet).toHaveBeenCalledWith('cs_p1', expect.objectContaining({ connectedAccountId: 'acct_host' }))
    expect(counts.still_pending).toBe(1)
  })
})

describe('an entry or a price difference (race_payments)', () => {
  it('a paid session settles through the webhook\'s own helper, with the amount Stripe took', async () => {
    seed({ race_payments: [payment()] })
    const { counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 4700 }) })
    expect(settleStripeRacePayment).toHaveBeenCalledTimes(1)
    expect(settleStripeRacePayment).toHaveBeenCalledWith(expect.objectContaining({ db, payment: expect.objectContaining({ id: 'p1' }), amountCents: 4700 }))
    expect(resolveRacePaymentByProviderRef).toHaveBeenCalledWith(db, 'cs_p1', { throwOnError: true })
    expect(counts).toMatchObject({ settled: 1, by_domain: { race_payment: { checked: 1, settled: 1 } } })
  })
  it('a move_gap payment goes through the same helper (it picks the gap receipt)', async () => {
    seed({ race_payments: [payment({ kind: 'move_gap' })] })
    await run({ getPayment: async () => ({ state: 'completed', amountCents: 500 }) })
    expect(settleStripeRacePayment).toHaveBeenCalledWith(expect.objectContaining({ payment: expect.objectContaining({ kind: 'move_gap' }) }))
  })
  it('an expired session releases the row as cancelled', async () => {
    seed({ race_payments: [payment()] })
    const { counts } = await run({ getPayment: async () => ({ state: 'cancelled', amountCents: 4700 }) })
    expect(releaseStripeRacePayment).toHaveBeenCalledWith(expect.objectContaining({ payment: expect.objectContaining({ id: 'p1' }), state: 'cancelled' }))
    expect(settleStripeRacePayment).not.toHaveBeenCalled()
    expect(counts.settled).toBe(1)
  })
  it('a session still open changes nothing', async () => {
    seed({ race_payments: [payment()] })
    const { counts } = await run()
    expect(settleStripeRacePayment).not.toHaveBeenCalled()
    expect(releaseStripeRacePayment).not.toHaveBeenCalled()
    expect(counts.still_pending).toBe(1)
  })
  it('a compare-and-set another observer won is not_applied, not settled', async () => {
    seed({ race_payments: [payment()] })
    settleStripeRacePayment.mockResolvedValue({ applied: null })
    const { healthy, counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 4700 }) })
    expect(counts).toMatchObject({ settled: 0, not_applied: 1, errors: 0 })
    expect(healthy).toBe(true)
  })
  it('a row the webhook settled between the list and the re-read is skipped with no provider call', async () => {
    seed({ race_payments: [payment()] })
    resolveRacePaymentByProviderRef.mockResolvedValue({ ...payment(), status: 'completed' })
    const getPayment = vi.fn()
    const { counts } = await run({ getPayment })
    expect(getPayment).not.toHaveBeenCalled()
    expect(counts.already_settled).toBe(1)
  })
  it('a failed re-read or a failed status write is an error for that row only, and the run stays healthy', async () => {
    seed({ race_payments: [payment({ id: 'p1', payment_provider_ref: 'cs_p1' }), payment({ id: 'p2', payment_provider_ref: 'cs_p2' }), payment({ id: 'p3', payment_provider_ref: 'cs_p3' })] })
    resolveRacePaymentByProviderRef.mockImplementation(async (d, ref) => {
      if (ref === 'cs_p1') throw new Error('connection reset')
      return byRef('race_payments')(d, ref)
    })
    settleStripeRacePayment.mockImplementation(async ({ payment: p }) => {
      if (p.id === 'p2') throw new Error('deadlock detected')
      return { applied: { status: 'completed' } }
    })
    const { healthy, counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 4700 }) })
    expect(counts).toMatchObject({ checked: 3, errors: 2, settled: 1 })
    expect(healthy).toBe(true)
    expect(logError).toHaveBeenCalledWith('stripe-reconcile', 'row reconcile failed', expect.objectContaining({ domain: 'race_payment' }))
  })
})

describe('a donation', () => {
  it('a paid session settles through the webhook\'s own helper', async () => {
    seed({ donations: [donation()] })
    const { counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 2500 }) })
    expect(settleStripeDonation).toHaveBeenCalledWith(expect.objectContaining({ db, donation: expect.objectContaining({ id: 'd1' }), amountCents: 2500 }))
    expect(counts).toMatchObject({ settled: 1, by_domain: { donation: { checked: 1, settled: 1 } } })
  })
  it('a paid session another observer already marked still runs the helper (stamp-keyed effects) and counts not_applied', async () => {
    seed({ donations: [donation()] })
    settleStripeDonation.mockResolvedValue({ changed: false })
    const { counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 2500 }) })
    expect(settleStripeDonation).toHaveBeenCalledTimes(1)
    expect(counts).toMatchObject({ settled: 0, not_applied: 1 })
  })
  it('an expired session marks the donation expired, as checkout.session.expired does', async () => {
    seed({ donations: [donation()] })
    const { counts } = await run({ getPayment: async () => ({ state: 'cancelled', amountCents: 2500 }) })
    expect(releaseStripeDonation).toHaveBeenCalledWith(expect.objectContaining({ donation: expect.objectContaining({ id: 'd1' }), state: 'expired' }))
    expect(settleStripeDonation).not.toHaveBeenCalled()
    expect(counts.settled).toBe(1)
  })
  it('a donation already paid, or moved to another rail, is skipped', async () => {
    seed({ donations: [donation()] })
    resolveDonationByRef.mockResolvedValue({ ...donation(), status: 'paid' })
    const getPayment = vi.fn()
    const { counts } = await run({ getPayment })
    expect(getPayment).not.toHaveBeenCalled()
    expect(counts.already_settled).toBe(1)
  })
  it('a helper that throws (event row unreadable, write failed) is an error for that row', async () => {
    seed({ donations: [donation()] })
    settleStripeDonation.mockRejectedValue(new Error('timeout'))
    const { healthy, counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 2500 }) })
    expect(counts.errors).toBe(1)
    expect(healthy).toBe(true)
  })
})

describe('provider failures and health', () => {
  const stripeError = (statusCode, type = 'StripeAPIError') => Object.assign(new Error('stripe said no'), { statusCode, type })

  it('one failed read is a skipped row; the run is healthy while Stripe answered another', async () => {
    seed({ race_payments: [payment({ id: 'p1', payment_provider_ref: 'cs_p1' }), payment({ id: 'p2', payment_provider_ref: 'cs_p2' })] })
    const getPayment = vi.fn(async (ref) => {
      if (ref === 'cs_p1') throw stripeError(500)
      return { state: 'pending', amountCents: 1 }
    })
    const { healthy, counts } = await run({ getPayment })
    expect(counts).toMatchObject({ provider_failed: 1, still_pending: 1, errors: 0, provider_calls: 2 })
    expect(healthy).toBe(true)
    expect(logWarn).toHaveBeenCalledWith('stripe-reconcile', expect.any(String), { domain: 'race_payment', status: 500, errClass: 'StripeAPIError' })
  })
  it.each([[429], [500], [503], [undefined]])('every call failing with %s makes the run unhealthy', async (status) => {
    seed({ race_payments: [payment()], donations: [donation()] })
    const { healthy, counts } = await run({ getPayment: async () => { throw stripeError(status) } })
    expect(counts.provider_failed).toBe(2)
    expect(healthy).toBe(false)
  })
  // One host who disconnected their Stripe account must not page.
  it.each([
    ['403', stripeError(403, 'StripePermissionError')],
    ['a permission error with no status', stripeError(undefined, 'StripePermissionError')],
    ['account_invalid', Object.assign(stripeError(400, 'StripeInvalidRequestError'), { code: 'account_invalid' })],
  ])('the only due row refused for its connected account (%s) is account_refused and the run is healthy', async (_n, err) => {
    seed({ race_payments: [payment()] })
    const { healthy, counts } = await run({ getPayment: async () => { throw err } })
    expect(counts).toMatchObject({ account_refused: 1, provider_failed: 0, errors: 0, provider_calls: 1 })
    expect(healthy).toBe(true)
    expect(settleStripeRacePayment).not.toHaveBeenCalled()
  })
  // Our own platform key refused (401) is every row's failure: it must page.
  it('a 401 authentication error is a provider failure, never account_refused', async () => {
    seed({ race_payments: [payment()] })
    const { healthy, counts } = await run({ getPayment: async () => { throw stripeError(401, 'StripeAuthenticationError') } })
    expect(counts).toMatchObject({ account_refused: 0, provider_failed: 1 })
    expect(healthy).toBe(false)
  })
  it('a refused account beside a session Stripe answered is healthy, and the other row settles', async () => {
    seed({ race_payments: [payment({ id: 'p1', payment_provider_ref: 'cs_p1', connected_account_id: 'acct_gone' }), payment({ id: 'p2', payment_provider_ref: 'cs_p2' })], donations: [donation({ connected_account_id: 'acct_gone' })] })
    const getPayment = async (_ref, { connectedAccountId }) => {
      if (connectedAccountId === 'acct_gone') throw stripeError(403, 'StripePermissionError')
      return { state: 'completed', amountCents: 4700 }
    }
    const { healthy, counts } = await run({ getPayment })
    expect(counts).toMatchObject({ account_refused: 2, settled: 1, provider_failed: 0 })
    expect(healthy).toBe(true)
  })
  it('refused accounts do not excuse an outage: every other call failing is still unhealthy', async () => {
    seed({ race_payments: [payment({ id: 'p1', payment_provider_ref: 'cs_p1', connected_account_id: 'acct_gone' }), payment({ id: 'p2', payment_provider_ref: 'cs_p2' })] })
    const getPayment = async (_ref, { connectedAccountId }) => { throw stripeError(connectedAccountId === 'acct_gone' ? 403 : 500) }
    const { healthy, counts } = await run({ getPayment })
    expect(counts).toMatchObject({ account_refused: 1, provider_failed: 1 })
    expect(healthy).toBe(false)
  })
  it('a 404 about one session is Stripe answering: the row is skipped and the run is healthy', async () => {
    seed({ race_payments: [payment()] })
    const { healthy, counts } = await run({ getPayment: async () => { throw stripeError(404, 'StripeInvalidRequestError') } })
    expect(counts.provider_failed).toBe(1)
    expect(healthy).toBe(true)
  })
  it('a read that answers nothing counts as failed', async () => {
    seed({ race_payments: [payment()] })
    const { healthy, counts } = await run({ getPayment: async () => null })
    expect(counts.provider_failed).toBe(1)
    expect(healthy).toBe(false)
  })
  it('a candidate list that could not be read makes the run unhealthy, and the other domain still runs', async () => {
    seed({ donations: [donation()] }, { race_payments: { select: { message: 'relation unreadable', code: '57014' } } })
    const { healthy, counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 2500 }) })
    expect(counts.list_failed).toEqual(['race_payment'])
    expect(counts.settled).toBe(1)
    expect(healthy).toBe(false)
  })
  it('stops at the run deadline and counts what is left', async () => {
    seed({ race_payments: [payment({ id: 'p1', payment_provider_ref: 'cs_p1' }), payment({ id: 'p2', payment_provider_ref: 'cs_p2' }), payment({ id: 'p3', payment_provider_ref: 'cs_p3' })] })
    let t = 0
    const clock = () => t
    const getPayment = vi.fn(async () => { t += 200_000; return { state: 'pending', amountCents: 1 } })
    const { healthy, counts } = await run({ getPayment, clock, runDeadlineMs: 240_000 })
    expect(counts).toMatchObject({ checked: 2, out_of_time: 1 })
    expect(healthy).toBe(true)
  })
  it('the outcome is counts only: no id, session or address', async () => {
    seed({ race_payments: [payment({ contact_email: 'buyer@example.test' })], donations: [donation({ donor_email: 'donor@example.test' })] })
    const { counts } = await run({ getPayment: async () => ({ state: 'completed', amountCents: 2500 }) })
    const text = JSON.stringify(counts)
    for (const secret of ['p1', 'd1', 'cs_', 'acct_', 'example.test']) expect(text).not.toContain(secret)
  })
})
