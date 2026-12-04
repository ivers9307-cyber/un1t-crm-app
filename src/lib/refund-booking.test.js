// REFUNDCANCEL.1 — what a refund may do to the event entry it paid for.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
const { logError } = await import('@/lib/log')
const { judgeBookingState, bookingOutcomeFor, readBookingContexts, readBookingStates, withBookingStates } = await import('./refund-booking.js')

const base = { sourceType: 'race_registration', paymentKind: 'entry', registrationStatus: 'confirmed', placedIntoCount: 0, eventDate: '2026-12-10', today: '2026-12-01' }

describe('judgeBookingState', () => {
  it('an order that is not an event entry has no booking', () => {
    expect(judgeBookingState({ ...base, sourceType: 'donation' })).toBeNull()
    expect(judgeBookingState({ ...base, sourceType: 'class_booking' })).toBeNull()
  })
  it("a move's price difference is 'gap', whatever else is true", () => {
    expect(judgeBookingState({ ...base, paymentKind: 'move_gap' })).toBe('gap')
    expect(judgeBookingState({ ...base, paymentKind: 'move_gap', registrationStatus: 'placed' })).toBe('gap')
  })
  it('a placed solo, or a team solos were placed into, is team_blocked', () => {
    expect(judgeBookingState({ ...base, registrationStatus: 'placed' })).toBe('team_blocked')
    expect(judgeBookingState({ ...base, placedIntoCount: 2 })).toBe('team_blocked')
  })
  it("the event's own day is still upcoming; the day after is past", () => {
    expect(judgeBookingState({ ...base, eventDate: '2026-12-01' })).toBe('upcoming')
    expect(judgeBookingState({ ...base, eventDate: '2026-11-30' })).toBe('past')
  })
  it('an already cancelled entry on an upcoming event is still upcoming (the cancel is idempotent)', () => {
    expect(judgeBookingState({ ...base, registrationStatus: 'cancelled' })).toBe('upcoming')
  })
  it("a duplicate charge (the entry's live payment is another PAID payment) has no booking to cancel", () => {
    expect(judgeBookingState({ ...base, paymentId: 'p-dup', activePaymentId: 'p-live', activePaymentPaid: true })).toBeNull()
    expect(judgeBookingState({ ...base, paymentId: 'p-live', activePaymentId: 'p-live', activePaymentPaid: true })).toBe('upcoming')
    expect(judgeBookingState({ ...base, paymentId: 'p-old', activePaymentId: null })).toBe('upcoming')
  })
  it('when the "live" payment was never paid (a later checkout that was abandoned), this paid one IS the entry', () => {
    expect(judgeBookingState({ ...base, paymentId: 'p-paid', activePaymentId: 'p-abandoned', activePaymentPaid: false })).toBe('upcoming')
  })
  it('a no-show is over: nothing to cancel, even on the day', () => {
    expect(judgeBookingState({ ...base, registrationStatus: 'no_show', eventDate: '2026-12-01' })).toBe('past')
  })
  it('an entry with no event date counts as upcoming', () => {
    expect(judgeBookingState({ ...base, eventDate: null })).toBe('upcoming')
  })
})

describe('bookingOutcomeFor', () => {
  it.each([
    [{ cancelBooking: true, state: null }, 'not_applicable'],
    [{ cancelBooking: true, state: 'gap' }, 'not_applicable'],
    [{ cancelBooking: false, state: 'upcoming' }, 'kept'],
    [{ cancelBooking: null, state: 'upcoming' }, 'kept'],
    [{ cancelBooking: true, state: 'past' }, 'not_upcoming'],
    [{ cancelBooking: true, state: 'team_blocked' }, 'team_blocked'],
    [{ cancelBooking: true, state: 'upcoming' }, 'cancel'],
  ])('%j → %s', (input, expected) => {
    expect(bookingOutcomeFor(input)).toBe(expected)
  })
})

const L = 'loc-1'
function seed() {
  return createFakeDb({
    tables: {
      locations: [{ id: L, timezone: 'Europe/Dublin' }],
      race_events: [
        { id: 'ev-up', location_id: L, race_date: '2026-12-10' },
        { id: 'ev-past', location_id: L, race_date: '2026-11-20' },
      ],
      race_registrations: [
        { id: 'r-up', race_event_id: 'ev-up', status: 'confirmed' },
        { id: 'r-past', race_event_id: 'ev-past', status: 'confirmed' },
        { id: 'r-team', race_event_id: 'ev-up', status: 'confirmed' },
        { id: 'r-solo', race_event_id: 'ev-up', status: 'placed', placed_into_registration_id: 'r-team' },
      ],
      race_payments: [
        { id: 'p-up', race_registration_id: 'r-up', kind: 'entry' },
        { id: 'p-gap', race_registration_id: 'r-up', kind: 'move_gap' },
        { id: 'p-past', race_registration_id: 'r-past', kind: 'entry' },
        { id: 'p-team', race_registration_id: 'r-team', kind: 'entry' },
        { id: 'p-solo', race_registration_id: 'r-solo', kind: 'entry' },
      ],
    },
  })
}
const NOW = Date.parse('2026-12-01T12:00:00Z')
const order = (id, source_id, source_type = 'race_registration') => ({ id, source_type, source_id })

describe('readBookingContexts', () => {
  it('answers each order its state and its registration, in grouped reads', async () => {
    const db = seed()
    const orders = [order('o1', 'p-up'), order('o2', 'p-gap'), order('o3', 'p-past'), order('o4', 'p-team'), order('o5', 'p-solo'), order('o6', 'x', 'donation')]
    const ctx = await readBookingContexts(db, orders, NOW)
    expect(ctx.get('o1')).toEqual({ state: 'upcoming', registrationId: 'r-up' })
    expect(ctx.get('o2').state).toBe('gap')
    expect(ctx.get('o3').state).toBe('past')
    expect(ctx.get('o4').state).toBe('team_blocked')
    expect(ctx.get('o5').state).toBe('team_blocked')
    expect(ctx.get('o6')).toEqual({ state: null, registrationId: null })
    // three tables, one read each (the placed-into read is on race_registrations)
    expect(db.calls.length).toBeLessThanOrEqual(3)
    expect((await readBookingStates(db, orders, NOW)).get('o1')).toBe('upcoming')
  })
  it("reads the entry's live payment: a duplicate charge has no booking, but only when the live payment was paid", async () => {
    const db = seed()
    db.tables.race_registrations.find((r) => r.id === 'r-up').active_payment_id = 'p-up'
    db.tables.race_payments.find((p) => p.id === 'p-up').status = 'completed'
    db.tables.race_payments.push({ id: 'p-dup', race_registration_id: 'r-up', kind: 'entry', status: 'completed' })
    const ctx = await readBookingContexts(db, [order('o1', 'p-up'), order('o7', 'p-dup')], NOW)
    expect(ctx.get('o1').state).toBe('upcoming')
    expect(ctx.get('o7').state).toBeNull()
    // the "live" pointer sits on a checkout that was never paid: the paid one is the entry
    db.tables.race_payments.find((p) => p.id === 'p-up').status = 'abandoned'
    expect((await readBookingContexts(db, [order('o7', 'p-dup')], NOW)).get('o7').state).toBe('upcoming')
  })
  it('an entry order whose payment row is gone has no booking', async () => {
    const ctx = await readBookingContexts(seed(), [order('o1', 'p-missing')], NOW)
    expect(ctx.get('o1')).toEqual({ state: null, registrationId: null })
  })
  it('reads nothing when no order is an event entry', async () => {
    const db = seed()
    await readBookingContexts(db, [order('o6', 'x', 'donation')], NOW)
    expect(db.calls).toEqual([])
  })
  it('throws on a failed read: an unknown state is never guessed', async () => {
    const db = createFakeDb({ tables: { race_payments: [] }, errors: { race_payments: { select: { message: 'down' } } } })
    await expect(readBookingContexts(db, [order('o1', 'p-up')], NOW)).rejects.toThrow()
  })
})

describe('withBookingStates', () => {
  it('adds booking_state to each row', async () => {
    const rows = await withBookingStates(seed(), [order('o1', 'p-up'), order('o6', 'x', 'donation')], NOW)
    expect(rows.map((r) => [r.id, r.booking_state])).toEqual([['o1', 'upcoming'], ['o6', null]])
  })
  it('a failed read never fails the list: every row gets null, and it is logged', async () => {
    const db = createFakeDb({ tables: { race_payments: [] }, errors: { race_payments: { select: { message: 'down' } } } })
    const rows = await withBookingStates(db, [order('o1', 'p-up')], NOW)
    expect(rows).toEqual([{ ...order('o1', 'p-up'), booking_state: null }])
    expect(logError).toHaveBeenCalled()
  })
})
