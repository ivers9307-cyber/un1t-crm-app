// OPENSOON.1 — the cron route with the REAL runOpenNotices against a
// stand-in database: only the offer round, the mail transport and the
// heartbeat write are mocked.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/event-waitlist', async (importOriginal) => ({ ...(await importOriginal()), runWaitlistOffers: vi.fn() }))
vi.mock('@/lib/postmark', async (importOriginal) => ({ isTransientSendError: (await importOriginal()).isTransientSendError, sendTransactionalEmail: vi.fn(async () => ({})) }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { runWaitlistOffers } = await import('@/lib/event-waitlist')
const { sendTransactionalEmail } = await import('@/lib/postmark')
const { stampHeartbeat } = await import('@/lib/cron-heartbeat')
const { GET } = await import('./route.js')

const OFFERS = { events: 0, offered: 0, expired: 0, skipped: 0, failed: 0, no_room: 0 }
const call = () => GET(new Request('https://crm.test/api/cron/event-waitlist-offers', { headers: { authorization: 'Bearer cron-secret' } }))
const EVENT = {
  id: 'e1', name: 'Mobility Workshop', slug: 'mob', kind: 'workshop', race_date: '2099-07-18', active: true, status: 'published',
  location_id: 'L1', host_id: null, sending_location_id: null, registration_opens_at: '2026-01-01T09:00:00Z', registration_closes_at: null,
  venue_name: 'The Hall', accent_hex: null, hero_image_url: null,
  locations: { id: 'L1', name: 'Example Studio', is_host_anchor: false, organization_id: 'o1', timezone: 'Europe/Dublin' }, waves: [],
}

function tables(rows) {
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: [EVENT], error: null }
    if (q.table !== 'event_open_notices') return { data: null, error: null }
    const match = (r) => q.ops.every((o) => (o[0] === 'eq' ? r[o[1]] === o[2] : o[0] === 'lt' || o[0] === 'is' ? false : o[0] === 'in' ? o[2].includes(r[o[1]]) : true))
    if (q.action === 'update') {
      const hit = rows.filter(match)
      for (const r of hit) Object.assign(r, q.payload)
      return { data: hit.map((r) => ({ id: r.id })), error: null }
    }
    return { data: rows.filter(match).map((r) => ({ ...r })), error: null }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'cron-secret'
  process.env.NEXT_PUBLIC_APP_URL = 'https://crm.example.test'
  runWaitlistOffers.mockResolvedValue(OFFERS)
})

describe('GET /api/cron/event-waitlist-offers with the real notices round', () => {
  it('mails each waiting address once and reports it beside the offers', async () => {
    const rows = ['a', 'b'].map((id) => ({ id, race_event_id: 'e1', location_id: 'L1', email: `${id}@example.test`, status: 'waiting', attempts: 0, claimed_at: null, notified_at: null, created_at: '2026-06-20T10:00:00Z' }))
    db = tables(rows)
    const first = await (await call()).json()
    expect(first.data).toMatchObject({ ...OFFERS, open_notices: { sent: 2, retry: 0 } })
    expect(rows.map((r) => r.status)).toEqual(['sent', 'sent'])
    const second = await (await call()).json()
    expect(second.data.open_notices.sent).toBe(0)
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2)
    expect(sendTransactionalEmail.mock.calls[0][0].htmlBody).toContain('/event/mob')
  })

  it('with no table yet (code live before migration 921) the offers are untouched and the step says so', async () => {
    db = fakeDb(() => ({ data: null, error: { code: 'PGRST205', message: 'no table' } }))
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ ...OFFERS, open_notices: { table_missing: true, sent: 0 } })
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('a list that cannot be read is reported and the offers still stamp', async () => {
    db = fakeDb((q) => (q.action === 'select' && !q.ops.some((o) => o[0] === 'limit') ? { data: null, error: { message: 'boom' } } : { data: [], error: null }))
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ ...OFFERS, open_notices: { error: 'failed' } })
    expect(stampHeartbeat).toHaveBeenCalledWith('event-waitlist-offers', { ...OFFERS, open_notices: { error: 'failed' } })
  })
})
