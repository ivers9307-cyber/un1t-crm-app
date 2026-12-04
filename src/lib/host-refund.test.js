// REFUNDCANCEL.2 — a host refunds the entries of their OWN events, nothing else.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
vi.mock('@/lib/log', () => ({ logError: vi.fn() }))
const { resolveHostOrder, readHostRefundables } = await import('./host-refund.js')

const H1 = '00000000-0000-4000-8000-0000000000a1'
const H2 = '00000000-0000-4000-8000-0000000000a2'
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const L = id(900)
function seed() {
  return createFakeDb({
    tables: {
      locations: [{ id: L, timezone: 'Europe/Dublin' }],
      race_events: [
        { id: id(1), host_id: H1, location_id: L, race_date: '2099-01-10' },
        { id: id(2), host_id: H2, location_id: L, race_date: '2099-01-10' },
        { id: id(3), host_id: null, location_id: L, race_date: '2099-01-10' },
      ],
      race_registrations: [
        { id: id(11), race_event_id: id(1), status: 'confirmed', active_payment_id: id(21) },
        { id: id(12), race_event_id: id(2), status: 'confirmed' },
        { id: id(13), race_event_id: id(3), status: 'confirmed' },
        { id: id(14), race_event_id: id(1), status: 'confirmed' },
      ],
      race_payments: [
        { id: id(21), race_registration_id: id(11), kind: 'entry' },
        { id: id(22), race_registration_id: id(12), kind: 'entry' },
        { id: id(23), race_registration_id: id(13), kind: 'entry' },
        { id: id(24), race_registration_id: id(11), kind: 'move_gap' },
        { id: id(25), race_registration_id: id(14), kind: 'entry' },
      ],
      orders: [
        { id: id(31), source_type: 'race_registration', source_id: id(21), payment_provider: 'stripe_connect', connected_account_id: 'acct_h1', status: 'completed', amount_cents: 4000, refunded_amount_cents: 1000, currency: 'EUR', location_id: L },
        { id: id(32), source_type: 'race_registration', source_id: id(22), payment_provider: 'stripe_connect', status: 'completed', amount_cents: 4000, currency: 'EUR', location_id: L },
        { id: id(33), source_type: 'race_registration', source_id: id(23), payment_provider: 'stripe_connect', status: 'completed', amount_cents: 4000, currency: 'EUR', location_id: L },
        { id: id(34), source_type: 'race_registration', source_id: id(24), payment_provider: 'stripe_connect', connected_account_id: 'acct_h1', status: 'completed', amount_cents: 500, currency: 'EUR', location_id: L },
        { id: id(35), source_type: 'race_registration', source_id: id(25), payment_provider: 'revolut', status: 'completed', amount_cents: 4000, currency: 'EUR', location_id: L },
        { id: id(36), source_type: 'donation', source_id: id(99), payment_provider: 'stripe_connect', status: 'completed', amount_cents: 2000, currency: 'EUR', location_id: L },
        { id: id(37), source_type: 'race_registration', source_id: id(25), payment_provider: 'stripe_connect', status: 'refunded', amount_cents: 4000, refunded_amount_cents: 4000, currency: 'EUR', location_id: L },
      ],
    },
  })
}

describe('resolveHostOrder', () => {
  it("answers the order for an entry on the host's own event, with every column the refund core needs", async () => {
    const o = await resolveHostOrder(seed(), H1, id(31), { connectedAccountId: 'acct_h1' })
    expect(o).toMatchObject({ id: id(31), source_type: 'race_registration', payment_provider: 'stripe_connect', amount_cents: 4000 })
  })
  it("answers a move's price difference on the host's own event too", async () => {
    expect((await resolveHostOrder(seed(), H1, id(34), { connectedAccountId: 'acct_h1' }))?.id).toBe(id(34))
  })
  it.each([
    ["another host's event", id(32)],
    ['a UN1T event with no host', id(33)],
    ['a Revolut order', id(35)],
    ['a donation', id(36)],
    ['an order that does not exist', id(77)],
    ['a malformed id', 'not-an-id'],
  ])('%s is not theirs: null', async (_label, orderId) => {
    expect(await resolveHostOrder(seed(), H1, orderId, { connectedAccountId: 'acct_h1' })).toBeNull()
  })
  // An event handed from one host to another: the order was paid on the OLD
  // host's Stripe account, and the new host must not refund from it.
  it("an order paid on another Stripe account than the host's own is not theirs", async () => {
    expect(await resolveHostOrder(seed(), H1, id(31), { connectedAccountId: 'acct_other' })).toBeNull()
    expect(await resolveHostOrder(seed(), H1, id(31), { connectedAccountId: null })).toBeNull()
    expect(await resolveHostOrder(seed(), H1, id(31))).toBeNull()
  })
  it('a failed read throws: an unknown owner is never "theirs"', async () => {
    const db = createFakeDb({ tables: { orders: [] }, errors: { orders: { select: { message: 'down' } } } })
    await expect(resolveHostOrder(db, H1, id(31), { connectedAccountId: 'acct_h1' })).rejects.toThrow()
  })
})

describe('readHostRefundables', () => {
  it('lists each refundable payment of an entry: the entry and a date change, with what is left', async () => {
    const map = await readHostRefundables(seed(), [id(11), id(14)], Date.parse('2026-12-01T12:00:00Z'))
    expect(map.get(id(11))).toEqual([
      { order_id: id(31), label: 'Entry', remaining_cents: 3000, currency: 'EUR', booking_state: 'upcoming' },
      { order_id: id(34), label: 'Date change', remaining_cents: 500, currency: 'EUR', booking_state: 'gap' },
    ])
  })
  it('leaves out Revolut orders and fully refunded ones, so an entry with neither gets no list', async () => {
    const map = await readHostRefundables(seed(), [id(14)], Date.parse('2026-12-01T12:00:00Z'))
    expect(map.has(id(14))).toBe(false)
  })
  it('reads nothing for no entries', async () => {
    const db = seed()
    expect((await readHostRefundables(db, [])).size).toBe(0)
    expect(db.calls).toEqual([])
  })
})
