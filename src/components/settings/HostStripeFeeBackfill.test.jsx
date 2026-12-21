// FEEBACKFILL.1 — the page walk behind the preview and store buttons.
import { describe, it, expect, vi } from 'vitest'
import { runFeeBackfill } from './HostStripeFeeBackfill'

const page = (data) => ({ ok: true, json: async () => ({ success: true, data }) })
const base = { outstanding: 3, scanned: 0, readable: 0, written: 0, unreadable: 0, amount_total_cents: 0, fee_total_cents: 0 }

describe('runFeeBackfill', () => {
  it('walks every page by the cursor and adds the pages up', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(page({ ...base, scanned: 2, readable: 2, fee_total_cents: 194, amount_total_cents: 9400, next_after: 'p2', done: false }))
      .mockResolvedValueOnce(page({ ...base, outstanding: 3, scanned: 1, unreadable: 1, next_after: 'p3', done: true }))
    const total = await runFeeBackfill('h-1', true, fetchImpl)
    expect(total).toMatchObject({ dry: true, outstanding: 3, scanned: 3, readable: 2, unreadable: 1, fee_total_cents: 194, amount_total_cents: 9400, complete: true })
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      '/api/hosts/h-1/backfill-stripe-fees?dry=1',
      '/api/hosts/h-1/backfill-stripe-fees?dry=1&after=p2',
    ])
    expect(fetchImpl.mock.calls[0][1]).toEqual({ method: 'POST' })
  })

  it('asks for a write only when told to', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(page({ ...base, done: true }))
    await runFeeBackfill('h-1', false, fetchImpl)
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/hosts/h-1/backfill-stripe-fees?dry=0')
  })

  it('stops, incomplete, when a page does not move the cursor', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(page({ ...base, next_after: 'p2', done: false }))
    const total = await runFeeBackfill('h-1', true, fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(total.complete).toBe(false)
  })

  it('throws the route\'s refusal', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ success: false, error: 'Organisation admin required' }) })
    await expect(runFeeBackfill('h-1', true, fetchImpl)).rejects.toThrow('Organisation admin required')
  })
})
