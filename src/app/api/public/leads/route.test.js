// PAGES.1 — POST /api/public/leads with `page` + `studio`: the studio, the
// tag and the lead source come from the page's studio row (its lead_form
// block's own tag / lead_source when it sets them, else the row's
// attribution), never the body. Without `page`, public_path names a studio
// page by slug (the resolver's legacy branch) and its lead_form block decides.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({
  rateLimit: vi.fn(), contact: vi.fn(), offerConsent: vi.fn(), stamp: vi.fn(), tag: vi.fn(), deal: vi.fn(), capi: vi.fn(), consent: vi.fn(),
  resolve: vi.fn(), ipLog: vi.fn(),
}))
// IPLOG.1 — the address the person used goes on their contact's IP log.
vi.mock('@/lib/contact-ip-log', () => ({
  recordContactIp: m.ipLog,
  requestAddress: () => ({ ip: '203.0.113.7', userAgent: 'UA/1' }),
}))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: m.rateLimit, getClientIp: () => '1.2.3.4', rateLimitResponse: () => new Response('rate', { status: 429 }) }))
// EMBEDFORM.1 — the route reads whether THIS call created the contact.
vi.mock('@/lib/race-contact-linking', () => ({
  findOrCreateRaceContactWithOutcome: async (args) => {
    const r = await m.contact(args)
    return r && typeof r === 'object' ? r : { contactId: r, created: false }
  },
}))
vi.mock('@/lib/offer-form-consent', () => ({ applyOfferFormConsent: m.offerConsent }))
vi.mock('@/lib/lead-source-stamp', () => ({ stampLeadSource: m.stamp }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTag: m.tag }))
vi.mock('@/lib/waitlist-entry', () => ({ placeWaitlistEntry: m.deal }))
vi.mock('@/lib/meta-capi', () => ({ sendWebsiteConversion: m.capi }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: m.consent }))
vi.mock('@/lib/automations/glofox-lead-provisioning', () => ({ maybeProvisionLeadInGlofox: vi.fn() }))
vi.mock('@/lib/sequences/triggers', () => ({ triggerSequencesForContactCreated: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/landing-pages', async (orig) => {
  const actual = await orig()
  return { ...actual, resolvePublicPageRequest: vi.fn((db, args) => m.resolve(db, args)) }
})
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: () => {
      const q = {
        select: () => q, eq: () => q, is: () => q, update: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok, no) => Promise.resolve({ data: null, error: null }).then(ok, no),
      }
      return q
    },
  }),
}))

import { POST } from './route'
import { resolvePublicPageRequest } from '@/lib/landing-pages'

const BODY = { first_name: 'Ann', email: 'Ann@Example.com', phone: '0871234567', consent: true }
const req = (body) => new Request('http://x/api/public/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const pageOk = (blocks = [], extra = {}) => ({
  ok: true, pageId: 'page-1', page: { id: 'page-1', slug: 'founders', offer_type: 'none' }, studioRow: {},
  locationId: 'loc-h', publicPath: 'hatch-street', blocks,
  attribution: { tag: 'hatch-street-founders', lead_source: 'meta_founders' }, ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.rateLimit.mockResolvedValue({ allowed: true })
  m.contact.mockResolvedValue('c1')
  m.stamp.mockResolvedValue({})
  m.tag.mockResolvedValue({ alreadyPresent: false })
})

describe('POST /api/public/leads — page (PAGES.1)', () => {
  it('page+studio sets tag/lead_source from the row\'s attribution; the body cannot set them', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    const r = await POST(req({ ...BODY, page: 'founders', studio: 'hatch-street', public_path: 'stillorgan', campaign: 'anything', tag: 'evil', lead_source: 'evil' }))
    expect(r.status).toBe(200)
    expect(resolvePublicPageRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ page: 'founders', studio: 'hatch-street' }))
    expect(m.rateLimit).toHaveBeenCalledWith(expect.anything(), 'lead:hatch-street:1.2.3.4', expect.anything())
    expect(m.contact).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'loc-h' }))
    expect(m.stamp).toHaveBeenCalledWith(expect.anything(), { contactId: 'c1', locationId: 'loc-h', leadSource: 'meta_founders' })
    expect(m.tag).toHaveBeenCalledWith(expect.anything(), { contactId: 'c1', locationId: 'loc-h', tag: 'hatch-street-founders' })
    expect(m.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventSourceUrl: 'https://www.un1tdublin.com/founders' }))
  })

  it("the page's lead_form block's own tag and lead source win", async () => {
    m.resolve.mockResolvedValueOnce(pageOk([{ type: 'lead_form', tag: 'form-tag', lead_source: ' ' }], { attribution: { tag: 'a', lead_source: 'b', event_source_url: 'https://x.example/f' } }))
    expect((await POST(req({ ...BODY, page: 'founders' }))).status).toBe(200)
    expect(m.tag).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tag: 'form-tag' }))
    expect(m.stamp).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ leadSource: 'b' }))
    expect(m.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventSourceUrl: 'https://x.example/f' }))
  })

  it("a studio page lead with a blank tag keeps leadConfigFromBlocks' defaults (spec §9)", async () => {
    // A studio page's attribution carries only the row's own values; this row has none.
    const studioPage = { id: 'page-s', slug: 'hatch-street', kind: 'studio', offer_type: 'paid_trial' }
    m.resolve.mockResolvedValueOnce(pageOk([{ type: 'lead_form', tag: '  ', lead_source: '' }], { page: studioPage, attribution: {} }))
    expect((await POST(req({ ...BODY, page: 'hatch-street' }))).status).toBe(200)
    expect(m.tag).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tag: 'hatch-founding-member' }))
    expect(m.stamp).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ leadSource: 'hatch_launch' }))
    expect(m.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventSourceUrl: 'https://www.un1tdublin.com/hatch-street' }))
    // The lead_form block's own values still win on a studio page.
    m.resolve.mockResolvedValueOnce(pageOk([{ type: 'lead_form', tag: 'still-tag', lead_source: 'still-src' }], { page: { ...studioPage, slug: 'stillorgan' }, attribution: {} }))
    await POST(req({ ...BODY, page: 'stillorgan' }))
    expect(m.tag).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tag: 'still-tag' }))
    expect(m.stamp).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ leadSource: 'still-src' }))
  })

  it('refusals: not_found 404, studio_required 400, unreadable 503, before any capture', async () => {
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    let r = await POST(req({ ...BODY, page: 'founders', studio: 'galway' }))
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ success: false, error: 'not_found' })
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'studio_required' })
    expect((await POST(req({ ...BODY, page: 'founders' }))).status).toBe(400)
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'unreadable' })
    expect((await POST(req({ ...BODY, page: 'founders' }))).status).toBe(503)
    expect(m.contact).not.toHaveBeenCalled()
    expect(m.rateLimit).toHaveBeenCalledWith(expect.anything(), 'lead:unresolved:1.2.3.4', expect.anything())
  })

  it('content-block route: a switched-off offer row never refuses a lead, on either branch (requireEnabled: false)', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    await POST(req({ ...BODY, page: 'founders', studio: 'hatch-street' }))
    expect(resolvePublicPageRequest).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ page: 'founders', requireEnabled: false }))
    m.resolve.mockResolvedValueOnce(pageOk([], { locationId: 'loc-s', publicPath: 'stillorgan' }))
    await POST(req({ ...BODY, public_path: 'stillorgan' }))
    expect(resolvePublicPageRequest).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ legacyPath: 'stillorgan', requireEnabled: false }))
  })

  it('no page: public_path names a studio page by slug; its lead_form block carries the tag and lead source', async () => {
    m.resolve.mockResolvedValueOnce(pageOk([{ type: 'lead_form', tag: 'still-tag', lead_source: 'still-src' }], { locationId: 'loc-s', publicPath: 'stillorgan' }))
    const r = await POST(req({ ...BODY, public_path: 'stillorgan' }))
    expect(r.status).toBe(200)
    expect(resolvePublicPageRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ legacyPath: 'stillorgan' }))
    expect(resolvePublicPageRequest.mock.calls[0][1].page).toBeUndefined()
    expect(m.rateLimit).toHaveBeenCalledWith(expect.anything(), 'lead:stillorgan:1.2.3.4', expect.anything())
    expect(m.tag).toHaveBeenCalledWith(expect.anything(), { contactId: 'c1', locationId: 'loc-s', tag: 'still-tag' })
    expect(m.stamp).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ leadSource: 'still-src' }))
    expect(m.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventSourceUrl: 'https://www.un1tdublin.com/stillorgan' }))
  })

  it('no page: a studio page with no lead_form block takes the lead defaults, and a campaign key is ignored', async () => {
    m.resolve.mockResolvedValueOnce(pageOk([], { locationId: 'loc-s', publicPath: 'stillorgan' }))
    await POST(req({ ...BODY, public_path: 'stillorgan', campaign: 'stillorgan-free-class' }))
    expect(m.tag).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tag: 'hatch-founding-member' }))
    expect(m.stamp).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ leadSource: 'hatch_launch' }))
  })

  it('no page: an unknown studio page is a 400, a failed read a 503, before any capture', async () => {
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    const none = await POST(req({ ...BODY, public_path: 'galway' }))
    expect(none.status).toBe(400)
    expect(await none.json()).toEqual({ success: false, error: 'This studio is not accepting sign-ups right now.' })
    m.resolve.mockResolvedValueOnce({ ok: false, reason: 'unreadable' })
    const failed = await POST(req({ ...BODY, public_path: 'stillorgan' }))
    expect(failed.status).toBe(503)
    expect(m.contact).not.toHaveBeenCalled()
  })

  it('legacy: a body with neither page nor public_path is a 400', async () => {
    expect((await POST(req(BODY))).status).toBe(400)
    expect(m.rateLimit).not.toHaveBeenCalled()
  })
})


describe('POST /api/public/leads — embed form (EMBEDFORM.1)', () => {
  const embedBody = (consent) => ({ first_name: 'Anne', email: 'anne@example.ie', phone: '0871234567', consent, public_path: 'stillorgan', form: 'embed' })
  const post = (b) => POST(new Request('http://localhost/api/public/leads', { method: 'POST', headers: { 'content-type': 'application/json', host: 'un1tdublin.com' }, body: JSON.stringify(b) }))

  beforeEach(() => { m.resolve.mockResolvedValue({ ...pageOk([{ type: 'lead_form', tag: 't', lead_source: 's' }]), page: { id: 'p', slug: 'stillorgan', kind: 'studio' }, attribution: {} }) })

  it('accepts an unticked box on the embed form and records the choice through the optional-box rule', async () => {
    m.contact.mockResolvedValue({ contactId: 'c1', created: true })
    m.offerConsent.mockResolvedValue({ applied: 'opt_out' })
    const res = await post(embedBody(false))
    expect(res.status).toBe(200)
    expect(m.offerConsent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ contactId: 'c1', created: true, consent: false, source: 'embed_form' }))
    expect(m.consent).not.toHaveBeenCalled()
  })

  it('passes a ticked box through as consent', async () => {
    m.contact.mockResolvedValue({ contactId: 'c1', created: false })
    m.offerConsent.mockResolvedValue({ applied: 'opt_in' })
    await post(embedBody(true))
    expect(m.offerConsent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ consent: true, created: false }))
  })

  it('still refuses an unticked box on every other form', async () => {
    const res = await post({ ...embedBody(false), form: undefined })
    expect(res.status).toBe(400)
    expect(m.contact).not.toHaveBeenCalled()
  })
})

describe('POST /api/public/leads — the IP log (IPLOG.1)', () => {
  it('records the address a captured lead used, at the form\'s studio', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    const r = await POST(req({ ...BODY, page: 'founders', studio: 'hatch-street' }))
    expect(r.status).toBe(200)
    expect(m.ipLog).toHaveBeenCalledTimes(1)
    expect(m.ipLog).toHaveBeenCalledWith(expect.anything(), {
      contactId: 'c1', locationId: 'loc-h', action: 'lead_form', ip: '203.0.113.7', userAgent: 'UA/1',
    })
  })

  it('records nothing for a submission the limiter refused', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    m.rateLimit.mockResolvedValueOnce({ allowed: false })
    const r = await POST(req({ ...BODY, page: 'founders', studio: 'hatch-street' }))
    expect(r.status).toBe(429)
    expect(m.ipLog).not.toHaveBeenCalled()
  })

  it('records nothing when the contact could not be captured', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    m.contact.mockResolvedValueOnce(null)
    const r = await POST(req({ ...BODY, page: 'founders', studio: 'hatch-street' }))
    expect(r.status).toBe(500)
    expect(m.ipLog).not.toHaveBeenCalled()
  })

  it('still answers 200 when the record itself fails', async () => {
    m.resolve.mockResolvedValueOnce(pageOk())
    m.ipLog.mockResolvedValueOnce(false)
    const r = await POST(req({ ...BODY, page: 'founders', studio: 'hatch-street' }))
    expect(r.status).toBe(200)
  })
})
