// REFUNDCANCEL.1 — a Stripe refund whose answer the refund route never heard
// is finished by the charge.refunded webhook, with the choice it was claimed
// with — but ONLY when Stripe holds a refund carrying that row's id. A refund
// made in Stripe's dashboard, however large, never finishes a held row.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
const applyRefundToSource = vi.fn(async () => ({ sourceKind: 'entry', bookingOutcome: 'cancelled', bookingError: null }))
vi.mock('@/lib/order-refund-cascade', () => ({ applyRefundToSource: (...a) => applyRefundToSource(...a) }))
const { logError } = await import('@/lib/log')
const { finishHeldStripeRefund, REFUND_ROW_METADATA_KEY } = await import('./stripe-held-refund.js')

const O1 = '00000000-0000-4000-8000-000000000001'
const R0 = '00000000-0000-4000-8000-000000000010'
const R1 = '00000000-0000-4000-8000-000000000011'
const LOC = '00000000-0000-4000-8000-0000000000aa'
const P1 = '00000000-0000-4000-8000-0000000000f1'
const ORDER = { id: O1, source_type: 'race_registration', source_id: P1 }
const refund = (id, over = {}) => ({
  id, order_id: O1, location_id: LOC, amount_cents: 1000, currency: 'EUR', reason: 'Asked', status: 'unknown',
  idempotency_key: `refund:${O1}:${id}`, provider: 'stripe_connect', is_full: false, cancel_booking: true, ...over,
})
const stripeRefund = (rowId, over = {}) => ({ id: 're_1', amount: 1000, status: 'succeeded', metadata: rowId ? { un1t_order_refund_id: rowId } : {}, ...over })
function db({ refunds = [refund(R1)], orders = null, finish = { ok: true, is_full: false, refunded_total_cents: 1000 }, finishError = null } = {}) {
  const rpcCalls = []
  const d = createFakeDb({
    tables: { order_refunds: refunds, orders: orders ?? [{ ...ORDER, location_id: LOC, amount_cents: 4000, currency: 'EUR', status: 'completed', contact_email: 'a@example.com' }] },
    rpc: { finish_order_refund: (args) => { rpcCalls.push(args); return finish } },
    errors: finishError ? { rpc: { finish_order_refund: finishError } } : {},
  })
  d.rpcCalls = rpcCalls
  return d
}
beforeEach(() => vi.clearAllMocks())

describe('finishHeldStripeRefund', () => {
  it('the metadata key is the one the Stripe adapter writes', () => {
    expect(REFUND_ROW_METADATA_KEY).toBe('un1t_order_refund_id')
  })
  it("finishes a held refund when Stripe holds a refund carrying its row id, saving Stripe's refund id", async () => {
    const d = db()
    const listRefunds = vi.fn(async () => [stripeRefund(null, { id: 're_dash' }), stripeRefund(R1, { id: 're_ours' })])
    const r = await finishHeldStripeRefund(d, { paymentId: P1, listRefunds })
    expect(d.rpcCalls).toEqual([{ p_refund_id: R1, p_status: 'completed', p_provider_refund_id: 're_ours', p_error: null, p_late: true }])
    expect(applyRefundToSource).toHaveBeenCalledWith(d, ORDER, { isFull: false, refundedTotal: 1000, refund: { id: R1, cancel_booking: true } })
    expect(r).toEqual({ finished: true, bookingOutcome: 'cancelled' })
  })
  it('a "requested" row (the answer arrived but was never recorded) is finished too', async () => {
    const r = await finishHeldStripeRefund(db({ refunds: [refund(R1, { status: 'requested' })] }), { paymentId: P1, listRefunds: async () => [stripeRefund(R1)] })
    expect(r.finished).toBe(true)
  })
  it('a dashboard refund, however large, never finishes a held row and cancels nothing', async () => {
    const d = db()
    const r = await finishHeldStripeRefund(d, { paymentId: P1, listRefunds: async () => [stripeRefund(null, { amount: 4000 })] })
    expect(r).toEqual({ finished: false })
    expect(d.rpcCalls).toEqual([])
    expect(applyRefundToSource).not.toHaveBeenCalled()
  })
  // Only money that HAS gone back completes a refund and cancels a booking: a
  // pending refund can still fail.
  it.each([['pending'], ['requires_action'], ['failed'], ['canceled']])("our refund in Stripe status '%s' leaves the row held", async (status) => {
    const d = db()
    expect(await finishHeldStripeRefund(d, { paymentId: P1, listRefunds: async () => [stripeRefund(R1, { status })] })).toEqual({ finished: false })
    expect(d.rpcCalls).toEqual([])
  })
  it('with no held refund it does nothing and never asks Stripe', async () => {
    const d = db({ refunds: [refund(R0, { status: 'completed' })] })
    const listRefunds = vi.fn()
    expect(await finishHeldStripeRefund(d, { paymentId: P1, listRefunds })).toEqual({ finished: false })
    expect(listRefunds).not.toHaveBeenCalled()
  })
  it('ignores a held refund on another provider', async () => {
    const listRefunds = vi.fn()
    expect(await finishHeldStripeRefund(db({ refunds: [refund(R1, { provider: 'revolut' })] }), { paymentId: P1, listRefunds })).toEqual({ finished: false })
    expect(listRefunds).not.toHaveBeenCalled()
  })
  it('an unreadable Stripe list is logged and leaves the row held, never thrown', async () => {
    const d = db()
    expect(await finishHeldStripeRefund(d, { paymentId: P1, listRefunds: async () => { throw new Error('stripe down') } })).toEqual({ finished: false })
    expect(logError).toHaveBeenCalled()
    expect(d.rpcCalls).toEqual([])
  })
  it('a refund that cannot be recorded is logged and left held, never thrown', async () => {
    const d = db({ finishError: { message: 'down' } })
    expect(await finishHeldStripeRefund(d, { paymentId: P1, listRefunds: async () => [stripeRefund(R1)] })).toEqual({ finished: false })
    expect(logError).toHaveBeenCalled()
    expect(applyRefundToSource).not.toHaveBeenCalled()
  })
  it('a payment with no order, or no payment at all, does nothing', async () => {
    const listRefunds = vi.fn()
    expect(await finishHeldStripeRefund(db({ orders: [] }), { paymentId: P1, listRefunds })).toEqual({ finished: false })
    expect(await finishHeldStripeRefund(db(), { paymentId: null, listRefunds })).toEqual({ finished: false })
    expect(listRefunds).not.toHaveBeenCalled()
  })
  it("reads only that payment's own order", async () => {
    const d = db()
    await finishHeldStripeRefund(d, { paymentId: P1, listRefunds: async () => [] })
    const read = d.calls.find((c) => c.table === 'orders')
    expect(read.filters).toEqual(expect.arrayContaining([{ column: 'source_type', op: 'eq', value: 'race_registration' }, { column: 'source_id', op: 'eq', value: P1 }]))
  })
})
