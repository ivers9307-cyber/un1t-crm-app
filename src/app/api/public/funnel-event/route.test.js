// PAGES.1 — POST /api/public/funnel-event with `page` + `studio`: the row's
// location is the page's resolved studio and it records the page. Telemetry
// never errors the client: a page that does not resolve is ignored (200).
// Without `page`, location_path names a studio page by slug (the resolver's
// legacy branch) and the row records that page.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({ rateLimit: vi.fn(), resolve: vi.fn(), inserted: vi.fn(), insertError: null, ip: '1.2.3.4', logInfo: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: m.rateLimit, getClientIp: () => m.ip, rateLimitResponse: () => new Response('rate', { status: 429 }) }))
vi.mock('@/lib/log', () => ({ logInfo: m.logInfo, logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/landing-pages', async (orig) => ({ ...(await orig()), resolvePublicPageRequest: m.resolve }))
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: (table) => {
      const q = {
        select: () => q, eq: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async (row) => { m.inserted(table, row); return { data: null, error: m.insertError } },
      }
      return q
    },
  }),
}))

import { POST } from './route'

const EVENT = { funnel: 'campaign_50plus', step: 'view', session_id: 'sess-12345678', utm_campaign: 'c1' }
const req = (body, headers = {}) => new Request('http://x/api/public/funnel-event', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const pageOk = () => ({ ok: true, pageId: 'page-50', page: { id: 'page-50', slug: '50plus' }, studioRow: {}, locationId: 'loc-s', publicPath: 'stillorgan', blocks: [], attribution: {} })

beforeEach(() => {
  vi.clearAllMocks()
  m.insertError = null
  m.ip = '1.2.3.4'
  m.rateLimit.mockResolvedValue({ allowed: true })
})

describe('POST /api/public/funnel-event — page (PAGES.1)', () => {
  it('page+studio resolves location_id and stamps page_id', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    const r = await POST(req({ ...EVENT, page: '50plus', studio: 'stillorgan', location_path: 'hatch-street' }))
    expect(await r.json()).toEqual({ success: true })
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ page: '50plus', studio: 'stillorgan' }))
    expect(m.rateLimit).toHaveBeenCalledWith(expect.anything(), 'funnelevt:stillorgan:1.2.3.4', expect.anything())
    expect(m.inserted).toHaveBeenCalledWith('funnel_events', expect.objectContaining({ location_id: 'loc-s', page_id: 'page-50', step: 'view', session_id: 'sess-12345678' }))
  })

  it('a page that does not resolve is ignored, never an error', async () => {
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    const r = await POST(req({ ...EVENT, page: 'gone' }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: true, data: { ignored: true } })
    expect(m.inserted).not.toHaveBeenCalled()
  })

  it('a failed insert is logged and still answers success', async () => {
    const { logWarn } = await import('@/lib/log')
    m.resolve.mockResolvedValueOnce(pageOk())
    m.insertError = { code: '23502' }
    expect(await (await POST(req({ ...EVENT, page: '50plus' }))).json()).toEqual({ success: true })
    expect(logWarn).toHaveBeenCalledWith('funnel-event', 'insert failed', expect.objectContaining({ code: '23502' }))
  })

  it('no page: location_path names a studio page; its location and page id are the row\'s', async () => {
    m.resolve.mockResolvedValueOnce({ ...pageOk(), pageId: 'page-studio', locationId: 'loc-studio', publicPath: 'stillorgan' })
    const r = await POST(req({ ...EVENT, location_path: 'stillorgan' }))
    expect(await r.json()).toEqual({ success: true })
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ legacyPath: 'stillorgan' }))
    expect(m.resolve.mock.calls[0][1].page).toBeUndefined()
    expect(m.rateLimit).toHaveBeenCalledWith(expect.anything(), 'funnelevt:stillorgan:1.2.3.4', expect.anything())
    expect(m.inserted).toHaveBeenCalledWith('funnel_events', expect.objectContaining({ location_id: 'loc-studio', page_id: 'page-studio' }))
  })

  it('content-block route: a switched-off offer row never drops an event, on either branch (requireEnabled: false)', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    await POST(req({ ...EVENT, page: '50plus' }))
    expect(m.resolve).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ page: '50plus', requireEnabled: false }))
    m.resolve.mockResolvedValueOnce(pageOk())
    await POST(req({ ...EVENT, location_path: 'stillorgan' }))
    expect(m.resolve).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ legacyPath: 'stillorgan', requireEnabled: false }))
  })

  // TRIALSTEPS.1 — the paid trial card's steps (funnel 'trial') are rows like
  // any other funnel's: the studio the page resolved, the page, the session,
  // the ad tags and the step's own `meta`. Nothing else a body carries is kept.
  it('TRIALSTEPS.1: a paid trial step is stored under the studio the page resolved, with only the columns every funnel row has', async () => {
    m.resolve.mockResolvedValueOnce({ ...pageOk(), pageId: 'page-trial', locationId: 'loc-hatch', publicPath: 'hatch-street' })
    const r = await POST(req({
      page: 'trial', studio: 'hatch-street', funnel: 'trial', step: 'checkout_view', session_id: 'sess-12345678',
      ad_provider: 'meta', ad_external_id: '120000000000000001', utm_campaign: 'reset', utm_content: 'reset-video-1', utm_term: 'broad',
      meta: { studio: 'hatch', utm_source: 'ig', utm_medium: 'paid' },
      first_name: 'Sam', email: 'sam@example.test', phone: '0871234567', purchase_id: 'p-1',
    }))
    expect(await r.json()).toEqual({ success: true })
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ page: 'trial', studio: 'hatch-street', requireEnabled: false }))
    expect(m.inserted).toHaveBeenCalledTimes(1)
    const [table, row] = m.inserted.mock.calls[0]
    expect(table).toBe('funnel_events')
    expect(row).toEqual({
      location_id: 'loc-hatch', page_id: 'page-trial', session_id: 'sess-12345678', funnel: 'trial', step: 'checkout_view',
      ad_provider: 'meta', ad_external_id: '120000000000000001', utm_campaign: 'reset', utm_content: 'reset-video-1', utm_term: 'broad',
      meta: { studio: 'hatch', utm_source: 'ig', utm_medium: 'paid' },
    })
    // The caller's address keys the limiter and is never written to the row.
    expect(JSON.stringify(row)).not.toContain('1.2.3.4')
  })

  it('TRIALSTEPS.1: a trial page step that names no studio is ignored (a row belongs to a studio)', async () => {
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'studio_required' })
    const r = await POST(req({ page: 'trial', funnel: 'trial', step: 'view', session_id: 'sess-12345678' }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: true, data: { ignored: true } })
    expect(m.inserted).not.toHaveBeenCalled()
  })

  it('no page: an unknown studio page or a failed read is ignored, never an error', async () => {
    for (const reason of ['not_found', 'unreadable']) {
      m.resolve.mockResolvedValueOnce({ ok: false, reason })
      const r = await POST(req({ ...EVENT, location_path: 'galway' }))
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ success: true, data: { ignored: true } })
    }
    expect(m.inserted).not.toHaveBeenCalled()
  })
})

// STEPPEOPLE.1: an ad's page is checked by opening it in a real browser, from
// Meta's own network and from servers at Amazon in Oregon. Those loads post
// their steps like anyone's, and each was being counted as a visit. A step
// from either network is not stored. The addresses below are any address
// inside a listed block, never one that was seen.
describe("POST /api/public/funnel-event: a step from a server network is not a person's (STEPPEOPLE.1)", () => {
  const TRIAL_VIEW = {
    page: 'trial', studio: 'stillorgan', funnel: 'trial', step: 'view', session_id: 'sess-12345678',
    ad_provider: 'meta', ad_external_id: '120000000000000001', utm_content: 'new-ad',
  }
  const trialPage = () => ({ ...pageOk(), pageId: 'page-trial', page: { id: 'page-trial', slug: 'trial' } })

  it("a trial page view from Meta's own network is not stored, and the browser is answered as for any other ignored step", async () => {
    m.ip = '173.252.64.1'
    m.resolve.mockResolvedValueOnce(trialPage())
    const r = await POST(req(TRIAL_VIEW))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: true, data: { ignored: true } })
    expect(m.inserted).not.toHaveBeenCalled()
  })

  it("a step from Amazon's Oregon servers is not stored either, on the path the older funnels post by", async () => {
    m.ip = '44.244.0.1'
    m.resolve.mockResolvedValueOnce(pageOk())
    const r = await POST(req({ ...EVENT, location_path: 'stillorgan' }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: true, data: { ignored: true } })
    expect(m.inserted).not.toHaveBeenCalled()
  })

  it("the step is left out after the caller's budget is counted, not instead of it", async () => {
    m.ip = '173.252.64.1'
    m.resolve.mockResolvedValueOnce(trialPage())
    await POST(req(TRIAL_VIEW))
    expect(m.rateLimit).toHaveBeenCalledWith(expect.anything(), 'funnelevt:stillorgan:173.252.64.1', { max: 60, windowMs: 600_000 })
    m.resolve.mockResolvedValueOnce(trialPage())
    m.rateLimit.mockResolvedValueOnce({ allowed: false })
    expect((await POST(req(TRIAL_VIEW))).status).toBe(429)
    expect(m.inserted).not.toHaveBeenCalled()
  })

  it('writes one line for each row it leaves out: the network, the funnel, the step and what the browser called itself, never its address', async () => {
    m.ip = '173.252.64.1'
    m.resolve.mockResolvedValueOnce(trialPage())
    await POST(req(TRIAL_VIEW, { 'User-Agent': 'ExampleReviewBrowser/1.0' }))
    // A post that would not have been stored anyway is not a row left out: an
    // unknown step, and a page that does not resolve on either path.
    m.resolve.mockResolvedValueOnce(trialPage())
    await POST(req({ ...TRIAL_VIEW, step: 'not-a-step' }))
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    await POST(req(TRIAL_VIEW))
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    await POST(req({ ...EVENT, location_path: 'galway' }))

    expect(m.logInfo).toHaveBeenCalledTimes(1)
    expect(m.logInfo.mock.calls[0][0]).toBe('funnel-event')
    // The rules tell staff to search the log for these words after new ads go live.
    expect(m.logInfo.mock.calls[0][1]).toBe('step from a server network not stored')
    expect(m.logInfo.mock.calls[0][2]).toEqual({ network: 'meta', funnel: 'trial', step: 'view', browser: 'ExampleReviewBrowser/1.0' })
    expect(JSON.stringify(m.logInfo.mock.calls)).not.toContain('173.252.64.1')
  })

  it('cuts a very long browser string to 200 characters, and says null when the browser named none', async () => {
    m.ip = '44.244.0.1'
    m.resolve.mockResolvedValueOnce(trialPage())
    await POST(req(TRIAL_VIEW, { 'User-Agent': 'A'.repeat(5000) }))
    m.resolve.mockResolvedValueOnce(trialPage())
    await POST(req(TRIAL_VIEW))
    expect(m.logInfo).toHaveBeenCalledTimes(2)
    expect(m.logInfo.mock.calls[0][2]).toEqual({ network: 'amazon-oregon', funnel: 'trial', step: 'view', browser: 'A'.repeat(200) })
    expect(m.logInfo.mock.calls[1][2]).toEqual({ network: 'amazon-oregon', funnel: 'trial', step: 'view', browser: null })
  })
})
