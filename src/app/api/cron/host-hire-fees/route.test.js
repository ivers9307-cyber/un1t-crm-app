// HIREFEE.1 — the hourly venue hire fee cron: a failure keeping the fee rows
// must not stop the charges (or the in-doubt and Pay now reconciliation), but
// the run still answers failure so its heartbeat is not stamped.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({ ensure: vi.fn(), charge: vi.fn(), stamp: vi.fn(async () => {}) }))

vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({}) }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: m.stamp }))
vi.mock('@/lib/log', () => ({ logInfo: vi.fn(), logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/host-hire-fee-run', () => ({ ensureHireFeeRows: m.ensure, chargeDueHireFees: m.charge }))

import { GET } from './route.js'
import { logError } from '@/lib/log'

const call = () => GET(new Request('https://crm.example.test/api/cron/host-hire-fees', { headers: { authorization: 'Bearer s3cret' } }))
const COUNTS = { due: 1, charged: 1, failed: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 's3cret'
  m.ensure.mockResolvedValue({ inserted: 1, retimed: 0, removed: 0 })
  m.charge.mockResolvedValue(COUNTS)
})

describe('GET /api/cron/host-hire-fees', () => {
  it('keeps the rows, charges, answers counts and stamps', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, inserted: 1, retimed: 0, removed: 0, ...COUNTS })
    expect(m.stamp).toHaveBeenCalledWith('host-hire-fees', { inserted: 1, retimed: 0, removed: 0, ...COUNTS })
  })

  it('a failure keeping the rows still runs the charges, then fails without stamping', async () => {
    m.ensure.mockRejectedValue(new Error('upsert failed'))
    const res = await call()
    expect(m.charge).toHaveBeenCalledTimes(1)
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ success: false, charged: 1 })
    expect(m.stamp).not.toHaveBeenCalled()
  })

  it('every due fee in doubt (Stripe unreachable, a broken key) fails the run without stamping, and logs an error', async () => {
    m.charge.mockResolvedValue({ due: 3, charged: 0, in_doubt: 3, failed: 0 })
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ success: false, due: 3, in_doubt: 3 })
    expect(m.stamp).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('host-hire-fees', expect.stringMatching(/in doubt/), expect.objectContaining({ due: 3 }))
  })

  it('a mix of in doubt and charged, or nothing due, stays ok and stamps', async () => {
    for (const counts of [{ due: 3, charged: 1, in_doubt: 2, failed: 0 }, { due: 0, charged: 0, in_doubt: 0, failed: 0 }]) {
      vi.clearAllMocks()
      m.charge.mockResolvedValue(counts)
      const res = await call()
      expect(res.status).toBe(200)
      expect(m.stamp).toHaveBeenCalledTimes(1)
      expect(logError).not.toHaveBeenCalled()
    }
  })

  it('a failed read of the due fees fails the run without stamping', async () => {
    m.charge.mockRejectedValue(new Error('due read failed'))
    const res = await call()
    expect(res.status).toBe(500)
    expect(m.stamp).not.toHaveBeenCalled()
  })
})
