import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({}) }))
vi.mock('@/lib/event-waitlist', () => ({ runWaitlistOffers: vi.fn() }))
vi.mock('@/lib/event-open-notices', () => ({ runOpenNotices: vi.fn() }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn() }))

const { runWaitlistOffers } = await import('@/lib/event-waitlist')
const { runOpenNotices } = await import('@/lib/event-open-notices')
const { stampHeartbeat } = await import('@/lib/cron-heartbeat')
const { logError } = await import('@/lib/log')
const { GET } = await import('./route.js')

const call = (auth) => GET(new Request('https://crm.test/api/cron/event-waitlist-offers', { headers: auth ? { authorization: auth } : {} }))
const OFFERS = { events: 1, offered: 3, expired: 0, skipped: 0, failed: 0, no_room: 0 }
const NOTICES = { events: 1, sent: 2, skipped: 0, retry: 0, held: 4, expired: 0, recovered: 0, deferred: 0, backing_off: 0, blocked: 0, purged: 0 }
const COUNTS = { ...OFFERS, open_notices: NOTICES }

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'cron-secret'
  runWaitlistOffers.mockResolvedValue(OFFERS)
  runOpenNotices.mockResolvedValue(NOTICES)
})

describe('GET /api/cron/event-waitlist-offers', () => {
  it('refuses without the cron bearer', async () => {
    expect((await call()).status).toBe(401)
    expect((await call('Bearer wrong')).status).toBe(401)
    expect(runWaitlistOffers).not.toHaveBeenCalled()
  })

  it('runs the round and stamps the heartbeat with its counts', async () => {
    const res = await call('Bearer cron-secret')
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual(COUNTS)
    expect(stampHeartbeat).toHaveBeenCalledWith('event-waitlist-offers', COUNTS)
  })

  it('a round that could not read the list is a 500 and no stamp', async () => {
    runWaitlistOffers.mockRejectedValue(new Error('event_waitlist read failed'))
    expect((await call('Bearer cron-secret')).status).toBe(500)
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('OPENSOON.1: tells the booking-opens list after the offer round, its counts in the outcome', async () => {
    const order = []
    runWaitlistOffers.mockImplementation(async () => { order.push('offers'); return OFFERS })
    runOpenNotices.mockImplementation(async () => { order.push('notices'); return NOTICES })
    await call('Bearer cron-secret')
    expect(order).toEqual(['offers', 'notices'])
    expect(stampHeartbeat).toHaveBeenCalledWith('event-waitlist-offers', expect.objectContaining({ open_notices: NOTICES }))
  })

  it('OPENSOON.1: a notices step that fails never fails the offers: 200, the offers\' counts, the stamp, and the failure logged and named', async () => {
    runOpenNotices.mockRejectedValue(new Error('event_open_notices read failed'))
    const res = await call('Bearer cron-secret')
    expect(res.status).toBe(200)
    const want = { ...OFFERS, open_notices: { error: 'failed' } }
    expect((await res.json()).data).toEqual(want)
    expect(stampHeartbeat).toHaveBeenCalledWith('event-waitlist-offers', want)
    expect(logError).toHaveBeenCalledWith('event-open-notices', expect.stringMatching(/notices step failed/), expect.objectContaining({ err: expect.any(Error) }))
  })

  it('OPENSOON.1: offers that fail are a 500 and no stamp as before, and the notices step is not run', async () => {
    runWaitlistOffers.mockRejectedValue(new Error('event_waitlist read failed'))
    expect((await call('Bearer cron-secret')).status).toBe(500)
    expect(runOpenNotices).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })
})
