// REFUNDCANCEL.1 — the order page lists each refund and what it did to the booking.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
vi.mock('@/lib/log', () => ({ logError: vi.fn() }))
const { logError } = await import('@/lib/log')
const { readRefundHistory } = await import('./order-refund-history.js')

const O1 = '00000000-0000-4000-8000-000000000001'
const O2 = '00000000-0000-4000-8000-000000000002'
const row = (id, over = {}) => ({
  id, order_id: O1, location_id: 'l', amount_cents: 1000, currency: 'EUR', reason: 'Asked', status: 'completed',
  idempotency_key: `k${id}`, created_at: '2026-12-01T10:00:00Z', booking_outcome: 'kept', booking_error: null, actor_type: 'staff', actor_label: null, ...over,
})

describe('readRefundHistory', () => {
  it("answers this order's refunds, latest first, with only what the page shows", async () => {
    const db = createFakeDb({ tables: { order_refunds: [
      row('a', { created_at: '2026-12-01T09:00:00Z' }),
      row('b', { created_at: '2026-12-01T11:00:00Z', booking_outcome: 'cancelled', actor_type: 'host', actor_label: 'Run Club' }),
      row('c', { order_id: O2 }),
    ] } })
    const out = await readRefundHistory(db, O1)
    expect(out.map((r) => r.id)).toEqual(['b', 'a'])
    expect(out[0]).toEqual({ id: 'b', amount_cents: 1000, currency: 'EUR', status: 'completed', created_at: '2026-12-01T11:00:00Z', booking_outcome: 'cancelled', booking_error: null, actor_type: 'host', actor_label: 'Run Club' })
  })
  it('a failed read answers an empty list and logs: the page still loads', async () => {
    const db = createFakeDb({ tables: { order_refunds: [] }, errors: { order_refunds: { select: { message: 'down' } } } })
    expect(await readRefundHistory(db, O1)).toEqual([])
    expect(logError).toHaveBeenCalled()
  })
})
