// CLASSCOACH.2 — the cron's verdict.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({})) }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/membership/locations-for-source', () => ({ locationsWithSource: vi.fn() }))
vi.mock('@/lib/class-coach-sync', () => ({ syncClassCoaches: vi.fn() }))

const { stampHeartbeat } = await import('@/lib/cron-heartbeat')
const { locationsWithSource } = await import('@/lib/membership/locations-for-source')
const { syncClassCoaches } = await import('@/lib/class-coach-sync')
const { GET } = await import('./route.js')

const call = () => GET(new Request('http://localhost/x', { headers: { authorization: 'Bearer s' } }))
beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 's'
  locationsWithSource.mockResolvedValue({ eligible: [{ id: 'a' }, { id: 'b' }], error: null })
})

describe('class-coach-sync cron', () => {
  it('stamps when every studio is switched off', async () => {
    syncClassCoaches.mockResolvedValue({ ok: true, off: true })
    expect((await call()).status).toBe(200)
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })
  it('one studio throwing does not stop the next or the stamp', async () => {
    syncClassCoaches.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ ok: true, set: 2, manual: 0, failed: 0, deferred: 1 })
    expect(await (await call()).json()).toMatchObject({ studios: 2, studios_failed: 1, set: 2, deferred: 1 })
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })
  it('does not stamp when every switched-on studio failed, or the list was unreadable', async () => {
    syncClassCoaches.mockResolvedValueOnce({ ok: false, reason: 'x' }).mockResolvedValueOnce({ ok: true, off: true })
    expect((await call()).status).toBe(500)
    locationsWithSource.mockResolvedValue({ eligible: null, error: {} })
    expect((await call()).status).toBe(500)
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })
})
