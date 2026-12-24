// GET /api/dashboard/ads/trial-steps through the real withAuth wrapper and the
// real read (src/lib/ads/trial-steps.js) over the fake database: the studio in
// the query must be one of the caller's (403) with dashboard_ads THERE (403),
// and only then is anything counted. Fictional ids only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { person, ORG, LOC_A, LOC_B, LOC_OTHER } from '../../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { resetLocationZoneCache } = await import('@/lib/location-time')
const { GET } = await import('./route.js')

const PAGE = 'c0000000-0000-4000-8000-0000000000c1'
const RAW = {
  first_step_at: '2026-01-05T09:00:00+00:00',
  counted_since: '2026-01-05T09:00:00+00:00',
  totals: { picker_view: 3, studio_chosen: 1, view: 20, class_step: 10, class_chosen: 8, class_skipped: 2, checkout_view: 5, sales: 2 },
  tags: [{ tag: 'fictional-ad-one', view: 20, class_step: 10, checkout_view: 5, sales: 2 }],
  more_tags: 0,
}
const get = (qs) => GET(new Request(`http://localhost/api/dashboard/ads/trial-steps${qs ? `?${qs}` : ''}`))
// An owner at both studios, with the Ads permission switched per studio. LOC_A is the active one.
const keyAt = (a, b) => person({ [LOC_A]: { role: 'owner', permissions: { dashboard_ads: a } }, [LOC_B]: { role: 'owner', permissions: { dashboard_ads: b } } }, LOC_A)
let db
let rpcArgs

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  rpcArgs = []
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC_A, organization_id: ORG, timezone: 'Europe/Dublin' }, { id: LOC_B, organization_id: ORG, timezone: 'Europe/Dublin' }],
      ad_accounts: [],
      landing_pages: [{ id: PAGE, organization_id: ORG, slug: 'trial' }],
    },
    rpc: { trial_page_step_counts: (args) => { rpcArgs.push(args); return RAW } },
  })
  createServerClient.mockReturnValue(db)
})

describe('GET /api/dashboard/ads/trial-steps', () => {
  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await get(`location_id=${LOC_B}`)).status).toBe(401)
    expect(rpcArgs).toEqual([])
  })

  it('400 without a studio, with something that is not an id, or with a period it does not offer', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    expect((await get('')).status).toBe(400)
    expect((await get('location_id=stillorgan')).status).toBe(400)
    const res = await get(`location_id=${LOC_B}&range=12m`)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: 'Unknown range' })
    expect(rpcArgs).toEqual([])
  })

  it('403 for a studio the caller is not in', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    expect((await get(`location_id=${LOC_OTHER}`)).status).toBe(403)
    expect(rpcArgs).toEqual([])
  })

  it('403 "Forbidden" without dashboard_ads at the studio asked for, whatever the active studio allows', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, false))
    const res = await get(`location_id=${LOC_B}`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
    expect(rpcArgs).toEqual([])
  })

  it('an allowed caller reads the studio asked for, not the active one', async () => {
    getCurrentUser.mockResolvedValue(keyAt(false, true))
    const res = await get(`location_id=${LOC_B}&range=7d`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toMatchObject({ available: true, failed: false, range: '7d', pagePath: '/trial', pickerVisits: 3, choseStudio: 1 })
    expect(body.data.stages.map((s) => [s.key, s.visits])).toEqual([['view', 20], ['class', 10], ['checkout', 5], ['sales', 2]])
    expect(rpcArgs).toHaveLength(1)
    expect(rpcArgs[0]).toMatchObject({ p_location: LOC_B, p_page: PAGE })
  })

  it('with no period asked for, it is the Ads page\'s 30 days', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const body = await (await get(`location_id=${LOC_A}`)).json()
    expect(body.data.range).toBe('30d')
    expect(rpcArgs[0]).toMatchObject({ p_location: LOC_A })
  })

  it('a studio whose organisation has no trial page answers "no panel"', async () => {
    db.tables.landing_pages = []
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const res = await get(`location_id=${LOC_A}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { available: false } })
  })

  it('a count that could not be read is a 500 with a fixed line, and no number', async () => {
    db.errors.rpc = { trial_page_step_counts: { message: 'relation "public.funnel_events" does not exist' } }
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const res = await get(`location_id=${LOC_A}`)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'The trial page steps could not be read. Try again.' })
  })
})
