// GET /api/dashboard/ads/report (PHONEMKT.1) through the real withAuth wrapper
// and the real read (src/lib/ads/read.js) over the fake database: the studio in
// the query must be one of the caller's (403) with dashboard_ads THERE (403),
// and only that studio's rows are counted. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { person, ORG, LOC_A, LOC_B, LOC_OTHER } from '../../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { resetLocationZoneCache } = await import('@/lib/location-time')
const { GET } = await import('./route.js')

const get = (qs) => GET(new Request(`http://localhost/api/dashboard/ads/report${qs ? `?${qs}` : ''}`))
const keyAt = (a, b) => person({ [LOC_A]: { role: 'owner', permissions: { dashboard_ads: a } }, [LOC_B]: { role: 'owner', permissions: { dashboard_ads: b } } }, LOC_A)
const day = (loc, ad, date, spend) => ({ location_id: loc, level: 'ad', entity_external_id: ad, date, spend, impressions: 1000, link_clicks: 20, landing_page_views: 10, clicks: 30 })
let db

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ now: new Date('2026-03-31T12:00:00Z'), toFake: ['Date'] })
  resetLocationZoneCache()
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC_A, organization_id: ORG, timezone: 'Europe/Dublin' }, { id: LOC_B, organization_id: ORG, timezone: 'Europe/Dublin' }],
      ad_accounts: [{ location_id: LOC_B, provider: 'meta', is_active: true, last_sync_error: 'token for act_123 expired', last_synced_at: '2026-03-31T06:00:00Z' }],
      ad_entities: [
        { location_id: LOC_B, level: 'ad', external_id: 'ad-1', name: 'Fictional ad one', status: 'ACTIVE' },
        { location_id: LOC_A, level: 'ad', external_id: 'ad-9', name: 'Another studio', status: 'ACTIVE' },
      ],
      ad_insights_daily: [
        day(LOC_B, 'ad-1', '2026-03-10', 12.5), day(LOC_B, 'ad-1', '2026-03-11', 7.5),
        day(LOC_B, 'ad-1', '2026-02-01', 999), // before the 30 days
        day(LOC_A, 'ad-9', '2026-03-10', 500), // another studio
      ],
      class_booking_requests: [],
      bookings: [],
    },
  })
  createServerClient.mockReturnValue(db)
})
afterEach(() => vi.useRealTimers())

describe('GET /api/dashboard/ads/report', () => {
  it('401 signed out, 400 without a studio id', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await get(`location_id=${LOC_B}`)).status).toBe(401)
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    expect((await get('')).status).toBe(400)
    expect((await get('location_id=stillorgan')).status).toBe(400)
  })

  it('403 for a studio the caller is not in, and without dashboard_ads at the studio asked for', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, false))
    expect((await get(`location_id=${LOC_OTHER}`)).status).toBe(403)
    const res = await get(`location_id=${LOC_B}`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
    expect(db.calls.filter((c) => c.table?.startsWith('ad_'))).toEqual([])
  })

  it('answers the 30 days of the studio asked for, not the active one', async () => {
    getCurrentUser.mockResolvedValue(keyAt(false, true))
    const res = await get(`location_id=${LOC_B}`)
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.days).toBe(30)
    expect(data.kpis).toEqual({ spend: 20, bookings: 0, cpa: null, ctr: 3, active_ads: 1 })
    expect(data.trend).toEqual([{ date: '2026-03-10', spend: 12.5, bookings: 0 }, { date: '2026-03-11', spend: 7.5, bookings: 0 }])
    expect(data.perAd.map((a) => [a.ad_id, a.spend])).toEqual([['ad-1', 20]])
  })

  it('says the sync is failing without repeating the provider\'s own error', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const text = await (await get(`location_id=${LOC_B}`)).text()
    expect(JSON.parse(text).data.sync).toEqual({ connected: true, failing: true, lastSyncedAt: '2026-03-31T06:00:00Z' })
    expect(text).not.toContain('act_123')
  })

  it('a studio with no ad account says so', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const { data } = await (await get(`location_id=${LOC_A}`)).json()
    expect(data.sync).toEqual({ connected: false, failing: false, lastSyncedAt: null })
  })

  it('an unreadable account list is a 500 with a fixed line', async () => {
    db.errors.ad_accounts = { select: { message: 'secret detail' } }
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const res = await get(`location_id=${LOC_B}`)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'The ads report could not be read. Try again.' })
  })

  it.each(['ad_entities', 'ad_insights_daily', 'class_booking_requests', 'bookings'])('a failed %s read is a 500, never a zero', async (table) => {
    db.errors[table] = { select: { message: 'secret detail' } }
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const res = await get(`location_id=${LOC_B}`)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('The ads report could not be read. Try again.')
  })
})
