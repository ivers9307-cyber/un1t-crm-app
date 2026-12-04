// The legacy lead form (no `page`) names a studio page by `public_path`, and
// the resolver reads that path leniently (case and punctuation are dropped,
// resolveLandingPath). The limiter must count on the same reading, or every
// spelling of one studio's path is a fresh budget for the same visitor.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

let db
const m = vi.hoisted(() => ({ contact: vi.fn(), capi: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn(async () => null) }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContactWithOutcome: m.contact }))
vi.mock('@/lib/offer-form-consent', () => ({ applyOfferFormConsent: vi.fn() }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn() }))
vi.mock('@/lib/lead-source-stamp', () => ({ stampLeadSource: vi.fn() }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTag: vi.fn(async () => ({ alreadyPresent: false })) }))
vi.mock('@/lib/waitlist-entry', () => ({ placeWaitlistEntry: vi.fn() }))
vi.mock('@/lib/meta-capi', () => ({ sendWebsiteConversion: m.capi }))
vi.mock('@/lib/automations/glofox-lead-provisioning', () => ({ maybeProvisionLeadInGlofox: vi.fn() }))
vi.mock('@/lib/sequences/triggers', () => ({ triggerSequencesForContactCreated: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
// The resolver's own lenient reading of the path, with one live studio page.
vi.mock('@/lib/landing-pages', async (orig) => {
  const { resolveLandingPath } = await import('@/lib/public-landing')
  return {
    ...(await orig()),
    resolvePublicPageRequest: vi.fn(async (_db, { legacyPath }) => {
      const slug = resolveLandingPath(legacyPath)
      if (slug !== 'teststudio' && slug !== 'stillorgan') return { ok: false, reason: 'not_found' }
      return { ok: true, pageId: 'p1', page: { id: 'p1', slug }, studioRow: {}, locationId: 'a0000000-0000-4000-8000-000000000001', publicPath: slug, blocks: [], attribution: {} }
    }),
  }
})

import { POST } from './route'

let n = 0
const post = (public_path, ip = '198.51.100.7') => POST(new Request('http://localhost/api/public/leads', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
  body: JSON.stringify({ first_name: 'Test', email: `lead${++n}@example.test`, phone: '0850000000', consent: true, public_path }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  n = 0
  let made = 0
  m.contact.mockImplementation(async () => ({ contactId: `c${++made}`, created: true }))
  const buckets = new Map()
  db = createFakeDb({
    tables: { contacts: [] },
    rpc: {
      rate_limit_hit: ({ p_key, p_window_start }) => {
        const k = `${p_key}|${p_window_start}`
        buckets.set(k, (buckets.get(k) || 0) + 1)
        return buckets.get(k)
      },
    },
  })
})

describe('POST /api/public/leads: the legacy form is limited per studio, however its path is spelled', () => {
  it('a visitor who has used up a studio\'s budget is refused under every spelling of its path', async () => {
    for (let i = 0; i < 8; i++) expect((await post('teststudio')).status).toBe(200)
    expect((await post('teststudio')).status).toBe(429)

    for (const spelling of ['TestStudio', 'teststudio.', 'test_studio', ' teststudio ', 'TEST.STUDIO']) {
      expect((await post(spelling)).status, spelling).toBe(429)
    }
    expect(m.contact).toHaveBeenCalledTimes(8)
    expect(m.capi).toHaveBeenCalledTimes(8)
  })

  it('a path with nothing readable in it counts against the studio it falls back to', async () => {
    for (let i = 0; i < 8; i++) expect((await post('stillorgan')).status).toBe(200)
    for (const spelling of ['...', '___', '!!!']) {
      expect((await post(spelling)).status, spelling).toBe(429)
    }
  })

  it('another studio, and another visitor, keep their own budget', async () => {
    for (let i = 0; i < 9; i++) await post('teststudio')
    expect((await post('stillorgan')).status).toBe(200)
    expect((await post('teststudio', '203.0.113.9')).status).toBe(200)
  })
})
