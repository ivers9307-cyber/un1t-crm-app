// @vitest-environment jsdom
// PAGES.1 — the one public page route: a landing_pages row (+ its studio rows)
// renders through the layout its offer type picks; the browser only ever gets
// client-safe props; a draft, a coming-soon page, a studio page (PR1) and an
// unreadable read are 404s; a retired page redirects with the query kept.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { settledMarkup } from '../../../../../tests/_settled-markup.js'

const h = vi.hoisted(() => ({
  host: 'www.un1tdublin.com',
  user: null,
  loaded: null,
  loadThrows: null,
  loadedByOrg: null,
  product: { un1t_id: 'UN1T-PROD-1', status: 'active', type: 'one_time', price_cents: 3900, currency: 'eur', title: 'Trial' },
  reviews: [],
  studioChrome: null,
  productError: null,
  // WAYSIN.3 — the studio's corp_promos rows (promoView shape) and a read failure.
  promoRows: [],
  promoReadFails: false,
  promoReads: [],
  calls: { load: [], reviews: [], legacy: [], tables: [] },
}))

vi.mock('next/headers', () => ({ headers: async () => new Map([['host', h.host]]) }))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND') }),
  redirect: vi.fn((url) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) }),
}))
vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(async () => h.user),
  getUserLocationIds: (u) => u?.locationIds || [],
}))
vi.mock('@/lib/public-pages-edge', () => ({
  publicOrgIdForHost: vi.fn(async (host) => (host ? 'org-un1t' : 'org-un1t')),
}))

const PATHS = vi.hoisted(() => ({ 'loc-s': 'stillorgan', 'loc-h': 'hatch-street', 'loc-x': 'xtown' }))
vi.mock('@/lib/landing-pages', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    loadPageBySlug: vi.fn(async (db, args) => {
      h.calls.load.push(args)
      if (h.loadThrows) throw h.loadThrows
      if (h.loadedByOrg && args.orgId in h.loadedByOrg) return h.loadedByOrg[args.orgId]
      return h.loaded
    }),
    studioPublicPath: vi.fn(async (db, locationId) => PATHS[locationId] || null),
    locationIdForPublicPath: vi.fn(async (db, orgId, path) => Object.keys(PATHS).find((k) => PATHS[k] === path) || null),
  }
})

function makeDb() {
  const q = (table) => {
    h.calls.tables.push(table)
    const b = {
      select: () => b, eq: (c, v) => { if (table === 'google_reviews') h.calls.reviews.push([c, v]); return b },
      gte: () => b, not: () => b, order: () => b, limit: () => b, in: () => b,
      maybeSingle: async () => {
        if (table === 'un1t_products') return h.productError ? { data: null, error: h.productError } : { data: h.product, error: null }
        // studioTermsCopy: the studio page's chrome (chrome.un1t_terms).
        if (table === 'landing_pages') return { data: h.studioChrome ? { chrome: h.studioChrome } : null, error: null }
        return { data: null, error: null }
      },
      then: (resolve, reject) => Promise.resolve(table === 'google_reviews' ? { data: h.reviews, error: null } : { data: null, error: null }).then(resolve, reject),
    }
    return b
  }
  return { from: (table) => q(table) }
}
vi.mock('@/lib/supabase', () => ({ createServerClient: () => makeDb() }))
vi.mock('@/lib/corp-promos-db', async (importOriginal) => ({
  ...(await importOriginal()),
  readCorpPromo: vi.fn(async (_db, args) => {
    h.promoReads.push(args)
    if (h.promoReadFails) return { ok: false, error: 'boom' }
    return { ok: true, promo: h.promoRows.find((p) => p.locationId === args.locationId && p.key === args.key) || null }
  }),
}))
const HATCH_PROMO_ROW = { id: 'cp-h', locationId: 'loc-h', key: 'hatch-3-free', name: 'Corporate trial (Hatch Street)', platform: 'un1t_online', credits: 3, expiresInDays: 7, live: true, tag: 'hatch-corp-promo', leadSource: 'corp_promo', glofox: null }
vi.mock('@/lib/host-brand', () => ({
  resolveOrgChrome: vi.fn(async () => ({ companyName: 'UN1T', shortName: 'UN1T', studios: [], legalName: 'Champ Fitness Ltd' })),
  resolveLocationBrand: vi.fn(async ({ locationId }) => ({
    companyName: locationId === 'loc-h' ? 'UN1T Hatch Street' : 'UN1T Stillorgan',
    locationName: locationId === 'loc-h' ? 'Hatch Street' : 'Stillorgan',
    shortName: 'UN1T',
  })),
}))
vi.mock('@/lib/landing-logo', () => ({ getLandingLogo: vi.fn(async () => 'https://x/logo.png'), STILLORGAN_LANDING_LOGO: 'https://x/logo.png' }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logWarn: vi.fn() }))
vi.mock('@/lib/default-site-name', () => ({ resolveGymSiteName: vi.fn(async () => 'Host Brand') }))
vi.mock('@/fonts/poppins', () => ({ poppinsBody: { variable: 'font-var' } }))

vi.mock('@/components/landing-page/PaidTrialFunnel', () => ({ default: (props) => <div data-testid="paid">{JSON.stringify(props)}</div> }))
vi.mock('@/components/landing-page/CampaignFunnel', () => ({ default: (props) => <div data-testid="campaign">{JSON.stringify(props)}</div> }))
vi.mock('@/components/landing-page/CorpPromoFunnel', () => ({ default: (props) => <div data-testid="corp">{JSON.stringify(props)}</div> }))
vi.mock('@/components/WaitlistWidget', () => ({ default: (props) => <div data-testid="waitlist">{JSON.stringify(props)}</div> }))
vi.mock('@/components/ClassFunnel', () => ({ default: (props) => <div data-testid="classfunnel">{JSON.stringify(props)}</div> }))
vi.mock('@/components/landing-page/EditModeOverlay', () => ({ default: (props) => <div data-testid="overlay">{JSON.stringify(props)}</div> }))
vi.mock('@/components/landing-page/RevealManager', () => ({ default: () => null }))
vi.mock('@/components/VisitOriginCapture', () => ({ default: () => null }))
vi.mock('@/components/landing-page/JsonLd', () => ({ default: ({ data }) => <div data-testid="jsonld">{JSON.stringify(data)}</div> }))
vi.mock('@/components/landing-page/StudioEventsPage', () => ({ default: ({ db, ...props }) => <div data-testid="events">{JSON.stringify({ ...props, hasDb: Boolean(db) })}</div> }))
vi.mock('@/components/landing-page/StudioStatusPage', () => ({ default: ({ db, ...props }) => <div data-testid="status">{JSON.stringify({ ...props, hasDb: Boolean(db) })}</div> }))

import Page, { generateMetadata } from './page.js'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { logWarn } from '@/lib/log'
import { PageReadError } from '@/lib/landing-pages'

const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
function propsOf(html, id) {
  const m = html.match(new RegExp(`data-testid="${id}">(.*?)</div>`))
  return m ? JSON.parse(unescape(m[1])) : null
}
const render = async ({ slug, rest, sp = {} }) => settledMarkup(await Page({ params: Promise.resolve({ slug, rest }), searchParams: Promise.resolve(sp) }))
const outcome = async (args) => {
  try { await render(args); return 'rendered' } catch (e) { return e.message === 'NEXT_REDIRECT' ? `redirect ${e.url}` : e.message }
}

// Server-only values that must never reach the browser.
const SECRETS = ['elite-m', 'elite-p', 'class_keywords', 'trial_membership_id', 'trial_plan_code', 'GLOFOX-MEM-S', 'GLOFOX-PLAN-S', 'UN1T-PROD-1',
  'membership_id', 'plan_code', 'un1t_product_id', 'stillorgan-50plus', 'meta_50plus', 'trial-tag', 'SEKRET', 'writes_enabled']
const expectClientSafe = (html) => { for (const s of SECRETS) expect(html, s).not.toContain(s) }

const loc = (id, membership_source, settings = { secret_token: 'SEKRET' }) => ({ id, name: PATHS[id], membership_source, settings })
const row = (location_id, over = {}) => ({ page_id: 'p', location_id, enabled: true, sort_order: 0, offer: {}, attribution: {}, locations: loc(location_id, 'glofox'), ...over })

const FIFTY = {
  id: 'p50', organization_id: 'org-un1t', slug: '50plus', title: 'The 50+ Club', kind: 'campaign', scope: 'one',
  primary_location_id: 'loc-s', offer_type: 'one_class', publish_state: 'live', redirect_to: null,
  chrome: { tone: 'light', noindex: true, meta_title: 'The 50+ Club Trial' },
  blocks: [
    { id: 'cf', type: 'campaign_funnel', heading: 'A free trial of The 50+ Club', video_url: 'https://x/v.mp4', poster_url: 'https://x/p.jpg' },
    { id: 's1', type: 'stats', items: [{ number: '4.9', label: 'Rating' }] },
    { id: 'v1', type: 'video_testimonials', items: [{ video_url: 'https://x/a.mp4', poster_url: 'https://x/a.jpg' }] },
  ],
}
const FIFTY_STUDIOS = [row('loc-s', {
  offer: { trial_membership_id: 'elite-m', trial_plan_code: 'elite-p', class_keywords: '50+' },
  attribution: { tag: 'stillorgan-50plus', lead_source: 'meta_50plus' },
})]

const TRIAL = {
  id: 'pt', organization_id: 'org-un1t', slug: 'trial', title: '14 Day Reset', kind: 'campaign', scope: 'all',
  primary_location_id: null, offer_type: 'paid_trial', publish_state: 'live', redirect_to: null,
  chrome: { logo_url: 'https://x/trial-logo.png', noindex: true, tone: 'dark' },
  blocks: [
    { id: 'pt1', type: 'paid_trial', heading: 'Start here', cta_label: 'Start my trial' },
    { id: 's1', type: 'stats', items: [{ number: '4.9', label: 'Rating' }] },
  ],
}
const TRIAL_STUDIOS_ROWS = [
  row('loc-s', { sort_order: 0, offer: { membership_id: 'GLOFOX-MEM-S', plan_code: 'GLOFOX-PLAN-S', price_cents: 3900 }, attribution: { tag: 'trial-tag' } }),
  row('loc-h', { sort_order: 1, offer: { un1t_product_id: 'UN1T-PROD-1' }, locations: loc('loc-h', 'un1t_online', { un1t_online: { writes_enabled: true }, secret_token: 'SEKRET' }) }),
  row('loc-x', { sort_order: 2, enabled: false, offer: { membership_id: 'm-x', plan_code: 'p-x', price_cents: 3900 } }),
]

const CLASSF = {
  id: 'pcf', organization_id: 'org-un1t', slug: 'hatch-classes', title: 'Hatch classes', kind: 'campaign', scope: 'one',
  primary_location_id: 'loc-h', offer_type: 'class_funnel', publish_state: 'live', redirect_to: null, chrome: {},
  blocks: [{ id: 'cf', type: 'class_funnel', heading: 'Book your first class', subhead: 'Pick a time', cta_label: 'Book now' }],
}
const CLASSF_STUDIOS = [row('loc-h', {
  offer: { trial_membership_id: 'elite-m', trial_plan_code: 'elite-p', price_cents: 0, timetable: 'Mon 07:00 HIIT' },
  attribution: { tag: 'trial-tag', lead_source: 'meta_50plus' },
  locations: loc('loc-h', 'un1t_online'),
})]

const CORP = {
  id: 'pc', organization_id: 'org-un1t', slug: 'corp', title: 'Corporate promo', kind: 'campaign', scope: 'one',
  primary_location_id: 'loc-h', offer_type: 'promo_credits', publish_state: 'live', redirect_to: null, chrome: { noindex: true },
  blocks: [{ id: 'cp', type: 'corp_promo', heading: '3 free classes at {studio_name}' }],
}
const CORP_STUDIOS = [row('loc-h', { offer: { promo_key: 'hatch-3-free' }, locations: loc('loc-h', 'un1t_online') })]

beforeEach(() => {
  vi.clearAllMocks()
  h.host = 'www.un1tdublin.com'
  h.user = null
  h.loaded = null
  h.loadThrows = null
  h.loadedByOrg = null
  h.reviews = []
  h.studioChrome = null
  h.productError = null
  h.promoRows = [HATCH_PROMO_ROW]
  h.promoReadFails = false
  h.promoReads = []
  h.calls = { load: [], reviews: [], legacy: [], tables: [] }
})

describe('the [slug] page route', () => {
  it('a live one_class page renders CampaignHero, the funnel with client-safe copy only (no trial ids, no keywords), the expect strip and its own content blocks in light tone', async () => {
    h.loaded = { page: FIFTY, studios: FIFTY_STUDIOS }
    const html = await render({ slug: '50plus' })
    expect(h.calls.load[0]).toEqual({ orgId: 'org-un1t', slug: '50plus' })
    expect(html).toContain('A free trial of The 50+ Club')
    expect(html).toContain('https://x/v.mp4')
    expect(html).toContain('Built for where you are now') // the expect strip's default
    expect(html).toContain('4.9')
    expect(html).toMatch(/^(<link [^>]*>)?<div class="min-h-screen bg-white text-black/)
    expect(html).toMatch(/<section class="bg-lp-pale text-black[^"]*"><div class="max-w-6xl mx-auto px-6">/)
    expectClientSafe(html)
    const funnel = propsOf(html, 'campaign')
    expect(funnel).toMatchObject({ publicPath: 'stillorgan', campaign: '50plus', page: '50plus', locationName: 'UN1T Stillorgan' })
    expect(funnel.copy.heading).toBe('A free trial of The 50+ Club')
    expect(funnel.copy.trial_membership_id).toBeUndefined()
    expect(funnel.copy.class_keywords).toBeUndefined()
  })

  it('the backfilled /50plus row renders the same hero copy, video and tiles the old route did', async () => {
    // The row shape mig 792 produces for 50plus: the page half of the
    // campaign_funnel block first, then the studio's content blocks; one
    // Stillorgan studio row holding the offer and the attribution.
    h.loaded = {
      page: {
        ...FIFTY,
        chrome: { tone: 'light', noindex: true },
        blocks: [
          { id: 'cf', type: 'campaign_funnel', campaign: '50plus', heading: 'A free trial of The 50+ Club', video_url: 'https://x/v.mp4', poster_url: 'https://x/p.jpg' },
          { id: 's1', type: 'stats', items: [{ number: '4.9', label: 'Rating' }] },
          { id: 'v1', type: 'video_testimonials', items: [{ video_url: 'https://x/a.mp4', poster_url: 'https://x/a.jpg' }] },
          { id: 'r1', type: 'reviews', min_rating: 4 },
        ],
      },
      studios: FIFTY_STUDIOS,
    }
    const html = await render({ slug: '50plus' })
    expect(html).toContain('A free trial of The 50+ Club')
    expect(html).toContain('https://x/v.mp4')
    expect(html).toContain('Built for where you are now')
    expect(html).toContain('4.9') // stats tile
    expect(html).toContain('https://x/a.jpg') // video testimonial poster
    expect(html).toMatch(/^(<link [^>]*>)?<div class="min-h-screen bg-white text-black/)
    expectClientSafe(html)
    const funnel = propsOf(html, 'campaign')
    expect(funnel).toMatchObject({ publicPath: 'stillorgan', campaign: '50plus', page: '50plus' })
    expect(funnel.copy.heading).toBe('A free trial of The 50+ Club')
    expect(funnel.copy.trial_membership_id).toBeUndefined()
    expect(funnel.copy.class_keywords).toBeUndefined()
    const meta = await generateMetadata({ params: Promise.resolve({ slug: '50plus' }), searchParams: Promise.resolve({}) })
    expect(meta.robots).toEqual({ index: false, follow: false })
  })

  it('the backfilled /corp row renders the promo copy with {credits} filled from the registry, and /corp/hatch-3-free selects that promo', async () => {
    h.loaded = {
      page: { ...CORP, blocks: [{ id: 'cp', type: 'corp_promo', heading: '{credits} free classes at {studio_name}', ticks: ['{credits} coach-led classes, free'] }] },
      studios: CORP_STUDIOS,
    }
    const root = propsOf(await render({ slug: 'corp' }), 'corp')
    expect(root.promoKey).toBe('hatch-3-free')
    expect(root.copy.heading).toBe('3 free classes at Hatch Street')
    expect(root.copy.ticks).toEqual(['3 coach-led classes, free'])
    expect(root.copy.title).toBe('Exclusive Corporate Trial') // untouched fields keep the registry default
    const sub = await render({ slug: 'corp', rest: ['hatch-3-free'] })
    expect(propsOf(sub, 'corp')).toMatchObject({ promoKey: 'hatch-3-free', page: 'corp', studio: 'hatch-street' })
    expect(propsOf(sub, 'corp').copy.heading).toBe('3 free classes at Hatch Street')
    expectClientSafe(sub)
  })

  it('a live paid_trial all-studios page with no ?studio renders the picker over enabled rows only; ?studio=hatch preselects Hatch; ?studio=<disabled> falls back to the picker', async () => {
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    const html = await render({ slug: 'trial' })
    const paid = propsOf(html, 'paid')
    expect(paid.studios.map((s) => s.key)).toEqual(['stillorgan', 'hatch'])
    expect(paid.studios.map((s) => s.sellable)).toEqual([true, true])
    expect(paid.studios[0]).toMatchObject({ priceCents: 3900, label: 'UN1T Stillorgan' })
    expect(paid.initialStudio).toBeNull()
    expect(paid.returnPath).toBe('/trial')
    expect(paid.page).toBe('trial')
    expect(paid.studios.map((s) => s.publicPath)).toEqual(['stillorgan', 'hatch-street'])
    expect(paid.hatchTerms).toMatchObject({ required: true, terms_url: '/legal/un1t/hatch-street/terms' })
    expect(html).toContain('https://x/trial-logo.png')
    expect(html).toContain('4.9')
    expect(html).not.toContain('xtown')
    expectClientSafe(html)

    const hatch = propsOf(await render({ slug: 'trial', sp: { studio: 'hatch' } }), 'paid')
    expect(hatch.initialStudio).toBe('hatch')
    const hatchPath = propsOf(await render({ slug: 'trial', sp: { studio: 'hatch-street' } }), 'paid')
    expect(hatchPath.initialStudio).toBe('hatch')

    const disabled = propsOf(await render({ slug: 'trial', sp: { studio: 'xtown' } }), 'paid')
    expect(disabled.initialStudio).toBeNull()
    expect(disabled.studios.map((s) => s.key)).toEqual(['stillorgan', 'hatch'])
  })

  it('the un1t.online terms tick keeps the studio\'s own wording, now from its studio page\'s chrome.un1t_terms (nothing visible changes)', async () => {
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    h.studioChrome = { un1t_terms: { terms_label: 'CUSTOM {studio_name} {terms}', terms_link_label: 'the rules' } }
    const paid = propsOf(await render({ slug: 'trial' }), 'paid')
    expect(paid.hatchTerms).toMatchObject({ label: 'CUSTOM Hatch Street {terms}', terms_link_label: 'the rules', terms_url: '/legal/un1t/hatch-street/terms' })
    h.loaded = { page: CORP, studios: CORP_STUDIOS }
    const corp = propsOf(await render({ slug: 'corp' }), 'corp')
    expect(corp.terms).toMatchObject({ label: 'CUSTOM Hatch Street {terms}', terms_link_label: 'the rules' })
    expect(h.calls.tables).not.toContain('landing_page_settings')
  })

  it('a checkout return carries the purchase and the cancel flag to the card', async () => {
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const paid = propsOf(await render({ slug: 'trial', sp: { purchase: id, studio: 'hatch', cancelled: '1' } }), 'paid')
    expect(paid).toMatchObject({ resumePurchaseId: id, cancelled: true, initialStudio: 'hatch' })
  })

  it('a draft page 404s; a retired page redirects with the query kept; coming_soon 404s', async () => {
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    expect(await outcome({ slug: '50plus' })).toBe('NEXT_NOT_FOUND')
    h.loaded = { page: { ...FIFTY, publish_state: 'coming_soon' }, studios: FIFTY_STUDIOS }
    expect(await outcome({ slug: '50plus' })).toBe('NEXT_NOT_FOUND')
    h.loaded = { page: { ...FIFTY, slug: 'start', offer_type: 'none', blocks: [], publish_state: 'retired', redirect_to: '/trial?studio=stillorgan' }, studios: [] }
    expect(await outcome({ slug: 'start', rest: ['hatch-street'], sp: { utm_campaign: 'x' } })).toBe('redirect /trial?studio=hatch-street&utm_campaign=x')
    expect(redirect).toHaveBeenCalledWith('/trial?studio=hatch-street&utm_campaign=x')
    // /start/hatch (the old alias) and an incoming ?studio= the target sets: one studio, the path's.
    expect(await outcome({ slug: 'start', rest: ['hatch'], sp: { studio: 'stillorgan', fbclid: 'f' } })).toBe('redirect /trial?studio=hatch-street&fbclid=f')
    expect(await outcome({ slug: 'start', rest: [], sp: { studio: 'hatch' } })).toBe('redirect /trial?studio=stillorgan')
    // A retired page with nowhere to go is a 404, never a 500.
    h.loaded = { page: { ...FIFTY, publish_state: 'retired', redirect_to: null }, studios: [] }
    expect(await outcome({ slug: '50plus' })).toBe('NEXT_NOT_FOUND')
    h.loaded = null
    expect(await outcome({ slug: 'nothing-here' })).toBe('NEXT_NOT_FOUND')
  })

  it('an unreadable landing_pages read renders nothing but still never throws: notFound()', async () => {
    h.loadThrows = new PageReadError('Could not read the page', { message: 'boom' })
    expect(await outcome({ slug: 'trial' })).toBe('NEXT_NOT_FOUND')
    expect(notFound).toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalledWith('public-page', expect.any(String), expect.objectContaining({ slug: 'trial' }))
    h.loadThrows = new Error('network')
    expect(await outcome({ slug: 'trial' })).toBe('NEXT_NOT_FOUND')
    // Metadata on the same failure is the defaults, not a throw.
    await expect(generateMetadata({ params: Promise.resolve({ slug: 'trial' }), searchParams: Promise.resolve({}) })).resolves.toEqual({})
  })

  it('a page switched on at no studio 404s (a disabled studio is never offered); a content-only page needs none', async () => {
    h.loaded = { page: FIFTY, studios: [{ ...FIFTY_STUDIOS[0], enabled: false }] }
    expect(await outcome({ slug: '50plus' })).toBe('NEXT_NOT_FOUND')
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS.map((r) => ({ ...r, enabled: false })) }
    expect(await outcome({ slug: 'trial' })).toBe('NEXT_NOT_FOUND')
    h.loaded = { page: { ...TRIAL, slug: 'january', offer_type: 'none', blocks: [{ id: 's1', type: 'stats', items: [{ number: '7', label: 'Days' }] }] }, studios: [] }
    const html = await render({ slug: 'january' })
    expect(html).toContain('Days')
    expect(html).not.toContain('data-testid="paid"')
  })

  it('a class_funnel page hands ClassFunnel named words only, posting against the studio\'s own path', async () => {
    h.loaded = { page: CLASSF, studios: CLASSF_STUDIOS }
    const html = await render({ slug: 'hatch-classes' })
    const props = propsOf(html, 'classfunnel')
    const ALLOWED = ['classDoneBody', 'classDoneTitle', 'consentLabel', 'consultDoneBody', 'consultDoneTitle', 'consultSlug', 'heading', 'locationName', 'page', 'publicPath', 'subhead']
    for (const k of Object.keys(props)) expect(ALLOWED, k).toContain(k)
    expect(html).not.toContain('Mon 07:00 HIIT') // the studio's typed timetable stays on the server
    expect(props).toMatchObject({ publicPath: 'hatch-street', page: 'hatch-classes', locationName: 'Hatch Street', heading: 'Book your first class', subhead: 'Pick a time', consultSlug: '' })
    expect(html).toContain('href="#start"')
    expectClientSafe(html)
  })

  it('a class_funnel or one_class page whose studio has no public path is not for sale: 404 (never Stillorgan, never ?path=null); edit mode still previews', async () => {
    h.loaded = { page: { ...CLASSF, primary_location_id: 'loc-z' }, studios: [{ ...CLASSF_STUDIOS[0], location_id: 'loc-z' }] }
    expect(await outcome({ slug: 'hatch-classes' })).toBe('NEXT_NOT_FOUND')
    h.loaded = { page: { ...FIFTY, primary_location_id: 'loc-z' }, studios: [{ ...FIFTY_STUDIOS[0], location_id: 'loc-z' }] }
    expect(await outcome({ slug: '50plus' })).toBe('NEXT_NOT_FOUND')
    expect(logWarn).toHaveBeenCalledWith('public-page', expect.stringContaining('no public path'), expect.objectContaining({ locationId: 'loc-z' }))
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    const html = await render({ slug: '50plus', sp: { edit: '1' } })
    expect(html).toContain('data-testid="overlay"')
    expect(html).not.toContain('data-testid="campaign"')
    // No live card that would book at a fallback studio: a notice instead.
    expect(propsOf(html, 'overlay').offerLayout.offer.props.children).toContain('no public path yet')
    expect(propsOf(html, 'overlay').offerLayout.offerProps ?? null).toBeNull()
  })

  it('anything under a slug that the page does not serve 404s', async () => {
    h.loaded = { page: FIFTY, studios: FIFTY_STUDIOS }
    expect(await outcome({ slug: '50plus', rest: ['x'] })).toBe('NEXT_NOT_FOUND')
  })

  it('a promo_credits page sells the sub-path promo, else the row\'s; an unknown promo is not available', async () => {
    h.loaded = { page: CORP, studios: CORP_STUDIOS }
    const root = propsOf(await render({ slug: 'corp' }), 'corp')
    expect(root.promoKey).toBe('hatch-3-free')
    expect(root).toMatchObject({ page: 'corp', studio: 'hatch-street' })
    expect(root.copy.heading).toBe('3 free classes at Hatch Street')
    expect(root.terms).toMatchObject({ required: true, terms_url: '/legal/un1t/hatch-street/terms' })
    const sub = propsOf(await render({ slug: 'corp', rest: ['hatch-3-free'] }), 'corp')
    expect(sub.promoKey).toBe('hatch-3-free')
    const unknown = propsOf(await render({ slug: 'corp', rest: ['nope'] }), 'corp')
    expect(unknown.promoKey).toBeNull()
    expect(unknown.copy.unavailable_text).toBe('This offer is not available right now.')
    // The page offers only its row's promo: a sub-path naming another key,
    // even a live one in the registry, is not available (the claim refuses it).
    h.loaded = { page: CORP, studios: [row('loc-h', { offer: { promo_key: 'acme-5-free' }, locations: loc('loc-h', 'un1t_online') })] }
    const other = propsOf(await render({ slug: 'corp', rest: ['hatch-3-free'] }), 'corp')
    expect(other.promoKey).toBeNull()
    expect(other.copy.unavailable_text).toBe('This offer is not available right now.')
  })

  it('WAYSIN.3: the promo is read at the page studio; switched off or held by another studio is not available; a failed read is the try-again card, never a 404', async () => {
    h.loaded = { page: CORP, studios: CORP_STUDIOS }
    await render({ slug: 'corp' })
    expect(h.promoReads).toContainEqual({ locationId: 'loc-h', key: 'hatch-3-free' })
    // An edited row's credits fill the words.
    h.promoRows = [{ ...HATCH_PROMO_ROW, credits: 5 }]
    h.loaded = { page: { ...CORP, blocks: [{ id: 'cp', type: 'corp_promo', heading: '{credits} free classes' }] }, studios: CORP_STUDIOS }
    expect(propsOf(await render({ slug: 'corp' }), 'corp').copy.heading).toBe('5 free classes')
    h.loaded = { page: CORP, studios: CORP_STUDIOS }
    h.promoRows = [{ ...HATCH_PROMO_ROW, live: false }]
    const off = propsOf(await render({ slug: 'corp' }), 'corp')
    expect([off.promoKey, off.copy.unavailable_text]).toEqual([null, 'This offer is not available right now.'])
    h.promoRows = [{ ...HATCH_PROMO_ROW, locationId: 'loc-s' }]
    expect(propsOf(await render({ slug: 'corp' }), 'corp').promoKey).toBeNull()
    h.promoRows = [HATCH_PROMO_ROW]
    h.promoReadFails = true
    expect(await outcome({ slug: 'corp' })).not.toBe('NEXT_NOT_FOUND')
    const failed = propsOf(await render({ slug: 'corp' }), 'corp')
    expect(failed.promoKey).toBeNull()
    expect(failed.terms).toBeNull()
    expect(failed.copy.unavailable_text).toBe("We couldn't load this offer just now. Please try again in a minute.")
    expect(vi.mocked(logWarn)).toHaveBeenCalledWith('public-page', expect.stringContaining('corp promo unreadable'), expect.objectContaining({ locationId: 'loc-h' }))
  })

  it('reads reviews for the resolved studio when the page has a reviews block', async () => {
    h.loaded = { page: { ...FIFTY, blocks: [...FIFTY.blocks, { id: 'r1', type: 'reviews', min_rating: 4 }] }, studios: FIFTY_STUDIOS }
    await render({ slug: '50plus' })
    expect(h.calls.reviews).toContainEqual(['location_id', 'loc-s'])
  })

  it('?edit=1 mounts EditModeOverlay with the merged blocks', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-other' } }
    h.loaded = { page: { ...FIFTY, organization_id: 'org-other', publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    const html = await render({ slug: '50plus', sp: { edit: '1' } })
    expect(h.calls.load[0]).toEqual({ orgId: 'org-other', slug: '50plus' })
    const overlay = propsOf(html, 'overlay')
    expect(overlay.initialBlocks.map((b) => b.id)).toEqual(['cf', 's1', 'v1'])
    expect(overlay.initialBlocks[0]).toMatchObject({ type: 'campaign_funnel', campaign: '50plus' })
    // EDITGATE.1 parity: the studio half (ids, plan codes, keywords, attribution) is withheld.
    expect(overlay.initialBlocks[0]).not.toHaveProperty('class_keywords')
    expectClientSafe(html)
    expect(overlay.initialLogoUrl).toBe('https://x/logo.png')
    expect(overlay.footer).toMatchObject({ brand: 'UN1T', legalName: 'Champ Fitness Ltd' })
  })

  it('edit mode on a one_class page passes offerLayout with the hero copy and the offer block id', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    const html = await render({ slug: '50plus', sp: { edit: '1' } })
    const overlay = propsOf(html, 'overlay')
    expect(overlay.offerLayout).toMatchObject({
      kind: 'one_class',
      offerBlockId: 'cf',
      cta: { href: '#book', label: 'Book a free class' },
      hero: { videoUrl: 'https://x/v.mp4', posterUrl: 'https://x/p.jpg', soundLabel: 'Tap for sound', heading: 'A free trial of The 50+ Club', eyebrow: 'The 50+ Club · Stillorgan' },
      expect: { eyebrow: 'What to expect', heading: 'Built for where you are now' },
    })
    expect(overlay.offerLayout.expect.cards).toHaveLength(3)
    // The live booking card, built exactly as the public page builds it.
    expect(overlay.offerLayout.offer.props).toMatchObject({ publicPath: 'stillorgan', campaign: '50plus', page: '50plus', locationName: 'UN1T Stillorgan' })
    expect(overlay.offerLayout.offer.props.copy.heading).toBe('A free trial of The 50+ Club')
    expect(overlay.offerLayout.offer.props.copy).not.toHaveProperty('class_keywords')
    // FUNNELPREVIEW.1 — the card's props also travel as plain data: the
    // preview rebuilds the card from them (an element with shared props
    // reaches the browser as a lazy reference it cannot clone), and they hold
    // no more than the card already had.
    expect(overlay.offerLayout.offerProps).toEqual(overlay.offerLayout.offer.props)
    expect(overlay.offerLayout.offerProps.copy.reassurance).toBe('Free · no card needed · 60 minutes')
    // The trial card hand-off is the legacy overlay's; a page passes its layout instead.
    expect(overlay.trialPreview ?? null).toBeNull()
    expectClientSafe(html)
  })

  it('edit mode on a paid_trial page renders the trial card as preview', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    // Choose on page: no ?studio=, the picker over every enabled studio.
    const picker = propsOf(await render({ slug: 'trial', sp: { edit: '1' } }), 'overlay')
    // CLASSFIRST.1 — the one_class layout: the hero reads the block's words, the page's hero photo is the poster, the strip has its defaults.
    expect(picker.offerLayout).toMatchObject({ kind: 'one_class', anchor: 'trial', offerBlockId: 'pt1', cta: { href: '#trial', label: 'Start my trial' }, hero: { heading: 'Start here', videoUrl: null }, expect: { eyebrow: 'What to expect' } })
    expect(picker.offerLayout.expect.cards).toHaveLength(3)
    expect(picker.offerLayout.offer.props).toMatchObject({ preview: true, initialStudio: null, resumePurchaseId: null, cancelled: false, returnPath: '/trial', page: 'trial' })
    expect(picker.offerLayout.offer.props.studios.map((s) => s.publicPath)).toEqual(['stillorgan', 'hatch-street'])
    expect(picker.offerLayout.offerProps).toEqual(picker.offerLayout.offer.props)
    // A previewed studio: its card, still disabled.
    const html = await render({ slug: 'trial', sp: { edit: '1', studio: 'hatch-street', purchase: 'abc' } })
    const one = propsOf(html, 'overlay')
    expect(one.offerLayout.offer.props).toMatchObject({ preview: true, initialStudio: 'hatch', resumePurchaseId: null })
    expectClientSafe(html)
  })

  it('TRIALTOP.1: the trial hero carries the price and the button to the card; the 50+ hero neither', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    const { hero } = propsOf(await render({ slug: 'trial', sp: { edit: '1' } }), 'overlay').offerLayout
    expect(hero.offerLine).toMatch(/^€\d+(\.\d\d)? for \d+ days$/)
    expect(hero.cta).toEqual({ href: '#trial', label: 'Start my trial' })
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    const fifty = propsOf(await render({ slug: '50plus', sp: { edit: '1' } }), 'overlay').offerLayout.hero
    expect(fifty.offerLine ?? null).toBeNull()
    expect(fifty.cta ?? null).toBeNull()
  })

  it('TRIALTOP.1: a buyer back from a checkout is not asked to start again', async () => {
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    expect(await render({ slug: 'trial', sp: { studio: 'stillorgan' } })).toContain('data-hero-cta')
    expect(await render({ slug: 'trial', sp: { studio: 'stillorgan', purchase: '11111111-1111-1111-1111-111111111111' } })).not.toContain('data-hero-cta')
  })

  it('a signed-in user who may not view the page gets no overlay: a draft 404s, a live page is the public render with nothing secret', async () => {
    h.user = { id: 'u2', isMaster: false, role: 'staff', activeOrganization: { id: 'org-un1t' }, locationIds: ['loc-h'] }
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    expect(await outcome({ slug: '50plus', sp: { edit: '1' } })).toBe('NEXT_NOT_FOUND')
    h.loaded = { page: FIFTY, studios: FIFTY_STUDIOS }
    const html = await render({ slug: '50plus', sp: { edit: '1' } })
    expect(html).not.toContain('data-testid="overlay"')
    expect(html).toContain('data-testid="campaign"')
    expectClientSafe(html)
  })

  it('a signed-in user of another org with ?edit=1 sees the host\'s live page as a visitor (no overlay)', async () => {
    h.user = { id: 'u3', isMaster: false, role: 'staff', activeOrganization: { id: 'org-other' }, locationIds: [] }
    h.loadedByOrg = { 'org-other': null, 'org-un1t': { page: FIFTY, studios: FIFTY_STUDIOS } }
    const html = await render({ slug: '50plus', sp: { edit: '1' } })
    expect(h.calls.load).toEqual([
      { orgId: 'org-other', slug: '50plus' },
      { orgId: 'org-un1t', slug: '50plus' },
    ])
    expect(html).not.toContain('data-testid="overlay"')
    expect(html).toContain('data-testid="campaign"')
    expectClientSafe(html)
  })

  it('a signed-in user of another org whose own org has no such page and the host has none either still gets a 404', async () => {
    h.user = { id: 'u3', isMaster: false, role: 'staff', activeOrganization: { id: 'org-other' }, locationIds: [] }
    h.loadedByOrg = { 'org-other': null, 'org-un1t': null }
    expect(await outcome({ slug: '50plus', sp: { edit: '1' } })).toBe('NEXT_NOT_FOUND')
  })

  it('a signed-in editor of the page\'s org still gets the overlay (one read, no fallback)', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    const html = await render({ slug: '50plus', sp: { edit: '1' } })
    expect(html).toContain('data-testid="overlay"')
    expect(h.calls.load).toEqual([{ orgId: 'org-un1t', slug: '50plus' }])
  })

  it('an anonymous ?edit=1 is an ordinary visit: the host\'s organisation, and a draft 404s', async () => {
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    expect(await outcome({ slug: '50plus', sp: { edit: '1' } })).toBe('NEXT_NOT_FOUND')
    expect(h.calls.load[0]).toEqual({ orgId: 'org-un1t', slug: '50plus' })
  })

  it('a meta_title that already carries the brand is not suffixed twice', async () => {
    h.loaded = { page: { ...FIFTY, chrome: { meta_title: 'The 50+ Club | UN1T' } }, studios: FIFTY_STUDIOS }
    const meta = await generateMetadata({ params: Promise.resolve({ slug: '50plus' }), searchParams: Promise.resolve({}) })
    expect(meta.title).toBe('The 50+ Club | UN1T')
    h.loaded = { page: { ...FIFTY, chrome: { meta_title: '  The 50+ Club | un1t  ' } }, studios: FIFTY_STUDIOS }
    const loose = await generateMetadata({ params: Promise.resolve({ slug: '50plus' }), searchParams: Promise.resolve({}) })
    expect(loose.title).toBe('The 50+ Club | un1t')
  })

  it('metadata: the meta title, else the page title, then the brand; noindex follows the chrome', async () => {
    h.loaded = { page: FIFTY, studios: FIFTY_STUDIOS }
    const meta = await generateMetadata({ params: Promise.resolve({ slug: '50plus' }), searchParams: Promise.resolve({}) })
    expect(meta).toMatchObject({ title: 'The 50+ Club Trial | UN1T', robots: { index: false, follow: false } })
    h.loaded = { page: { ...TRIAL, chrome: { meta_description: 'Pay once.' } }, studios: TRIAL_STUDIOS_ROWS }
    const indexed = await generateMetadata({ params: Promise.resolve({ slug: 'trial' }), searchParams: Promise.resolve({}) })
    expect(indexed).toMatchObject({ title: '14 Day Reset | UN1T', description: 'Pay once.', robots: { index: true, follow: true } })
    expect(indexed.title).not.toContain('—')
    h.loaded = { page: { ...TRIAL, publish_state: 'draft' }, studios: [] }
    expect(await generateMetadata({ params: Promise.resolve({ slug: 'trial' }), searchParams: Promise.resolve({}) })).toEqual({})
  })
})

// ── PAGES.1 PR3 — the studio pages (/stillorgan, /hatch-street) ──────────────
// What /welcome/[location] (+ /events, /status) rendered, from the studio page
// row and its one studio row: TRIALFIRST's card in the first hero, pageCtas,
// the Events link, JSON-LD, and the same metadata strings.
const studioLoc = (id, name, membership_source, settings = { secret_token: 'SEKRET' }) => ({ id, name, membership_source, timezone: 'Europe/Dublin', settings })
const STILL = {
  id: 'ps', organization_id: 'org-un1t', slug: 'stillorgan', title: 'Stillorgan', kind: 'studio', scope: 'one',
  primary_location_id: 'loc-s', offer_type: 'paid_trial', publish_state: 'live', redirect_to: null,
  chrome: { logo_url: 'https://x/still-logo.png', un1t_terms: {} },
  blocks: [
    { id: 'h', type: 'hero', headline: 'Hi', subtext: 'Train with us', image_url: 'https://x/hero.jpg' },
    { id: 'lf', type: 'lead_form', heading: 'Keep me posted' },
    { id: 's1', type: 'stats', items: [{ number: '4.9', label: 'Rating' }] },
    { id: 'pt', type: 'paid_trial', cta_label: 'Start my 14 Day Reset' },
  ],
}
const stillRow = (over = {}) => row('loc-s', {
  offer: { membership_id: 'GLOFOX-MEM-S', plan_code: 'GLOFOX-PLAN-S', price_cents: 3900 },
  attribution: { tag: 'trial-tag' },
  locations: studioLoc('loc-s', 'UN1T Stillorgan', 'glofox'),
  ...over,
})
const HATCH = {
  ...STILL, id: 'ph', slug: 'hatch-street', title: 'Hatch Street', primary_location_id: 'loc-h',
  chrome: { logo_url: 'https://x/hatch-logo.png', un1t_terms: { terms_label: 'CUSTOM {studio_name} {terms}', terms_link_label: 'the rules' } },
}
const hatchRow = (over = {}) => row('loc-h', {
  offer: { un1t_product_id: 'UN1T-PROD-1' },
  locations: studioLoc('loc-h', 'UN1T Hatch Street', 'un1t_online', { un1t_online: { writes_enabled: true }, secret_token: 'SEKRET' }),
  ...over,
})
const PURCHASE = '11111111-1111-1111-1111-111111111111'
const meta = (slug, rest) => generateMetadata({ params: Promise.resolve({ slug, rest }), searchParams: Promise.resolve({}) })

// OPENWEEK.1 — /openweek: an all-studios promo page.
describe('the open week page (OPENWEEK.1)', () => {
  const OW_PROMO = { ...HATCH_PROMO_ROW, id: 'cp-ow', key: 'hatch-open-week', name: 'Open Week (Hatch Street)', credits: 5, expiresInDays: 14, tag: 'hatch-open-week', kind: 'open_week', windowStartsOn: '2026-11-23', windowEndsOn: '2026-11-30', maxClasses: 5, maxPerDay: 1 }
  const OWS_PROMO = { ...OW_PROMO, id: 'cp-ows', locationId: 'loc-s', key: 'stillorgan-open-week', platform: 'glofox', glofox: { membershipId: 'GLOFOX-MEM-S', planCode: 'GLOFOX-PLAN-S', planName: 'Open Week Free Trial' } }
  const OWPAGE = { ...CORP, id: 'pow', slug: 'openweek', title: 'Open Week', scope: 'all', primary_location_id: null, blocks: [{ id: 'cp', type: 'corp_promo' }] }
  const OWSTUDIOS = [
    row('loc-s', { sort_order: 0, offer: { promo_key: 'stillorgan-open-week' }, locations: loc('loc-s', 'glofox') }),
    row('loc-h', { sort_order: 1, offer: { promo_key: 'hatch-open-week' }, locations: loc('loc-h', 'un1t_online') }),
  ]
  beforeEach(() => { h.promoRows = [OW_PROMO, OWS_PROMO] })

  it('with no studio chosen, offers a choice of studio linking to ?studio=', async () => {
    h.loaded = { page: OWPAGE, studios: OWSTUDIOS }
    const html = await render({ slug: 'openweek' })
    expect(html).toContain('Choose your studio')
    expect(html).toContain('href="?studio=stillorgan"')
    expect(html).toContain('href="?studio=hatch-street"')
    expect(propsOf(html, 'corp')).toBeNull()
    expectClientSafe(html)
  })

  it('(OPENWEEK.3) before a studio is chosen the hero names the organisation, not a studio', async () => {
    h.loaded = { page: OWPAGE, studios: OWSTUDIOS }
    const html = unescape(await render({ slug: 'openweek' }))
    expect(html).toContain('Open Week at UN1T')
    expect(html).not.toContain('Open Week at Hatch Street')
    expect(html).not.toContain('Open Week at Stillorgan')
    const chosen = unescape(await render({ slug: 'openweek', sp: { studio: 'hatch-street' } }))
    expect(chosen).toContain('Open Week at Hatch Street')
  })

  it('(review) the choice lists only studios whose promo is live', async () => {
    h.promoRows = [OW_PROMO]
    h.loaded = { page: OWPAGE, studios: OWSTUDIOS }
    const html = await render({ slug: 'openweek' })
    expect(html).toContain('href="?studio=hatch-street"')
    expect(html).not.toContain('href="?studio=stillorgan"')
  })

  it('with a studio, the card carries the open week limits and the open week words', async () => {
    h.loaded = { page: OWPAGE, studios: OWSTUDIOS }
    const props = propsOf(await render({ slug: 'openweek', sp: { studio: 'hatch-street' } }), 'corp')
    expect(props.promoKey).toBe('hatch-open-week')
    expect(props.openWeek).toEqual({ maxClasses: 5, maxPerDay: 1 })
    expect(props.copy.heading).toBe('Open Week at Hatch Street')
    expect(props.copy.pick_hint).toBe('One class a day, up to 5.')
  })

  it('a normal promo page passes no openWeek', async () => {
    h.promoRows = [HATCH_PROMO_ROW]
    h.loaded = { page: CORP, studios: CORP_STUDIOS }
    const props = propsOf(await render({ slug: 'corp' }), 'corp')
    expect(props.openWeek ?? null).toBeNull()
  })
})

describe('the page root names its studio for the pixel (PAGES.1)', () => {
  const attr = (html) => html.match(/data-page-location="([^"]*)"/g)

  it('a Hatch Street studio page stamps data-page-location with Hatch Street\'s location, on the page and on its sub-pages', async () => {
    h.loaded = { page: HATCH, studios: [hatchRow()] }
    expect(attr(await render({ slug: 'hatch-street' }))).toEqual(['data-page-location="loc-h"'])
    expect(attr(await render({ slug: 'hatch-street', rest: ['events'] }))).toEqual(['data-page-location="loc-h"'])
    expect(attr(await render({ slug: 'hatch-street', rest: ['status'] }))).toEqual(['data-page-location="loc-h"'])
  })

  it('/corp (primary Hatch) stamps Hatch; /50plus (primary Stillorgan) stamps Stillorgan', async () => {
    h.loaded = { page: CORP, studios: CORP_STUDIOS }
    expect(attr(await render({ slug: 'corp' }))).toEqual(['data-page-location="loc-h"'])
    h.loaded = { page: FIFTY, studios: FIFTY_STUDIOS }
    expect(attr(await render({ slug: '50plus' }))).toEqual(['data-page-location="loc-s"'])
  })

  it('an all-studios page stamps the studio ?studio= resolved to, and none until one is chosen', async () => {
    h.loaded = { page: TRIAL, studios: TRIAL_STUDIOS_ROWS }
    const html = await render({ slug: 'trial', sp: { studio: 'hatch' } })
    expect(attr(html)).toEqual(['data-page-location="loc-h"'])
    expect(attr(await render({ slug: 'trial' }))).toBeNull()
  })
})

describe('studio pages on the [slug] route', () => {
  it('a studio page renders hero + blocks with the trial card and pageCtas', async () => {
    h.loaded = { page: STILL, studios: [stillRow()] }
    const html = await render({ slug: 'stillorgan' })
    // The /welcome layout's shell (font + #lp-shell), then the dark page.
    expect(html).toMatch(/^(<link [^>]*>)*<div id="lp-shell" data-page-location="loc-s" class="font-var font-body"><div class="min-h-screen bg-black text-white antialiased">/)
    expect(html.match(/id="trial"/g)).toHaveLength(1)
    const paid = propsOf(html, 'paid')
    expect(paid).toMatchObject({ initialStudio: 'stillorgan', returnPath: '/stillorgan', resumePurchaseId: null, cancelled: false, hatchTerms: null, preview: false })
    expect(paid.studios).toHaveLength(1)
    expect(paid.studios[0]).toMatchObject({ key: 'stillorgan', publicPath: 'stillorgan', sellable: true, priceCents: 3900, label: 'UN1T Stillorgan' })
    // The card posts the studio page's own slug, so the purchase is priced from
    // the studio page's row (not the /trial page's), and so do its content forms.
    expect(paid.page).toBe('stillorgan')
    expect(propsOf(html, 'waitlist')).toMatchObject({ publicPath: 'stillorgan', page: 'stillorgan' })
    // pageCtas: the trial owns the primary CTA (header, footer).
    expect(html.match(/href="#trial"/g).length).toBeGreaterThanOrEqual(2)
    expect(html).toContain('Start my 14 Day Reset')
    expect(html).toContain('href="/stillorgan/events"')
    expect(html).toContain('4.9')
    expect(html).toContain('https://x/still-logo.png')
    expect(propsOf(html, 'jsonld')).toEqual({
      '@context': 'https://schema.org', '@type': 'Gym', name: 'UN1T Stillorgan', url: 'https://un1tdublin.com/stillorgan',
      image: 'https://x/hero.jpg', logo: 'https://x/still-logo.png',
    })
    expectClientSafe(html)
    // Only the page row and its studio row: no legacy landing row read.
    expect(h.calls.tables).not.toContain('landing_page_settings')
  })

  it('the card renders once with two heroes, and a page with no hero gets a render-only one', async () => {
    h.loaded = { page: { ...STILL, blocks: [...STILL.blocks, { id: 'h2', type: 'hero', headline: 'Again' }] }, studios: [stillRow()] }
    const two = await render({ slug: 'stillorgan' })
    expect(two.match(/data-testid="paid"/g)).toHaveLength(1)
    expect(two.match(/id="trial"/g)).toHaveLength(1)
    h.loaded = { page: { ...STILL, blocks: STILL.blocks.filter((b) => b.type !== 'hero') }, studios: [stillRow()] }
    const none = await render({ slug: 'stillorgan' })
    expect(none).toContain('id="trial"')
    expect(propsOf(none, 'paid').studios[0].key).toBe('stillorgan')
  })

  it('an unsellable trial renders the classic hero with no card; the CTAs fall back to the page\'s own', async () => {
    h.loaded = { page: { ...STILL, blocks: STILL.blocks.filter((b) => b.type !== 'lead_form') }, studios: [stillRow({ offer: {} })] }
    const html = await render({ slug: 'stillorgan' })
    expect(html).not.toContain('id="trial"')
    expect(html).not.toContain('data-testid="paid"')
    expect(html).toContain('lp-marquee-track')
    expect(html).toContain('href="#book"')
    expect(html).not.toContain('href="#trial"')
    // A studio switched off on its own page sells nothing either.
    h.loaded = { page: STILL, studios: [stillRow({ enabled: false })] }
    expect(await render({ slug: 'stillorgan' })).not.toContain('id="trial"')
  })

  it('a return with ?purchase= shows the card even when the trial is no longer sellable, with the cancel flag', async () => {
    h.loaded = { page: STILL, studios: [stillRow({ offer: {} })] }
    const paid = propsOf(await render({ slug: 'stillorgan', sp: { purchase: PURCHASE, cancelled: '1' } }), 'paid')
    expect(paid).toMatchObject({ resumePurchaseId: PURCHASE, cancelled: true, initialStudio: 'stillorgan' })
    expect(paid.studios[0].sellable).toBe(false)
  })

  it('a Hatch Street studio page: the card carries the tick worded from its own chrome.un1t_terms; an unreadable product is the classic hero unless a buyer is returning', async () => {
    h.loaded = { page: HATCH, studios: [hatchRow()] }
    const html = await render({ slug: 'hatch-street' })
    const paid = propsOf(html, 'paid')
    expect(paid).toMatchObject({ initialStudio: 'hatch', returnPath: '/hatch-street' })
    expect(paid.studios[0]).toMatchObject({ key: 'hatch', sellable: true })
    expect(paid.hatchTerms).toMatchObject({ required: true, label: 'CUSTOM Hatch Street {terms}', terms_link_label: 'the rules', terms_url: '/legal/un1t/hatch-street/terms' })
    expect(html).toContain('href="/hatch-street/events"')
    expectClientSafe(html)
    // The page row speaks for its terms: no studio page re-read, no legacy row.
    expect(h.calls.tables).not.toContain('landing_page_settings')
    expect(h.calls.tables).not.toContain('landing_pages')

    h.productError = { code: 'XX', message: 'boom secret' }
    vi.mocked(logWarn).mockClear()
    const degraded = await render({ slug: 'hatch-street' })
    expect(degraded).not.toContain('id="trial"')
    expect(degraded).toContain('lp-marquee-track')
    // Logged with ids only: the error text never reaches the log.
    expect(logWarn).toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(logWarn).mock.calls)).not.toContain('boom secret')
    const returning = propsOf(await render({ slug: 'hatch-street', sp: { purchase: PURCHASE } }), 'paid')
    expect(returning).toMatchObject({ resumePurchaseId: PURCHASE })
    expect(returning.studios[0]).toMatchObject({ key: 'hatch', sellable: false })
  })

  it('a missing or unpublished studio page with ?purchase= sends the buyer on to /trial; without a return it 404s; coming_soon 404s', async () => {
    h.loaded = { page: { ...STILL, publish_state: 'draft' }, studios: [stillRow()] }
    expect(await outcome({ slug: 'stillorgan', sp: { purchase: PURCHASE, cancelled: '1' } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=stillorgan&cancelled=1`)
    h.loaded = { page: { ...HATCH, publish_state: 'coming_soon' }, studios: [hatchRow()] }
    expect(await outcome({ slug: 'hatch-street', sp: { purchase: PURCHASE } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=hatch`)
    expect(await outcome({ slug: 'hatch-street' })).toBe('NEXT_NOT_FOUND')
    h.loaded = null
    expect(await outcome({ slug: 'hatch-street', sp: { purchase: PURCHASE } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=hatch`)
    expect(await outcome({ slug: 'stillorgan' })).toBe('NEXT_NOT_FOUND')
    // HATCHTRACK.1 — un1t.online's success marker travels on to /trial; a cancel never carries it.
    expect(await outcome({ slug: 'hatch-street', sp: { purchase: PURCHASE, paid: '1' } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=hatch&paid=1`)
    expect(await outcome({ slug: 'hatch-street', sp: { purchase: PURCHASE, paid: '1', cancelled: '1' } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=hatch&cancelled=1`)
    // Nobody is sent back to a path that was never a studio's.
    expect(await outcome({ slug: 'nowhere', sp: { purchase: PURCHASE } })).toBe('NEXT_NOT_FOUND')
    h.loadThrows = new Error('network')
    expect(await outcome({ slug: 'stillorgan', sp: { purchase: PURCHASE } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=stillorgan`)
    h.loadThrows = null
    // A retired studio page with nowhere to send people still sends a returning buyer on.
    h.loaded = { page: { ...HATCH, publish_state: 'retired', redirect_to: null }, studios: [hatchRow()] }
    expect(await outcome({ slug: 'hatch-street', sp: { purchase: PURCHASE, cancelled: '1' } })).toBe(`redirect /trial?purchase=${PURCHASE}&studio=hatch&cancelled=1`)
    expect(await outcome({ slug: 'hatch-street' })).toBe('NEXT_NOT_FOUND')
    // With a target, the page's own redirect wins (the query kept).
    h.loaded = { page: { ...HATCH, publish_state: 'retired', redirect_to: '/trial' }, studios: [hatchRow()] }
    expect(await outcome({ slug: 'hatch-street', sp: { purchase: PURCHASE } })).toBe(`redirect /trial?purchase=${PURCHASE}`)
  })

  it('/stillorgan/events renders the events page for that studio; /stillorgan/status the status page; /stillorgan/x 404s', async () => {
    h.loaded = { page: { ...STILL, chrome: { ...STILL.chrome, show_instagram_feed: false } }, studios: [stillRow()] }
    const events = await render({ slug: 'stillorgan', rest: ['events'] })
    expect(events).toMatch(/^(<link [^>]*>)*<div id="lp-shell"/)
    expect(events).not.toContain('data-testid="paid"')
    expect(propsOf(events, 'events')).toEqual({
      slug: 'stillorgan',
      location: { id: 'loc-s', name: 'UN1T Stillorgan', timezone: 'Europe/Dublin' },
      brand: { companyName: 'UN1T Stillorgan', locationName: 'Stillorgan', shortName: 'UN1T' },
      logo: { url: 'https://x/still-logo.png', alt: 'UN1T Stillorgan', widthPx: 200 },
      footer: { brand: 'UN1T', studios: [], legalName: 'Champ Fitness Ltd' },
      showInstagramFeed: false,
      hasDb: true,
    })
    const status = await render({ slug: 'stillorgan', rest: ['status'] })
    expect(status).toMatch(/^(<link [^>]*>)*<div id="lp-shell"/)
    const sp = propsOf(status, 'status')
    expect(sp.location).toMatchObject({ id: 'loc-s', name: 'UN1T Stillorgan', timezone: 'Europe/Dublin' })
    expect(sp.hasDb).toBe(true)
    expect(await outcome({ slug: 'stillorgan', rest: ['x'] })).toBe('NEXT_NOT_FOUND')
    expect(await outcome({ slug: 'stillorgan', rest: ['events', 'x'] })).toBe('NEXT_NOT_FOUND')
    // A draft studio page's sub-pages are as hidden as the page.
    h.loaded = { page: { ...STILL, publish_state: 'draft' }, studios: [stillRow()] }
    expect(await outcome({ slug: 'stillorgan', rest: ['events'] })).toBe('NEXT_NOT_FOUND')
    expect(await outcome({ slug: 'stillorgan', rest: ['status'] })).toBe('NEXT_NOT_FOUND')
  })

  it('metadata: the same title, description and openGraph the three /welcome pages produced', async () => {
    h.loaded = { page: STILL, studios: [stillRow()] }
    expect(await meta('stillorgan')).toEqual({
      title: 'UN1T Stillorgan — Strength + conditioning, built for racing',
      description: 'Train with us',
      openGraph: {
        title: 'UN1T Stillorgan — Strength + conditioning, built for racing',
        description: 'Train with us',
        siteName: 'UN1T Stillorgan',
        type: 'website',
        images: [{ url: 'https://x/hero.jpg' }],
      },
    })
    h.loaded = { page: { ...STILL, blocks: [{ id: 'h', type: 'hero' }] }, studios: [stillRow()] }
    expect(await meta('stillorgan')).toMatchObject({
      description: 'Coach-led strength + conditioning, built for racing. Book your free consultation.',
      openGraph: { type: 'website' },
    })
    expect((await meta('stillorgan')).openGraph).not.toHaveProperty('images')
    h.loaded = { page: STILL, studios: [stillRow()] }
    expect(await meta('stillorgan', ['events'])).toEqual({
      title: 'Events — UN1T Stillorgan',
      description: 'Upcoming races, workshops and open days at UN1T Stillorgan. Book your spot.',
      openGraph: {
        title: 'Events — UN1T Stillorgan',
        description: 'Upcoming races, workshops and open days at UN1T Stillorgan. Book your spot.',
        siteName: 'UN1T Stillorgan',
        type: 'website',
      },
    })
    expect(await meta('stillorgan', ['status'])).toEqual({
      title: 'UN1T Stillorgan — System status',
      description: 'Live service status for UN1T Stillorgan. Booking, messaging, payments and email.',
      robots: { index: false },
    })
    expect(await meta('stillorgan', ['x'])).toEqual({})
  })

  it("metadata: a hidden or missing studio page's root answers the host brand, as /welcome/[location] did; a hidden campaign page keeps {}", async () => {
    for (const publish_state of ['draft', 'coming_soon']) {
      h.loaded = { page: { ...STILL, publish_state }, studios: [stillRow()] }
      expect(await meta('stillorgan')).toEqual({ title: 'Host Brand' })
    }
    h.loaded = null
    expect(await meta('stillorgan')).toEqual({ title: 'Host Brand' })
    h.loaded = { page: { ...FIFTY, publish_state: 'draft' }, studios: FIFTY_STUDIOS }
    expect(await meta('50plus')).toEqual({})
  })

  it('a studio page with no chrome.logo_url renders no logo image, no JSON-LD logo, and the overlay gets null (never the Stillorgan mark)', async () => {
    const noLogo = { ...HATCH, chrome: { un1t_terms: {} } }
    h.loaded = { page: noLogo, studios: [hatchRow()] }
    const html = await render({ slug: 'hatch-street' })
    expect(html).not.toContain('https://x/logo.png')
    expect(html).not.toMatch(/<img[^>]*alt="UN1T Hatch Street"/)
    expect(propsOf(html, 'jsonld')).not.toHaveProperty('logo')
    const events = propsOf(await render({ slug: 'hatch-street', rest: ['events'] }), 'events')
    expect(events.logo.url).toBeNull()
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    const overlay = propsOf(await render({ slug: 'hatch-street', sp: { edit: '1' } }), 'overlay')
    expect(overlay.initialLogoUrl).toBeNull()
  })

  it('edit mode on a studio page: the overlay gets client-safe blocks, the blocks layout and the card as a disabled preview, sellable or not', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    h.loaded = { page: { ...STILL, publish_state: 'draft' }, studios: [stillRow()] }
    const html = await render({ slug: 'stillorgan', sp: { edit: '1', purchase: PURCHASE } })
    expect(html).toMatch(/^(<link [^>]*>)*<div id="lp-shell"/)
    const overlay = propsOf(html, 'overlay')
    expect(overlay.initialBlocks.map((b) => b.id)).toEqual(['h', 'lf', 's1', 'pt'])
    expect(overlay.initialBlocks[3]).toMatchObject({ type: 'paid_trial', cta_label: 'Start my 14 Day Reset' })
    // The offer block (last on the page) is named, so the overlay gives it no toolbar.
    expect(overlay.offerLayout).toMatchObject({ kind: 'blocks', tone: 'dark', offerBlockId: 'pt', cta: { href: '#trial', label: 'Start my 14 Day Reset' } })
    expect(overlay.trialPreview).toMatchObject({ returnPath: '/stillorgan', resumePurchaseId: null, cancelled: false, hatchTerms: null, preview: true, page: 'stillorgan' })
    expect(overlay.trialPreview.studio).toMatchObject({ key: 'stillorgan', sellable: true })
    expect(overlay).toMatchObject({ initialLogoUrl: 'https://x/still-logo.png', initialLogoAlt: 'UN1T Stillorgan', initialLogoWidthPx: 200, wordmark: 'UN1T', locationName: 'Stillorgan' })
    expectClientSafe(html)
    h.loaded = { page: STILL, studios: [stillRow({ offer: {} })] }
    const unsellable = propsOf(await render({ slug: 'stillorgan', sp: { edit: '1' } }), 'overlay')
    expect(unsellable.trialPreview).toMatchObject({ preview: true })
    expect(unsellable.trialPreview.studio).toMatchObject({ key: 'stillorgan', sellable: false })
  })

  it('EDITGATE.1 on a studio page: ?edit=1 from anyone who may not view it is the public render with nothing withheld leaking', async () => {
    const offer = stillRow().offer
    h.loaded = { page: STILL, studios: [stillRow({ offer })] }
    const anon = await render({ slug: 'stillorgan', sp: { edit: '1' } })
    expect(anon).not.toContain('data-testid="overlay"')
    expect(propsOf(anon, 'paid')).toMatchObject({ preview: false })
    expectClientSafe(anon)
    h.loaded = { page: { ...STILL, publish_state: 'draft' }, studios: [stillRow({ offer })] }
    expect(await outcome({ slug: 'stillorgan', sp: { edit: '1' } })).toBe('NEXT_NOT_FOUND')
    // A staff session without the page's permission at its studio.
    h.user = { id: 'u2', isMaster: false, role: 'staff', activeOrganization: { id: 'org-un1t' }, locationIds: ['loc-h'] }
    h.loaded = { page: STILL, studios: [stillRow({ offer })] }
    const other = await render({ slug: 'stillorgan', sp: { edit: '1' } })
    expect(other).not.toContain('data-testid="overlay"')
    expectClientSafe(other)
    // A failed session read is anonymous, never a preview.
    getCurrentUser.mockRejectedValueOnce(new Error('auth down'))
    const failed = await render({ slug: 'stillorgan', sp: { edit: '1' } })
    expect(failed).not.toContain('data-testid="overlay"')
    expect(propsOf(failed, 'paid')).toMatchObject({ preview: false })
  })
})

describe('studio pages: other offer types and empty rows', () => {
  // mig 792 makes a studio page offer_type class_funnel when its legacy row had
  // a class_funnel block and no paid_trial block: the block keeps its place.
  const CF_PAGE = (show) => ({
    ...STILL, offer_type: 'class_funnel',
    blocks: [
      { id: 'h', type: 'hero', headline: 'Hi' },
      { id: 'cf', type: 'class_funnel', heading: 'Book your first class', subhead: 'Pick a time', ...(show === undefined ? {} : { show_on_landing: show }) },
      { id: 's1', type: 'stats', items: [{ number: '4.9', label: 'Rating' }] },
    ],
  })
  const cfRow = () => stillRow({ offer: { trial_membership_id: 'elite-m', trial_plan_code: 'elite-p', class_keywords: '50+' } })

  it('a class_funnel studio page shown on the landing renders the funnel in its place, posting against the studio path, ids withheld', async () => {
    for (const show of [true, undefined]) {
      h.loaded = { page: CF_PAGE(show), studios: [cfRow()] }
      const html = await render({ slug: 'stillorgan' })
      const funnel = propsOf(html, 'classfunnel')
      expect(funnel, String(show)).toMatchObject({ publicPath: 'stillorgan', heading: 'Book your first class', subhead: 'Pick a time', locationName: 'Stillorgan' })
      // In blocks order: after the hero, before the stats.
      expect(html.indexOf('data-testid="classfunnel"')).toBeLessThan(html.indexOf('4.9'))
      expect(html).not.toContain('data-testid="paid"')
      expectClientSafe(html)
    }
  })

  it('a class_funnel studio page with show_on_landing false does not render the funnel', async () => {
    h.loaded = { page: CF_PAGE(false), studios: [cfRow()] }
    const html = await render({ slug: 'stillorgan' })
    expect(html).not.toContain('data-testid="classfunnel"')
    expect(html).toContain('4.9')
    expectClientSafe(html)
  })

  it('a studio page with no blocks renders the default blocks, as /welcome/[location] did', async () => {
    h.loaded = { page: { ...STILL, offer_type: 'none', blocks: [] }, studios: [stillRow({ offer: {} })] }
    const html = await render({ slug: 'stillorgan' })
    expect(html).toContain('lp-marquee-track') // the default hero
    expect(html).toContain('id="book"') // the default booking block
  })

  it('a page with no paid trial studio gets no editor preview card', async () => {
    h.user = { id: 'u1', isMaster: true, activeOrganization: { id: 'org-un1t' } }
    h.loaded = { page: { ...STILL, offer_type: 'none', blocks: STILL.blocks.filter((b) => b.type !== 'paid_trial') }, studios: [stillRow({ offer: {} })] }
    const overlay = propsOf(await render({ slug: 'stillorgan', sp: { edit: '1' } }), 'overlay')
    expect(overlay.trialPreview).toBeNull()
    expect(overlay.offerLayout).toMatchObject({ kind: 'blocks', offerBlockId: null })
  })
})
