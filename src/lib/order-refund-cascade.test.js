// REFUNDCONFIRM.1 — the one place a recorded refund reaches the source row.
import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('@/lib/log', () => ({ logError: vi.fn() }))
const markDonationRefunded = vi.fn(async () => ({ changed: true }))
vi.mock('@/lib/donation-payments', () => ({ markDonationRefunded: (...a) => markDonationRefunded(...a) }))
const readBookingContexts = vi.fn()
vi.mock('@/lib/refund-booking', async (orig) => ({ ...(await orig()), readBookingContexts: (...a) => readBookingContexts(...a) }))
const cancelRaceRegistration = vi.fn()
vi.mock('@/lib/race-cancel', () => ({ cancelRaceRegistration: (...a) => cancelRaceRegistration(...a) }))
const { logError } = await import('@/lib/log')
const { applyRefundToSource } = await import('./order-refund-cascade.js')

function db({ error = null, kind = 'entry' } = {}) {
  const writes = []
  return {
    writes,
    from(table) {
      const w = { table, filters: [] }
      const b = {
        update(u) { w.update = u; writes.push(w); return b },
        eq(c, v) { w.filters.push([c, v]); return b },
        select() { return Promise.resolve({ data: error ? null : [{ kind }], error }) },
        then(res, rej) { return Promise.resolve({ error }).then(res, rej) },
      }
      return b
    },
  }
}
beforeEach(() => vi.clearAllMocks())

describe('applyRefundToSource', () => {
  it('race payments follow the refunded total and answer their kind', async () => {
    const d = db({ kind: 'move_gap' })
    const r = await applyRefundToSource(d, { id: 'o', source_type: 'race_registration', source_id: 'p1' }, { isFull: false, refundedTotal: 300, nowIso: 'T' })
    expect(d.writes[0]).toMatchObject({ table: 'race_payments', update: { status: 'completed', refunded_at: 'T', refunded_amount_cents: 300 } })
    expect(r.sourceKind).toBe('move_gap')
  })
  it('a full donation refund marks the donation refunded; a partial does not', async () => {
    await applyRefundToSource(db(), { id: 'o', source_type: 'donation', source_id: 'd1' }, { isFull: false, refundedTotal: 100 })
    expect(markDonationRefunded).not.toHaveBeenCalled()
    await applyRefundToSource(db(), { id: 'o', source_type: 'donation', source_id: 'd1' }, { isFull: true, refundedTotal: 1000, actorId: 'u1' })
    expect(markDonationRefunded).toHaveBeenCalledWith(expect.objectContaining({ donationId: 'd1', byProfileId: 'u1' }))
  })
  it('a full car deposit refund marks the deposit refunded', async () => {
    const d = db()
    await applyRefundToSource(d, { id: 'o', source_type: 'car_deposit', source_id: 'c1' }, { isFull: true, refundedTotal: 50000 })
    expect(d.writes[0]).toMatchObject({ table: 'cars', update: { deposit_status: 'refunded' }, filters: [['id', 'c1']] })
  })
  it('a trial, offer, booking, link or fee changes nothing', async () => {
    for (const t of ['trial_purchase', 'offer_purchase', 'class_booking', 'staff_payment_link', 'class_fee']) {
      const d = db()
      await applyRefundToSource(d, { id: 'o', source_type: t, source_id: 's' }, { isFull: true, refundedTotal: 1 })
      expect(d.writes).toEqual([])
    }
  })
  it('a failed write is logged, never thrown', async () => {
    await expect(applyRefundToSource(db({ error: { message: 'down' } }), { id: 'o', source_type: 'car_deposit', source_id: 'c1' }, { isFull: true, refundedTotal: 1 })).resolves.toEqual({ sourceKind: null })
    expect(logError).toHaveBeenCalled()
  })
})

// REFUNDCANCEL.1 — the saved choice reaches the booking, once.
describe('applyRefundToSource: the booking', () => {
  const ORDER = { id: 'o', source_type: 'race_registration', source_id: 'p1' }
  // order_refunds: the guarded outcome write, and the read-back when it lost.
  function bdb({ saved = null, paymentError = null } = {}) {
    const state = { saved, outcomeWrites: [] }
    return {
      state,
      from(table) {
        const w = { table, filters: [] }
        const b = {
          update(u) { w.update = u; return b },
          eq(c, v) { w.filters.push(['eq', c, v]); return b },
          is(c, v) { w.filters.push(['is', c, v]); return b },
          select() {
            if (table === 'race_payments') return Promise.resolve({ data: paymentError ? null : [{ kind: 'entry' }], error: paymentError })
            if (w.update) {
              state.outcomeWrites.push(w)
              if (state.saved) return Promise.resolve({ data: [], error: null })
              state.saved = { booking_outcome: w.update.booking_outcome, booking_error: w.update.booking_error ?? null }
              return Promise.resolve({ data: [{ id: 'rf1' }], error: null })
            }
            return b
          },
          maybeSingle() { return Promise.resolve({ data: state.saved, error: null }) },
        }
        return b
      },
    }
  }
  const run = (d, refund, args = {}) => applyRefundToSource(d, ORDER, { isFull: true, refundedTotal: 1000, nowIso: 'T', refund, ...args })
  beforeEach(() => {
    readBookingContexts.mockResolvedValue(new Map([['o', { state: 'upcoming', registrationId: 'r1' }]]))
    cancelRaceRegistration.mockResolvedValue({ ok: true })
  })

  it('with no refund row it behaves as before and never looks at the booking', async () => {
    await expect(run(bdb(), undefined)).resolves.toEqual({ sourceKind: 'entry' })
    expect(readBookingContexts).not.toHaveBeenCalled()
    expect(cancelRaceRegistration).not.toHaveBeenCalled()
  })
  it('cancel chosen on an upcoming entry cancels it and saves the outcome, first write wins', async () => {
    const d = bdb()
    const r = await run(d, { id: 'rf1', cancel_booking: true })
    expect(cancelRaceRegistration).toHaveBeenCalledWith(d, 'r1')
    expect(r).toMatchObject({ sourceKind: 'entry', bookingOutcome: 'cancelled', bookingError: null })
    expect(d.state.outcomeWrites[0]).toMatchObject({ table: 'order_refunds', update: { booking_outcome: 'cancelled' } })
    expect(d.state.outcomeWrites[0].filters).toEqual(expect.arrayContaining([['eq', 'id', 'rf1'], ['is', 'booking_outcome', null]]))
  })
  it('an entry already cancelled by hand answers already_cancelled', async () => {
    cancelRaceRegistration.mockResolvedValue({ ok: true, alreadyCancelled: true })
    expect((await run(bdb(), { id: 'rf1', cancel_booking: true })).bookingOutcome).toBe('already_cancelled')
  })
  it('keep chosen leaves the booking', async () => {
    expect((await run(bdb(), { id: 'rf1', cancel_booking: false })).bookingOutcome).toBe('kept')
    expect(cancelRaceRegistration).not.toHaveBeenCalled()
  })
  it.each([['gap', 'not_applicable'], ['past', 'not_upcoming'], ['team_blocked', 'team_blocked'], [null, 'not_applicable']])('state %s → %s, no cancel', async (state, outcome) => {
    readBookingContexts.mockResolvedValue(new Map([['o', { state, registrationId: 'r1' }]]))
    expect((await run(bdb(), { id: 'rf1', cancel_booking: true })).bookingOutcome).toBe(outcome)
    expect(cancelRaceRegistration).not.toHaveBeenCalled()
  })
  it('a failed booking read is "failed", logged, never thrown', async () => {
    readBookingContexts.mockRejectedValue(new Error('down'))
    const r = await run(bdb(), { id: 'rf1', cancel_booking: true })
    expect(r).toMatchObject({ bookingOutcome: 'failed', bookingError: 'down' })
    expect(logError).toHaveBeenCalled()
  })
  it('a refused cancel is "failed" with its reason', async () => {
    cancelRaceRegistration.mockResolvedValue({ ok: false, error: 'has_placed_solos' })
    expect(await run(bdb(), { id: 'rf1', cancel_booking: true })).toMatchObject({ bookingOutcome: 'failed', bookingError: 'has_placed_solos' })
    expect(logError).toHaveBeenCalled()
  })
  it('a second run (the webhook and the route both finish it) answers the SAVED outcome', async () => {
    const d = bdb({ saved: { booking_outcome: 'cancelled', booking_error: null } })
    cancelRaceRegistration.mockResolvedValue({ ok: true, alreadyCancelled: true })
    expect((await run(d, { id: 'rf1', cancel_booking: true })).bookingOutcome).toBe('cancelled')
  })
  it('the booking still follows the choice when the payment row could not be updated', async () => {
    const r = await run(bdb({ paymentError: { message: 'x' } }), { id: 'rf1', cancel_booking: true })
    expect(r.bookingOutcome).toBe('cancelled')
  })
})
