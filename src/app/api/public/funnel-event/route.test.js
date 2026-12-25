// PAGES.1 — POST /api/public/funnel-event with `page` + `studio`: the row's
// location is the page's resolved studio and it records the page. Telemetry
// never errors the client: a page that does not resolve is ignored (200).
// Without `page`, location_path names a studio page by slug (the resolver's
// legacy branch) and the row records that page.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({ rateLimit: vi.fn(), resolve: vi.fn(), inserted: vi.fn(), insertError: null }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: m.rateLimit, getClientIp: () => '1.2.3.4', rateLimitResponse: () => new Response('rate', { status: 429 }) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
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
const req = (body) => new Request('http://x/api/public/funnel-event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const pageOk = () => ({ ok: true, pageId: 'page-50', page: { id: 'page-50', slug: '50plus' }, studioRow: {}, locationId: 'loc-s', publicPath: 'stillorgan', blocks: [], attribution: {} })

beforeEach(() => {
  vi.clearAllMocks()
  m.insertError = null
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
