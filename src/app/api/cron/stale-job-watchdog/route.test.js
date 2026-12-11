// HBROW.1 — the watchdog stamps its own row with how many stamped rows were
// missing from cron_heartbeats, beside the stale counts it already records.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({})) }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/stale-job-watchdog', () => ({ runStaleJobWatchdog: vi.fn(), WATCHDOG_NAME: 'stale-job-watchdog' }))

import { GET } from './route.js'
import { stampHeartbeat } from '@/lib/cron-heartbeat'
import { runStaleJobWatchdog } from '@/lib/stale-job-watchdog'

const req = () => ({ headers: { get: (k) => (k.toLowerCase() === 'authorization' ? 'Bearer s' : null) } })

beforeEach(() => {
  process.env.CRON_SECRET = 's'
  vi.clearAllMocks()
})

describe('GET /api/cron/stale-job-watchdog', () => {
  it('records how many stamped rows are missing in its own outcome', async () => {
    runStaleJobWatchdog.mockResolvedValue({
      ok: true, newlyStale: [], alerted: false, recovered: [], digest: 'sent', stale: 0, missing: ['mia-purchase-intents'],
    })
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(stampHeartbeat).toHaveBeenCalledWith('stale-job-watchdog', expect.objectContaining({ missing: 1, digest: 'sent', stale: 0 }))
  })

  it('an unreadable cron_health stamps nothing', async () => {
    runStaleJobWatchdog.mockResolvedValue({ ok: false })
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })
})
