// REFUNDCANCEL.1 — the shared refund core: what the staff route and the host
// route both run. The money-safety edges stay pinned by the staff route's own
// tests; these pin the booking choice.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/revolut', () => ({ RevolutError: class RevolutError extends Error {} }))
const refundPayment = vi.fn(async () => ({ refundId: 'prov-1' }))
vi.mock('@/lib/payments', () => ({ paymentsFor: vi.fn(() => ({ refundPayment })) }))
vi.mock('@/lib/contact-events', () => ({ emitEvent: vi.fn(async () => {}), applyTagRules: vi.fn(async () => {}), EVENT_TYPES: { ORDER_REFUNDED: 'order.refunded' } }))
vi.mock('@/lib/log', async (orig) => ({ ...(await orig()), logError: vi.fn(), logInfo: vi.fn() }))
const readBookingStates = vi.fn()
vi.mock('@/lib/refund-booking', () => ({ readBookingStates: (...a) => readBookingStates(...a) }))
const applyRefundToSource = vi.fn()
vi.mock('@/lib/order-refund-cascade', () => ({ applyRefundToSource: (...a) => applyRefundToSource(...a) }))

const { emitEvent } = await import('@/lib/contact-events')
const { logError } = await import('@/lib/log')
const { runOrderRefund } = await import('./order-refund.js')

const ORDER = {
  id: 'o1', status: 'completed', payment_provider: 'stripe_connect', payment_provider_ref: 'cs_1', connected_account_id: 'acct_1',
  amount_cents: 4000, refunded_amount_cents: 0, currency: 'EUR',
  location_id: 'L1', source_type: 'race_registration', source_id: 'p1', contact_id: null, contact_email: 'a@example.com',
}
const STAFF = { type: 'staff', id: 'u1' }

function fakeDb({ claim = {} } = {}) {
  const rpcs = []
  const reads = []
  const updates = []
  return {
    rpcs,
    reads,
    updates,
    // order_refunds: the "did this already go through?" read before the
    // claim, and the provider-id backfill after the refund is recorded.
    from(table) {
      const q = { table, filters: [] }
      const b = {
        select() { if (!q.update) reads.push(q); return b },
        update(u) { q.update = u; updates.push(q); return b },
        eq(c, v) { q.filters.push(['eq', c, v]); return b },
        is(c, v) { q.filters.push(['is', c, v]); return b },
        not(c, op, v) { q.filters.push(['not', c, op, v]); return b },
        gte(c, v) { q.filters.push(['gte', c, v]); return b },
        order() { return b },
        limit() { return Promise.resolve({ data: [], error: null }) },
        then(res, rej) { return Promise.resolve({ data: null, error: null }).then(res, rej) },
      }
      return b
    },
    async rpc(name, args) {
      rpcs.push([name, args])
      if (name === 'claim_order_refund') {
        const amount = args.p_amount_cents ?? 4000
        return { data: { ok: true, resumed: false, refund_id: 'rf1', amount_cents: amount, idempotency_key: 'k', is_full: amount >= 4000, cancel_booking: args.p_cancel_booking, ...claim }, error: null }
      }
      return { data: { ok: true, is_full: (rpcs[0][1].p_amount_cents ?? 4000) >= 4000, refunded_total_cents: rpcs[0][1].p_amount_cents ?? 4000 }, error: null }
    },
  }
}
const claimArgs = (db) => db.rpcs.find(([n]) => n === 'claim_order_refund')?.[1]

beforeEach(() => {
  vi.clearAllMocks()
  readBookingStates.mockResolvedValue(new Map([['o1', 'upcoming']]))
  applyRefundToSource.mockResolvedValue({ sourceKind: 'entry', bookingOutcome: 'cancelled', bookingError: null })
})

describe('runOrderRefund: the booking choice', () => {
  it('a partial refund of an upcoming entry with no choice is refused before anything is claimed', async () => {
    const db = fakeDb()
    const r = await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'Goodwill', actor: STAFF })
    expect(r.status).toBe(400)
    expect(r.body).toMatchObject({ success: false, code: 'booking_choice_required', error: 'Choose whether to cancel the booking or keep it.' })
    expect(db.rpcs).toEqual([])
    expect(refundPayment).not.toHaveBeenCalled()
  })

  it('a partial refund saves the choice it was given', async () => {
    for (const choice of [true, false]) {
      const db = fakeDb()
      const r = await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'Goodwill', cancelBooking: choice, actor: STAFF })
      expect(r.status).toBe(200)
      expect(claimArgs(db)).toMatchObject({ p_amount_cents: 1000, p_cancel_booking: choice, p_actor_type: 'staff', p_actor_id: 'u1', p_actor_label: null, p_request_id: null })
    }
  })

  it('a full refund always cancels: the caller cannot say keep', async () => {
    const db = fakeDb()
    await runOrderRefund(db, ORDER, { reason: 'Cannot attend', cancelBooking: false, actor: STAFF })
    expect(claimArgs(db).p_cancel_booking).toBe(true)
    const db2 = fakeDb()
    await runOrderRefund(db2, ORDER, { amountCents: 4000, reason: 'Cannot attend', cancelBooking: false, actor: STAFF })
    expect(claimArgs(db2).p_cancel_booking).toBe(true)
  })

  it.each([[null], ['gap']])('an order with booking state %s saves no choice and needs none', async (state) => {
    readBookingStates.mockResolvedValue(new Map([['o1', state]]))
    const db = fakeDb()
    const r = await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'x', cancelBooking: true, actor: STAFF })
    expect(r.status).toBe(200)
    expect(claimArgs(db).p_cancel_booking).toBeNull()
  })

  it.each([['past'], ['team_blocked']])('a partial refund of a %s entry needs no choice', async (state) => {
    readBookingStates.mockResolvedValue(new Map([['o1', state]]))
    const r = await runOrderRefund(fakeDb(), ORDER, { amountCents: 1000, reason: 'x', actor: STAFF })
    expect(r.status).toBe(200)
  })

  it('the cascade gets the SAVED choice and the answer carries its outcome', async () => {
    const db = fakeDb()
    const r = await runOrderRefund(db, ORDER, { reason: 'Cannot attend', actor: STAFF })
    expect(applyRefundToSource).toHaveBeenCalledWith(db, ORDER, expect.objectContaining({ refund: { id: 'rf1', cancel_booking: true }, actorId: 'u1' }))
    expect(r.body).toMatchObject({ success: true, data: { order_id: 'o1', refunded_amount_cents: 4000, booking_outcome: 'cancelled', booking_error: null } })
    expect(r.body.data.choice_from_earlier).toBeUndefined()
  })

  it('a resumed refund uses its first choice and says so', async () => {
    const db = fakeDb({ claim: { resumed: true, cancel_booking: false } })
    applyRefundToSource.mockResolvedValue({ sourceKind: 'entry', bookingOutcome: 'kept', bookingError: null })
    const r = await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'x', cancelBooking: true, actor: STAFF })
    expect(applyRefundToSource.mock.calls[0][2].refund).toEqual({ id: 'rf1', cancel_booking: false })
    expect(r.body.data).toMatchObject({ booking_outcome: 'kept', choice_from_earlier: true })
  })

  it('a failed cancel is still a successful refund', async () => {
    applyRefundToSource.mockResolvedValue({ sourceKind: 'entry', bookingOutcome: 'failed', bookingError: 'has_placed_solos' })
    const r = await runOrderRefund(fakeDb(), ORDER, { reason: 'x', actor: STAFF })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ success: true, data: { booking_outcome: 'failed', booking_error: 'has_placed_solos' } })
  })

  it('an unreadable booking state never blocks the money: the refund goes ahead with the intent', async () => {
    readBookingStates.mockRejectedValue(new Error('down'))
    const db = fakeDb()
    const r = await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'x', actor: STAFF })
    expect(r.status).toBe(200)
    expect(claimArgs(db).p_cancel_booking).toBeNull()
    expect(logError).toHaveBeenCalled()
    const db2 = fakeDb()
    await runOrderRefund(db2, ORDER, { reason: 'x', actor: STAFF })
    expect(claimArgs(db2).p_cancel_booking).toBe(true)
  })

  it('a host is recorded as the host, in the claim and the event', async () => {
    const db = fakeDb()
    await runOrderRefund(db, ORDER, { reason: 'x', actor: { type: 'host', id: 'h1', label: 'Run Club' } })
    expect(claimArgs(db)).toMatchObject({ p_actor_type: 'host', p_actor_id: 'h1', p_actor_label: 'Run Club' })
    expect(emitEvent.mock.calls[0][0].metadata).toMatchObject({ actor_id: 'h1', actor_type: 'host' })
  })
})

// A refund that already went through must never be paid again: the claim
// itself (mig 888, under the order lock) answers already_confirmed for a
// repeat of the same request, or of a refund a late path recorded.
describe('runOrderRefund: a refund that had already gone through', () => {
  const DONE = { ok: true, already_confirmed: true, refund_id: 'rf0', amount_cents: 1000, finished_at: '2026-12-01T10:00:00Z', booking_outcome: 'kept', booking_error: null }

  it('answers "already confirmed" and moves no money: no provider call, no finish, no cascade', async () => {
    const db = fakeDb({ claim: DONE })
    const r = await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'retry', cancelBooking: false, requestId: 'request-0001', actor: STAFF })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ success: true, data: { order_id: 'o1', refunded_amount_cents: 1000, refunded_at: DONE.finished_at, refund_id: null, revolut_refund_id: null, already_confirmed: true, booking_outcome: 'kept', booking_error: null } })
    expect(db.rpcs.map(([n]) => n)).toEqual(['claim_order_refund'])
    expect(refundPayment).not.toHaveBeenCalled()
    expect(applyRefundToSource).not.toHaveBeenCalled()
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it("hands the request's id to the claim, and nothing is read from order_refunds before it", async () => {
    const db = fakeDb()
    await runOrderRefund(db, ORDER, { amountCents: 1000, reason: 'x', cancelBooking: false, requestId: 'request-0001', actor: STAFF })
    expect(claimArgs(db).p_request_id).toBe('request-0001')
    expect(db.reads).toEqual([])
    const db2 = fakeDb()
    await runOrderRefund(db2, ORDER, { reason: 'x', actor: STAFF })
    expect(claimArgs(db2).p_request_id).toBeNull()
  })

  it("the provider is told the refund row's id, and the route's own finish is never marked late", async () => {
    const db = fakeDb()
    await runOrderRefund(db, ORDER, { reason: 'x', actor: STAFF })
    expect(refundPayment.mock.calls[0][1]).toMatchObject({ refundRowId: 'rf1', idempotencyKey: 'k' })
    const finish = db.rpcs.find(([n]) => n === 'finish_order_refund')[1]
    expect(finish).toEqual({ p_refund_id: 'rf1', p_status: 'completed', p_provider_refund_id: 'prov-1', p_error: null })
    expect(db.updates).toEqual([])
  })
})
