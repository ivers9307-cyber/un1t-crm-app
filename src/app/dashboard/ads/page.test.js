// TRIALPANEL.1 — /dashboard/ads hands the "Trial page steps" panel the counts
// of the ACTIVE studio only, behind dashboard_ads, and only where the studio's
// organisation has a trial page. The real read (src/lib/ads/trial-steps.js)
// runs over the fake database; the page's other reads are not under test.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'
import { person, ORG, LOC_A, LOC_B } from '../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal()),
  redirect: vi.fn((url) => { throw new Error(`NEXT_REDIRECT:${url}`) }),
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND') }),
}))
vi.mock('@/lib/ads/read', () => ({ loadAdsDashboard: vi.fn(async () => ({ kpis: {}, perAd: [], trend: [] })) }))
vi.mock('@/lib/ads/funnel', () => ({ loadFunnel: vi.fn(async () => ({ stages: [], total: 0 })) }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { resetLocationZoneCache } = await import('@/lib/location-time')
const { default: AdsTrialStepsPanel } = await import('@/components/dashboard/AdsTrialStepsPanel')
const { default: AdsDashboardPage } = await import('./page.js')

const PAGE = 'c0000000-0000-4000-8000-0000000000c1'
const RAW = {
  first_step_at: '2026-01-05T09:00:00+00:00',
  counted_since: '2026-01-05T09:00:00+00:00',
  totals: { picker_view: 0, studio_chosen: 0, view: 20, class_step: 10, class_chosen: 8, class_skipped: 2, checkout_view: 5, sales: 2 },
  tags: [],
  more_tags: 0,
}
// An owner at both studios with the Ads permission switched per studio; A is the active one.
const owner = (adsAtA, adsAtB) => person({ [LOC_A]: { role: 'owner', permissions: { dashboard_ads: adsAtA } }, [LOC_B]: { role: 'owner', permissions: { dashboard_ads: adsAtB } } }, LOC_A)

/** Every element of one component type in a tree that has not been rendered. */
function find(node, type, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const n of node) find(n, type, out); return out }
  if (node.type === type) out.push(node)
  return find(node.props?.children, type, out)
}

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

describe('/dashboard/ads: the trial page steps panel', () => {
  it('counts the active studio and hands the panel its numbers', async () => {
    getCurrentUser.mockResolvedValue(owner(true, true))
    const panels = find(await AdsDashboardPage(), AdsTrialStepsPanel)
    expect(panels).toHaveLength(1)
    expect(panels[0].key).toBe(LOC_A)
    expect(panels[0].props.locationId).toBe(LOC_A)
    expect(panels[0].props.initial).toMatchObject({ available: true, failed: false, range: '30d', pagePath: '/trial' })
    expect(panels[0].props.initial.stages.map((s) => [s.key, s.visits])).toEqual([['view', 20], ['class', 10], ['checkout', 5], ['sales', 2]])
    expect(rpcArgs.map((a) => [a.p_location, a.p_page])).toEqual([[LOC_A, PAGE]])
  })

  it('without dashboard_ads at the active studio there is no page, and nothing is counted', async () => {
    getCurrentUser.mockResolvedValue(owner(false, true))
    await expect(AdsDashboardPage()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(rpcArgs).toEqual([])
  })

  it('an organisation with no trial page has no panel', async () => {
    db.tables.landing_pages = []
    getCurrentUser.mockResolvedValue(owner(true, true))
    expect(find(await AdsDashboardPage(), AdsTrialStepsPanel)).toHaveLength(0)
    expect(rpcArgs).toEqual([])
  })

  it('a count that could not be read still shows the panel, which says so', async () => {
    db.errors.rpc = { trial_page_step_counts: { message: 'boom' } }
    getCurrentUser.mockResolvedValue(owner(true, true))
    const panels = find(await AdsDashboardPage(), AdsTrialStepsPanel)
    expect(panels).toHaveLength(1)
    expect(panels[0].props.initial).toMatchObject({ available: true, failed: true })
    expect(panels[0].props.initial.stages).toBeUndefined()
  })
})
