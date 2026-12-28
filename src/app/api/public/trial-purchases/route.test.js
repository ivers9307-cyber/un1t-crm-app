// PAIDTRIAL.1 / TRIALSTUDIO.6 — POST /api/public/trial-purchases: the body
// names a studio and never sets a price; a page with nothing sellable is
// refused with a machine-readable code. Stillorgan: a buyer with a trial
// history is refused BEFORE any row or checkout; a clean buyer captures the
// lead, inserts the row with the BLOCK's price and opens the Revolut payment.
// Hatch Street: no CRM charge ever; the CRM finds or creates the un1t.online
// account and hands back un1t.online's hosted checkout URL.
//
// The studio loader (the `trial` page's studio rows) and the eligibility reads
// run for real against the fake database below (one fixture list per table;
// `pages` below is one entry per studio: its public path and the paid_trial
// block fields its row on the trial page carries); the un1t.online primitives,
// the legal-documents read, the customer host and the staff alert are mocked.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Un1tWriteRefused } from '@/lib/un1t-online-write'

const mocks = vi.hoisted(() => ({
  rateLimit: vi.fn(), contact: vi.fn(), payment: vi.fn(), capi: vi.fn(), consent: vi.fn(), deal: vi.fn(), tag: vi.fn(),
  read: vi.fn(), inserted: vi.fn(), updated: vi.fn(),
  ensureAccount: vi.fn(), checkout: vi.fn(), legal: vi.fn(), baseUrl: vi.fn(), alert: vi.fn(),
  chosen: vi.fn(), reuse: vi.fn(), ipLog: vi.fn(), tiktok: vi.fn(),
  state: null,
}))
// IPLOG.1 — the buyer's address goes on their contact's IP log (its module is tested beside it).
vi.mock('@/lib/contact-ip-log', () => ({ recordContactIp: mocks.ipLog, requestAddress: () => ({ ip: '203.0.113.7', userAgent: 'UA/1' }) }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.rateLimit, getClientIp: () => '1.2.3.4', rateLimitResponse: () => new Response('rate', { status: 429 }) }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: mocks.contact }))
vi.mock('@/lib/trial-purchase-payments', () => ({ createTrialPurchasePayment: mocks.payment, findReusableTrialCheckout: mocks.reuse }))
vi.mock('@/lib/meta-capi', () => ({ sendWebsiteConversion: mocks.capi, fbcFromFbclid: (v) => (v ? `fb.1.${v}` : null) }))
vi.mock('@/lib/tiktok-events-api', async (importOriginal) => ({ ...(await importOriginal()), sendTikTokEvent: mocks.tiktok }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: mocks.consent }))
vi.mock('@/lib/waitlist-entry', () => ({ placeWaitlistEntry: mocks.deal }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTag: mocks.tag }))
vi.mock('@/lib/un1t-online-account', () => ({ ensureUn1tAccount: mocks.ensureAccount }))
vi.mock('@/lib/un1t-online-write-ops', () => ({ createCheckoutLink: mocks.checkout }))
vi.mock('@/lib/un1t-online-legal', () => ({ readUn1tLegalDocs: mocks.legal }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: mocks.baseUrl }))
vi.mock('@/lib/trial-purchase-processor', () => ({ alertTrialPurchaseStaff: mocks.alert }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
// CLASSFIRST.1 — the chosen class is judged by its own module (its tests
// live beside it); here it answers what a test sets.
vi.mock('@/lib/class-first-choice', async (importOriginal) => ({ ...(await importOriginal()), resolveChosenClass: mocks.chosen }))

// A chainable fake: every filter is recorded; a select resolves through
// mocks.read(table, filters, mode), an insert through mocks.inserted(row)
// (trial_purchases only), an update through mocks.updated(table, patch, filters).
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: (table) => {
      const filters = []
      let kind = 'select'
      let payload = null
      const settle = async (mode) => {
        if (kind === 'insert') {
          if (table !== 'trial_purchases') throw new Error(`unexpected insert into ${table}`)
          return mocks.inserted(payload)
        }
        if (kind === 'update') return (await mocks.updated(table, payload, filters)) ?? { error: null }
        return mocks.read(table, filters, mode)
      }
      const b = {
        select: () => b,
        insert: (row) => { kind = 'insert'; payload = row; return b },
        update: (patch) => { kind = 'update'; payload = patch; return b },
        maybeSingle: () => settle('one'),
        single: () => settle('one'),
        then: (res, rej) => settle('many').then(res, rej),
      }
      for (const op of ['eq', 'is', 'in', 'neq', 'not', 'ilike', 'limit', 'order', 'range']) {
        b[op] = (...args) => { filters.push([op, ...args]); return b }
      }
      return b
    },
  }),
}))

vi.mock('@/lib/brands', async (importOriginal) => ({ ...(await importOriginal()), UN1T_GROUP_ORG_ID: 'org-un1t' }))
vi.mock('@/lib/landing-pages', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, resolvePublicPageRequest: vi.fn(actual.resolvePublicPageRequest), studioTermsCopy: vi.fn(async () => ({ terms_required_message: 'Tick the Hatch page terms.' })) }
})

import { POST } from './route'
import { resolvePublicPageRequest } from '@/lib/landing-pages'

const SELLABLE = [{ id: 'b1', type: 'paid_trial', price_cents: 3900, currency: 'EUR', duration_days: 14, product_name: '2 Week Trial', membership_id: 'm1', plan_code: 'p1', trial_used_text: 'You have had a trial.', help_cta_label: 'Help me' }]
const HATCH_PRODUCT_ID = '674d62bf-4d4b-4231-b1ba-d53543657bea'
const HATCH_BLOCKS = [
  { id: 'h1', type: 'paid_trial', duration_days: 14, product_name: 'The UN1T Trial', un1t_product_id: HATCH_PRODUCT_ID, active_member_text: 'You are already a member.', help_cta_label: 'Help me', help_sent_text: 'The Hatch team will call you.' },
]
const BODY = { studio: 'stillorgan', first_name: 'Ava', last_name: 'Byrne', email: 'Ava@Example.com', phone: '0851234567', consent: true, lead_event_id: 'lead-abcdefgh', attribution: { utm_campaign: 'c1', ad_provider: 'meta', ad_external_id: 'ad9', fbclid: 'xyz', fbp: 'fb.1.1.2' } }
const HATCH_BODY = { ...BODY, studio: 'hatch', terms_accepted: true }
const req = (body, headers = {}) => new Request('http://x/api/public/trial-purchases', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

const freshState = () => ({
  pages: [
    { location_id: 'loc1', public_path: 'stillorgan', blocks: SELLABLE, locations: { membership_source: 'glofox' } },
    { location_id: 'loc2', public_path: 'hatch-street', blocks: HATCH_BLOCKS, locations: { membership_source: 'un1t_online' } },
  ],
  pagesError: null,
  product: { un1t_id: HATCH_PRODUCT_ID, status: 'active', type: 'one_time', price_cents: 3900, currency: 'eur', title: 'The UN1T Trial' },
  locations: {
    loc1: { id: 'loc1', name: 'Stillorgan', organization_id: 'org1', settings: {} },
    loc2: { id: 'loc2', name: 'UN1T Hatch Street', organization_id: 'org1', settings: { un1t_online: { writes_enabled: true } } },
  },
  contact: { id: 'c1', email: 'ava@example.com', name: 'Ava Byrne', first_name: 'Ava', last_name: 'Byrne', phone: '0851234567', un1t_user_id: null, glofox_member_id: 'g1', glofox_membership_status: 'active', glofox_membership_plan: 'Monthly' },
  rows: { glofox_trial_claims: [], glofox_push_events: [], trial_purchases: [], un1t_subscriptions: [], contact_studios: [], corp_promos: [] },
  errors: {},
})
const filterValue = (filters, col) => filters.find((f) => f[0] === 'eq' && f[1] === col)?.[2]

const trialUpdates = () => mocks.updated.mock.calls.filter(([t]) => t === 'trial_purchases').map(([, patch, filters]) => ({ patch, filters }))

// The trial page the fixture serves: every studio's paid_trial fields are its
// own row's `offer`, over a block that carries only its id and type.
const TRIAL_PAGE = {
  id: 'p-trial', organization_id: 'org-un1t', slug: 'trial', kind: 'campaign', scope: 'all', primary_location_id: null,
  offer_type: 'paid_trial', publish_state: 'live', chrome: {}, blocks: [{ id: 'pt', type: 'paid_trial' }],
}
const trialRows = (s) => s.pages.map((p, i) => {
  const block = (p.blocks || []).find((b) => b.type === 'paid_trial') || null
  const { id: _id, type: _type, ...offer } = block || {}
  return {
    page_id: 'p-trial', location_id: p.location_id, enabled: p.enabled !== false, sort_order: i, offer, attribution: {},
    // loadTrialStudios embeds the location's settings (TRIALSTUDIO.10: a
    // un1t.online studio with its writes off is not for sale): the same
    // object the route's own locations read sees.
    locations: p.locations && { ...p.locations, settings: s.locations[p.location_id]?.settings },
  }
})

async function readFixture(table, filters) {
  const s = mocks.state
  if (table === 'landing_pages') {
    if (s.pagesError) return { data: null, error: s.pagesError }
    // studioPublicPath: the studio page of a location (its slug).
    const loc = filterValue(filters, 'primary_location_id')
    if (loc) return { data: { slug: s.pages.find((p) => p.location_id === loc)?.public_path ?? null }, error: null }
    // listStudioPageSlugs: the live studio pages of the host's organisation.
    if (filterValue(filters, 'kind') === 'studio' && filterValue(filters, 'slug') === undefined) {
      if (s.studioSlugsError) return { data: null, error: s.studioSlugsError }
      s.studioSlugReads = (s.studioSlugReads || 0) + 1
      return { data: (s.studioSlugs || ['stillorgan', 'hatch-street']).map((slug) => ({ slug })), error: null }
    }
    // loadTrialStudios: the trial page in the group organisation.
    if (filterValue(filters, 'slug') === 'trial') return { data: s.noTrialPage ? null : { ...TRIAL_PAGE, publish_state: s.trialState || 'live' }, error: null }
    throw new Error('unexpected landing_pages read')
  }
  if (table === 'landing_page_studios') {
    if (s.studiosError) return { data: null, error: s.studiosError }
    return { data: trialRows(s), error: null }
  }
  if (table === 'un1t_products') return { data: s.product, error: null }
  if (table === 'locations') return { data: s.locations[filterValue(filters, 'id')] || null, error: null }
  if (table === 'contacts') return { data: s.contact, error: null }
  if (table in s.rows) return { data: s.errors[table] ? null : s.rows[table], error: s.errors[table] || null }
  throw new Error(`unexpected read of ${table}`)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.state = freshState()
  mocks.rateLimit.mockResolvedValue({ allowed: true })
  mocks.read.mockImplementation(readFixture)
  mocks.contact.mockResolvedValue('c1')
  mocks.inserted.mockImplementation(async (row) => ({ data: { id: 'tp1', ...row }, error: null }))
  mocks.updated.mockResolvedValue({ error: null })
  mocks.payment.mockResolvedValue({ purchaseId: 'tp1', checkout: { provider: 'revolut', token: 'tok', url: null } })
  mocks.reuse.mockResolvedValue({ row: null, error: null })
  mocks.capi.mockResolvedValue({ sent: true })
  mocks.legal.mockResolvedValue({ terms: null, waiver: null, version: 'terms:1|waiver:2' })
  mocks.baseUrl.mockResolvedValue('https://www.un1tdublin.com')
  mocks.ensureAccount.mockResolvedValue({ kind: 'created', un1tUserId: 'u-77', executingContactId: 'c1' })
  mocks.checkout.mockResolvedValue({ checkoutUrl: 'https://pay.un1t.online/s/abc', free: false, ledgerId: 'led-1' })
  mocks.alert.mockResolvedValue(undefined)
  mocks.chosen.mockImplementation(async (_db, { eventId }) => (eventId
    ? { ok: true, chosen: { event_id: eventId, name: 'S&C', starts_at: '2099-01-05T11:00:00.000Z' } }
    : { ok: true, chosen: null }))
})

// CLASSFIRST.1 — the class before the details.
describe('POST /api/public/trial-purchases — the chosen class', () => {
  it('no event_id: no class on the row, nothing judged beyond the empty id', async () => {
    expect((await POST(req(BODY))).status).toBe(200)
    expect(mocks.chosen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ locationId: 'loc1', eventId: undefined }))
    const row = mocks.inserted.mock.calls[0][0]
    expect(row).not.toHaveProperty('class_event_id')
  })
  it('a chosen class is stored on the row as the SERVER saw it, for Stillorgan and for Hatch', async () => {
    expect((await POST(req({ ...BODY, event_id: 'ev-1', class_name: 'FORGED' }))).status).toBe(200)
    expect(mocks.inserted.mock.calls[0][0]).toMatchObject({ class_event_id: 'ev-1', class_name: 'S&C', class_starts_at: '2099-01-05T11:00:00.000Z' })
    expect((await POST(req({ ...HATCH_BODY, event_id: 'un1t:ev-2' }))).status).toBe(200)
    expect(mocks.chosen).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ locationId: 'loc2', eventId: 'un1t:ev-2' }))
    expect(mocks.inserted.mock.calls[1][0]).toMatchObject({ class_event_id: 'un1t:ev-2', class_name: 'S&C' })
  })
  it('a class that is gone is 400 class_unavailable before the lead, the row or any money', async () => {
    mocks.chosen.mockResolvedValueOnce({ ok: false, code: 'class_unavailable' })
    const r = await POST(req({ ...BODY, event_id: 'ev-gone' }))
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ success: false, code: 'class_unavailable' })
    expect(mocks.contact).not.toHaveBeenCalled()
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
    expect(mocks.capi).not.toHaveBeenCalled()
  })
  it('an unreadable timetable is 503 timetable_unavailable in the block\'s words, nothing captured', async () => {
    mocks.chosen.mockResolvedValueOnce({ ok: false, code: 'timetable_unavailable' })
    mocks.state.pages[0].blocks = [{ ...SELLABLE[0], timetable_unavailable_text: 'Timetable down; buy anyway.' }]
    const r = await POST(req({ ...BODY, event_id: 'ev-1' }))
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ success: false, code: 'timetable_unavailable', error: 'Timetable down; buy anyway.' })
    expect(mocks.contact).not.toHaveBeenCalled()
    expect(mocks.inserted).not.toHaveBeenCalled()
  })
})

describe('POST /api/public/trial-purchases', () => {
  it('400s a malformed body before touching the database', async () => {
    const r = await POST(req({ ...BODY, phone: 'nope' }))
    expect(r.status).toBe(400)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it('400s an unknown studio', async () => {
    for (const studio of ['HATCH', 'dundrum', '', null]) {
      const r = await POST(req({ ...BODY, studio }))
      expect(r.status).toBe(400)
    }
    expect(mocks.rateLimit).not.toHaveBeenCalled()
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.contact).not.toHaveBeenCalled()
  })
  // Final review M1 — a page loaded before the studio choice shipped posts no
  // studio; it was the Stillorgan page, so it buys at Stillorgan, never a 400.
  it('a body with no studio (an old page) is a Stillorgan purchase', async () => {
    const { studio: _omit, ...legacyBody } = BODY
    const r = await POST(req({ ...legacyBody, path: 'stillorgan' }))
    expect(r.status).toBe(200)
    expect(mocks.rateLimit).toHaveBeenCalledWith(expect.anything(), 'trialbuy:stillorgan:1.2.3.4', { max: 8, windowMs: 15 * 60_000 })
    expect(mocks.inserted.mock.calls[0][0]).toMatchObject({ location_id: 'loc1', landing_path: 'stillorgan', membership_id: 'm1' })
    expect(mocks.payment).toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })
  // Final review M5 — the insert failure is logged with ids and the code only.
  it('a failed insert is a 500 logged with ids and the code, never the error details', async () => {
    const { logError } = await import('@/lib/log')
    mocks.inserted.mockImplementation(async () => ({ data: null, error: { code: '23502', message: 'null value', details: 'Failing row contains (ava@example.com, 0851234567)' } }))
    const r = await POST(req(BODY))
    expect(r.status).toBe(500)
    expect(logError).toHaveBeenCalledWith('trialbuy', 'purchase insert failed', { code: '23502', contactId: 'c1' })
    expect(JSON.stringify(logError.mock.calls)).not.toContain('ava@example.com')
  })
  it('refuses with not_configured when the page sells nothing (no Glofox product)', async () => {
    mocks.state.pages[0].blocks = [{ ...SELLABLE[0], plan_code: '' }]
    const r = await POST(req(BODY))
    expect(r.status).toBe(400)
    expect((await r.json()).code).toBe('not_configured')
    expect(mocks.contact).not.toHaveBeenCalled()
  })
  it('answers 503, not not_configured, when the trial page cannot be read', async () => {
    mocks.state.pagesError = new Error('db')
    const r = await POST(req(BODY))
    expect(r.status).toBe(503)
    expect((await r.json()).code).toBe('unavailable')
    mocks.state.pagesError = null
    mocks.state.studiosError = new Error('db')
    expect((await POST(req(BODY))).status).toBe(503)
  })
  it('no page: the studio key names a row of the live trial page; no trial page, a draft one or a switched-off row is not_configured, never a 503', async () => {
    const ok = await POST(req(BODY))
    expect(ok.status).toBe(200)
    expect(mocks.read.mock.calls.some(([t]) => t === 'landing_page_studios')).toBe(true)
    const trialRead = mocks.read.mock.calls.find(([t, f]) => t === 'landing_pages' && f.some((x) => x[1] === 'slug'))
    expect(trialRead[1]).toContainEqual(['eq', 'organization_id', 'org-un1t'])
    expect(trialRead[1]).toContainEqual(['eq', 'slug', 'trial'])
    mocks.contact.mockClear()
    for (const patch of [{ noTrialPage: true }, { trialState: 'draft' }, { trialState: 'retired' }]) {
      mocks.state = { ...freshState(), ...patch }
      const r = await POST(req(BODY))
      expect([r.status, (await r.json()).code]).toEqual([400, 'not_configured'])
    }
    mocks.state = freshState()
    mocks.state.pages[0].enabled = false
    const off = await POST(req(BODY))
    expect([off.status, (await off.json()).code]).toEqual([400, 'not_configured'])
    expect(mocks.contact).not.toHaveBeenCalled()
  })
  it('captures the lead, inserts the row at the BLOCK price and opens the payment', async () => {
    const r = await POST(req({ ...BODY, price_cents: 100 }))
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.data).toMatchObject({ purchaseId: 'tp1', amount_cents: 3900, currency: 'EUR', product_name: '2 Week Trial', checkout: { provider: 'revolut', token: 'tok' } })
    expect(mocks.contact).toHaveBeenCalledWith(expect.objectContaining({ email: 'ava@example.com', restrictToOrg: true, insertFields: expect.objectContaining({ source: 'paid_trial' }) }))
    const row = mocks.inserted.mock.calls[0][0]
    expect(row).toMatchObject({ location_id: 'loc1', contact_id: 'c1', status: 'awaiting_payment', amount_cents: 3900, membership_id: 'm1', plan_code: 'p1', customer_email: 'ava@example.com', lead_event_id: 'lead-abcdefgh' })
    expect(row.attribution).toMatchObject({ utm_campaign: 'c1', ad_external_id: 'ad9', fbc: 'fb.1.xyz', fbp: 'fb.1.1.2', event_source_url: 'https://www.un1tdublin.com/trial' })
    expect(row.attribution.fbclid).toBeUndefined()
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 3900, currency: 'EUR' }))
    expect(mocks.consent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ contactId: 'c1', source: 'paid_trial' }))
    expect(mocks.deal).toHaveBeenCalled()
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'Lead', eventId: 'lead-abcdefgh', locationId: 'loc1' }))
    // TRIALCHECKOUT.1 — the InitiateCheckout for the same moment, with the price, under the lead-derived id
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventName: 'InitiateCheckout', eventId: 'trialcheckout-lead-abcdefgh', locationId: 'loc1', value: 39, currency: 'EUR', contentType: 'product', externalId: 'c1',
    }))
    expect(mocks.capi).toHaveBeenCalledTimes(2)
  })
  it('IPLOG.1: a started checkout records the address against the new purchase row; a failed insert records nothing', async () => {
    expect((await POST(req(BODY))).status).toBe(200)
    expect(mocks.ipLog).toHaveBeenCalledTimes(1)
    expect(mocks.ipLog).toHaveBeenCalledWith(expect.anything(), {
      contactId: 'c1', locationId: 'loc1', action: 'purchase', detail: '2 Week Trial',
      sourceType: 'trial_purchase', sourceId: 'tp1', ip: '203.0.113.7', userAgent: 'UA/1',
    })
    mocks.ipLog.mockClear()
    mocks.inserted.mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'x' } })
    expect((await POST(req(BODY))).status).toBe(500)
    expect(mocks.ipLog).not.toHaveBeenCalled()
  })
  it('IPLOG.1: the checkout still opens when the record fails', async () => {
    mocks.ipLog.mockResolvedValueOnce(false)
    expect((await POST(req(BODY))).status).toBe(200)
    expect(mocks.payment).toHaveBeenCalledTimes(1)
  })
  it('502s when the provider checkout cannot be opened, and a failed lead capture is a 500', async () => {
    mocks.payment.mockRejectedValue(new Error('revolut down'))
    expect((await POST(req(BODY))).status).toBe(502)
    mocks.contact.mockResolvedValue(null)
    expect((await POST(req(BODY))).status).toBe(500)
  })

  // ── TRIALLEAK.1 ──
  it('TRIALLEAK.1: a checkout that could not be opened closes its row (failed, checkout_not_opened), guarded on the status; a failed close still answers 502', async () => {
    mocks.payment.mockRejectedValue(new Error('revolut down'))
    const r = await POST(req(BODY))
    expect(r.status).toBe(502)
    expect((await r.json()).code).toBe('checkout_failed')
    const close = trialUpdates().find((u) => u.patch.status === 'failed')
    expect(close.patch).toEqual({ status: 'failed', last_error: 'checkout_not_opened' })
    expect(close.filters).toEqual(expect.arrayContaining([['eq', 'id', 'tp1'], ['eq', 'location_id', 'loc1'], ['eq', 'status', 'awaiting_payment']]))
    mocks.updated.mockImplementation(async (table, patch) => (table === 'trial_purchases' && patch.status === 'failed' ? { error: { code: '57014' } } : { error: null }))
    expect((await POST(req(BODY))).status).toBe(502)
  })

  const OPEN_ID = '22222222-2222-4222-8222-222222222222'
  const OPEN_ROW = { id: OPEN_ID, amount_cents: 3900, currency: 'EUR', product_name: '2 Week Trial', payment_checkout_token: 'tok-open', payment_checkout_url: null, connected_account_id: null, lead_event_id: 'lead-old12345' }
  // The reuse is only for a caller that PROVES it holds the row (the security review of TRIALLEAK.1).
  it('TRIALLEAK.1: the same email with NO purchase id always gets a fresh row: the open row is never looked up, returned or changed', async () => {
    mocks.reuse.mockResolvedValue({ row: OPEN_ROW, error: null }) // even if a lookup would find one
    const r = await POST(req({ ...BODY, event_id: 'ev9' }))
    const { data } = await r.json()
    expect(mocks.reuse).not.toHaveBeenCalled()
    expect(data.purchaseId).toBe('tp1')
    expect(data.checkout.token).toBe('tok')
    expect(data.resumed).toBeUndefined()
    expect(JSON.stringify(data)).not.toContain('tok-open')
    expect(mocks.inserted).toHaveBeenCalledTimes(1)
    expect(mocks.payment).toHaveBeenCalledTimes(1)
    expect(trialUpdates().filter((u) => 'class_event_id' in u.patch)).toHaveLength(0)
  })
  it("TRIALLEAK.1: a purchase id that is not this buyer's open row gets a fresh row, and the other row is untouched", async () => {
    // The lookup is pinned to the named id AND the contact, so it finds nothing.
    mocks.reuse.mockResolvedValue({ row: null, error: null })
    const WRONG = '33333333-3333-4333-8333-333333333333'
    const r = await POST(req({ ...BODY, event_id: 'ev9', resume_purchase_id: WRONG }))
    const { data } = await r.json()
    expect(mocks.reuse).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ purchaseId: WRONG, contactId: 'c1' }))
    expect(data.purchaseId).toBe('tp1')
    expect(data.resumed).toBeUndefined()
    expect(mocks.inserted).toHaveBeenCalledTimes(1)
    const touched = trialUpdates().filter((u) => u.filters.some((f) => f[1] === 'id' && f[2] !== 'tp1'))
    expect(touched).toHaveLength(0)
    expect(trialUpdates().filter((u) => 'class_event_id' in u.patch)).toHaveLength(0)
  })
  it('TRIALLEAK.1: a malformed resume_purchase_id is a 400 before anything is read', async () => {
    expect((await POST(req({ ...BODY, resume_purchase_id: "x' or 1=1" }))).status).toBe(400)
    expect(mocks.contact).not.toHaveBeenCalled()
  })
  it("TRIALLEAK.1: a buyer who names their own open checkout gets that row and token back: no second row, no second order", async () => {
    mocks.reuse.mockResolvedValue({ row: OPEN_ROW, error: null })
    mocks.updated.mockImplementation(async (table, patch) => (table === 'trial_purchases' && 'class_event_id' in patch ? { data: [{ id: OPEN_ID }], error: null } : { error: null }))
    const r = await POST(req({ ...BODY, event_id: 'ev9', resume_purchase_id: OPEN_ID }))
    expect(r.status).toBe(200)
    expect((await r.json()).data).toEqual({
      purchaseId: OPEN_ID, resumed: true, amount_cents: 3900, currency: 'EUR', product_name: '2 Week Trial',
      checkout: { provider: 'revolut', token: 'tok-open', url: null, connectedAccountId: null },
    })
    expect(mocks.reuse).toHaveBeenCalledWith(expect.anything(), { purchaseId: OPEN_ID, contactId: 'c1', locationId: 'loc1', landingPath: 'stillorgan', pageId: null, membershipId: 'm1', planCode: 'p1', amountCents: 3900, currency: 'EUR' })
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
    // The class picked THIS time goes on the kept row, guarded on its studio and status.
    const keep = trialUpdates().find((u) => 'class_event_id' in u.patch)
    expect(keep.patch).toEqual({ class_event_id: 'ev9', class_name: 'S&C', class_starts_at: '2099-01-05T11:00:00.000Z', lead_event_id: 'lead-abcdefgh' })
    expect(keep.filters).toEqual(expect.arrayContaining([['eq', 'id', OPEN_ID], ['eq', 'contact_id', 'c1'], ['eq', 'location_id', 'loc1'], ['eq', 'status', 'awaiting_payment']]))
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'InitiateCheckout' }))
  })
  it('TRIALLEAK.1: no class this time clears the class on the kept row', async () => {
    mocks.reuse.mockResolvedValue({ row: OPEN_ROW, error: null })
    mocks.updated.mockImplementation(async (table, patch) => (table === 'trial_purchases' && 'class_event_id' in patch ? { data: [{ id: OPEN_ID }], error: null } : { error: null }))
    await POST(req({ ...BODY, resume_purchase_id: OPEN_ID }))
    expect(trialUpdates().find((u) => 'class_event_id' in u.patch).patch).toMatchObject({ class_event_id: null, class_name: null, class_starts_at: null })
  })
  it('TRIALLEAK.1: when the kept row cannot be updated (an error, or it moved on), or the read fails, a fresh row and order are made', async () => {
    mocks.reuse.mockResolvedValue({ row: OPEN_ROW, error: null })
    mocks.updated.mockImplementation(async (table, patch) => (table === 'trial_purchases' && 'class_event_id' in patch ? { data: null, error: { code: '57014' } } : { error: null }))
    expect((await (await POST(req({ ...BODY, resume_purchase_id: OPEN_ID }))).json()).data.purchaseId).toBe('tp1')
    mocks.updated.mockImplementation(async (table, patch) => (table === 'trial_purchases' && 'class_event_id' in patch ? { data: [], error: null } : { error: null }))
    expect((await (await POST(req({ ...BODY, resume_purchase_id: OPEN_ID }))).json()).data.purchaseId).toBe('tp1')
    mocks.reuse.mockResolvedValue({ row: null, error: { code: '57014' } })
    mocks.updated.mockResolvedValue({ error: null })
    expect((await (await POST(req({ ...BODY, resume_purchase_id: OPEN_ID }))).json()).data.purchaseId).toBe('tp1')
    expect(mocks.inserted).toHaveBeenCalledTimes(3)
    expect(mocks.payment).toHaveBeenCalledTimes(3)
  })
  it('TRIALLEAK.1: Hatch never looks for an open checkout (its URL is never stored)', async () => {
    mocks.state.contact.un1t_user_id = null
    const r = await POST(req({ ...HATCH_BODY, resume_purchase_id: OPEN_ID }))
    expect(r.status).toBe(200)
    expect(mocks.reuse).not.toHaveBeenCalled()
    expect(mocks.inserted).toHaveBeenCalledTimes(1)
  })
  it('TRIALLEAK.1: the row records utm_source, utm_medium and the in-app browser from the request', async () => {
    const FB = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]'
    await POST(req({ ...BODY, attribution: { ...BODY.attribution, utm_source: 'ig', utm_medium: 'paid' } }, { 'user-agent': FB }))
    expect(mocks.inserted.mock.calls[0][0].attribution).toMatchObject({ utm_source: 'ig', utm_medium: 'paid', in_app_browser: 'facebook', utm_campaign: 'c1' })
    await POST(req(BODY, { 'user-agent': 'Mozilla/5.0 (iPhone) Instagram 350.0.0.0' }))
    expect(mocks.inserted.mock.calls[1][0].attribution.in_app_browser).toBe('instagram')
    await POST(req(BODY, { 'user-agent': 'Mozilla/5.0 (Macintosh) Safari/605.1.15' }))
    expect(mocks.inserted.mock.calls[2][0].attribution.in_app_browser).toBeNull()
  })
  it('TRIALLEAK.1: an unfilled Meta macro is stored nowhere: not on the row, not on the contact', async () => {
    await POST(req({ ...BODY, attribution: { utm_campaign: '{{campaign.name}}', utm_content: 'real-ad', utm_term: '%7B%7Badset.id%7D%7D', utm_source: '{{site_source_name}}', ad_provider: 'meta', ad_external_id: '{{ad.id}}', fbp: 'fb.1.1.2' } }))
    const a = mocks.inserted.mock.calls[0][0].attribution
    expect(a).toMatchObject({ utm_content: 'real-ad', fbp: 'fb.1.1.2' })
    for (const k of ['utm_campaign', 'utm_term', 'utm_source', 'ad_external_id']) expect(k in a, k).toBe(false)
    const stamp = mocks.updated.mock.calls.find(([t, patch]) => t === 'contacts' && 'attributed_at' in patch)
    expect(stamp[1]).toMatchObject({ utm_content: 'real-ad', ad_provider: 'meta' })
    for (const k of ['utm_campaign', 'utm_term', 'ad_external_id']) expect(k in stamp[1], k).toBe(false)
  })
  it('UTMSOURCE.1: the contact gets utm_source and utm_medium first-touch, in their own write, before the ad stamp', async () => {
    await POST(req({ ...BODY, attribution: { ...BODY.attribution, utm_source: 'ig', utm_medium: 'paid' } }))
    const contactWrites = mocks.updated.mock.calls.filter(([t]) => t === 'contacts')
    const i = contactWrites.findIndex(([, patch]) => 'utm_source' in patch)
    const j = contactWrites.findIndex(([, patch]) => 'attributed_at' in patch)
    expect(i).toBeGreaterThan(-1)
    expect(i).toBeLessThan(j)
    const [, patch, filters] = contactWrites[i]
    expect(patch).toEqual({ utm_source: 'ig', utm_medium: 'paid' })
    expect(filters).toEqual([['eq', 'id', 'c1'], ['is', 'utm_source', null], ['is', 'utm_medium', null], ['is', 'attributed_at', null]])
    // The ad stamp is unchanged: it never carries source or medium.
    expect('utm_source' in contactWrites[j][1] || 'utm_medium' in contactWrites[j][1]).toBe(false)
  })
  it('UTMSOURCE.1: an organic visitor (source and medium, no ad signal) is tagged and is NOT made an ad lead', async () => {
    await POST(req({ ...BODY, attribution: { utm_source: 'instagram', utm_medium: 'bio', fbp: 'fb.1.1.2' } }))
    const contactWrites = mocks.updated.mock.calls.filter(([t]) => t === 'contacts')
    expect(contactWrites.find(([, patch]) => 'utm_source' in patch)[1]).toEqual({ utm_source: 'instagram', utm_medium: 'bio' })
    expect(contactWrites.some(([, patch]) => 'attributed_at' in patch || 'ad_provider' in patch)).toBe(false)
  })
  it('UTMSOURCE.1: no source or medium sends no such write, and an unfilled macro is never stamped', async () => {
    await POST(req(BODY))
    await POST(req({ ...BODY, attribution: { ...BODY.attribution, utm_source: '{{site_source_name}}' } }))
    expect(mocks.updated.mock.calls.some(([t, patch]) => t === 'contacts' && ('utm_source' in patch || 'utm_medium' in patch))).toBe(false)
  })
  it('UTMSOURCE.1: a failed source/medium write never costs the purchase', async () => {
    mocks.updated.mockImplementation(async (t, patch) => (t === 'contacts' && 'utm_source' in patch ? { error: { code: '42703' } } : { error: null }))
    const r = await POST(req({ ...BODY, attribution: { ...BODY.attribution, utm_source: 'ig' } }))
    expect(r.status).toBe(200)
    expect(mocks.inserted).toHaveBeenCalledTimes(1)
  })

  // ── Stillorgan: the trial-history gate, before any money ──
  it('Stillorgan: a buyer with a trial claim gets trial_used and no row, no checkout', async () => {
    mocks.state.rows.glofox_trial_claims = [{ id: 'claim1' }]
    const r = await POST(req(BODY))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: false, code: 'trial_used', error: 'You have had a trial.', help: { cta_label: 'Help me' } })
    // the lead is still captured, against Stillorgan
    expect(mocks.contact).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'loc1' }))
    expect(mocks.deal).toHaveBeenCalled()
    // the history read is scoped to Stillorgan and keyed on the contact's Glofox member id
    const claimRead = mocks.read.mock.calls.find(([t]) => t === 'glofox_trial_claims')
    expect(filterValue(claimRead[1], 'location_id')).toBe('loc1')
    expect(filterValue(claimRead[1], 'glofox_member_id')).toBe('g1')
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    // the captured lead still reaches Meta: Lead only, sharing the browser's id
    expect(mocks.capi).toHaveBeenCalledTimes(1)
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'Lead', eventId: 'lead-abcdefgh', locationId: 'loc1', externalId: 'c1' }))
    expect(mocks.capi).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'InitiateCheckout' }))
  })
  it('Stillorgan: 503 on an unreadable history', async () => {
    mocks.state.errors.glofox_trial_claims = { code: '57014' }
    const r = await POST(req(BODY))
    expect(r.status).toBe(503)
    expect((await r.json()).code).toBe('unavailable')
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
  })
  it('Stillorgan: 503 when the matched contact cannot be re-read', async () => {
    mocks.read.mockImplementation(async (table, filters) => (table === 'contacts' ? { data: null, error: { code: '57014' } } : readFixture(table, filters)))
    const r = await POST(req(BODY))
    expect(r.status).toBe(503)
    expect((await r.json()).code).toBe('unavailable')
    expect(mocks.read.mock.calls.some(([t]) => t === 'glofox_trial_claims')).toBe(false)
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
  })
  it("Stillorgan: a clean buyer still gets the Revolut checkout (today's shape)", async () => {
    const r = await POST(req(BODY))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: true, data: {
      purchaseId: 'tp1', checkout: { provider: 'revolut', token: 'tok', url: null }, amount_cents: 3900, currency: 'EUR', product_name: '2 Week Trial',
    } })
    expect(mocks.rateLimit).toHaveBeenCalledWith(expect.anything(), 'trialbuy:stillorgan:1.2.3.4', { max: 8, windowMs: 15 * 60_000 })
    const row = mocks.inserted.mock.calls[0][0]
    expect(row).toMatchObject({ location_id: 'loc1', landing_path: 'stillorgan', membership_id: 'm1', plan_code: 'p1', duration_days: 14, status: 'awaiting_payment' })
    expect(row).not.toHaveProperty('payment_provider')
    expect(row).not.toHaveProperty('un1t_product_id')
    expect(row).not.toHaveProperty('terms_accepted_at')
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ purchase: expect.objectContaining({ id: 'tp1' }), location: expect.objectContaining({ id: 'loc1' }), amountCents: 3900, currency: 'EUR' }))
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.legal).not.toHaveBeenCalled()
  })

  it('a Stillorgan buyer from /stillorgan has the Revolut order return there', async () => {
    const r = await POST(req({ ...BODY, return_path: '/stillorgan' }))
    expect(r.status).toBe(200)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ returnPath: '/stillorgan' }))
  })
  it("a studio slug of the host's org is accepted; another org's or an unknown path is /trial (read once, scoped to the host's org, live studio pages only)", async () => {
    mocks.state.studioSlugs = ['stillorgan', 'dundrum']
    await POST(req({ ...BODY, return_path: '/dundrum' }))
    expect(mocks.payment).toHaveBeenLastCalledWith(expect.objectContaining({ returnPath: '/dundrum' }))
    expect(mocks.state.studioSlugReads).toBe(1)
    const read = mocks.read.mock.calls.find(([t, f]) => t === 'landing_pages' && f.some((x) => x[1] === 'kind'))
    expect(read[1]).toContainEqual(['eq', 'organization_id', 'org-un1t'])
    expect(read[1]).toContainEqual(['eq', 'kind', 'studio'])
    expect(read[1]).toContainEqual(['eq', 'publish_state', 'live'])
    await POST(req({ ...BODY, return_path: '/hatch-street' }))
    expect(mocks.payment).toHaveBeenLastCalledWith(expect.objectContaining({ returnPath: '/trial' }))
    await POST(req({ ...BODY, return_path: '/50plus' }))
    expect(mocks.payment).toHaveBeenLastCalledWith(expect.objectContaining({ returnPath: '/trial' }))
  })
  it('a failed studio-slug read never fails the purchase: the return path is /trial', async () => {
    mocks.state.studioSlugsError = new Error('db')
    const r = await POST(req({ ...BODY, return_path: '/stillorgan' }))
    expect(r.status).toBe(200)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ returnPath: '/trial' }))
  })
  it('a body with no return_path, or /trial, reads no studio pages', async () => {
    await POST(req(BODY))
    await POST(req({ ...BODY, return_path: '/trial' }))
    expect(mocks.state.studioSlugReads).toBeUndefined()
  })
  it('an unknown return_path falls back to /trial', async () => {
    const r = await POST(req({ ...BODY, return_path: '/evil' }))
    expect(r.status).toBe(200)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ returnPath: '/trial' }))
  })
  it('a body with no return_path keeps the Revolut order on /trial', async () => {
    await POST(req(BODY))
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ returnPath: '/trial' }))
  })
  it('a Hatch buyer from /hatch-street is sent back there by un1t.online', async () => {
    mocks.inserted.mockImplementation(async (row) => ({ data: { id: 'tp9', ...row }, error: null }))
    const r = await POST(req({ ...HATCH_BODY, return_path: '/hatch-street' }))
    expect(r.status).toBe(200)
    expect(mocks.checkout).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      successUrl: 'https://www.un1tdublin.com/hatch-street?purchase=tp9&studio=hatch&paid=1',
      cancelUrl: 'https://www.un1tdublin.com/hatch-street?purchase=tp9&studio=hatch&cancelled=1',
    }))
  })

  // ── Hatch Street: un1t.online's hosted checkout, never a CRM charge ──
  it('Hatch: terms_required without the tick, and the payload names the Hatch legal paths', async () => {
    const r = await POST(req({ ...HATCH_BODY, terms_accepted: undefined }))
    expect(r.status).toBe(400)
    const j = await r.json()
    expect(j).toMatchObject({ success: false, code: 'terms_required', error: 'Tick the Hatch page terms.' })
    expect(j.terms).toMatchObject({
      required: true,
      terms_url: '/legal/un1t/hatch-street/terms',
      waiver_url: '/legal/un1t/hatch-street/waiver',
      label: expect.stringContaining('UN1T Hatch Street'),
    })
    expect(mocks.contact).not.toHaveBeenCalled()
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    // funnel_enabled is not the gate: writes on with the funnel off still asks for the tick
    mocks.state.locations.loc2.settings = { un1t_online: { writes_enabled: true, funnel_enabled: false } }
    expect((await (await POST(req({ ...HATCH_BODY, terms_accepted: undefined }))).json()).code).toBe('terms_required')
  })
  it('Hatch: writes off is not_configured before the lead capture, with or without the tick', async () => {
    mocks.state.locations.loc2.settings = { un1t_online: { writes_enabled: false, funnel_enabled: true } }
    for (const body of [HATCH_BODY, { ...HATCH_BODY, terms_accepted: undefined }]) {
      const r = await POST(req(body))
      expect(r.status).toBe(400)
      expect((await r.json()).code).toBe('not_configured')
    }
    expect(mocks.contact).not.toHaveBeenCalled()
    expect(mocks.deal).not.toHaveBeenCalled()
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.legal).not.toHaveBeenCalled()
    expect(mocks.capi).not.toHaveBeenCalled()
  })
  it('Hatch: an active member gets active_member and no un1t.online call', async () => {
    mocks.state.rows.contact_studios = [{ id: 'cm1' }]
    const r = await POST(req(HATCH_BODY))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: false, code: 'active_member', error: 'You are already a member.', help: { cta_label: 'Help me' } })
    expect(mocks.contact).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'loc2' }))
    const read = mocks.read.mock.calls.find(([t]) => t === 'contact_studios')
    expect(filterValue(read[1], 'location_id')).toBe('loc2')
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.payment).not.toHaveBeenCalled()
    expect(mocks.capi).toHaveBeenCalledTimes(1)
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'Lead', eventId: 'lead-abcdefgh', locationId: 'loc2', externalId: 'c1' }))
    expect(mocks.capi).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'InitiateCheckout' }))
  })
  it('Hatch: 503 on an unreadable membership read, no row, no un1t.online call', async () => {
    mocks.state.errors.un1t_subscriptions = { code: '57014' }
    const r = await POST(req(HATCH_BODY))
    expect(r.status).toBe(503)
    expect((await r.json()).code).toBe('unavailable')
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })
  it('Hatch: account + checkout → redirect_url, row stamped un1t_user_id and un1t_ledger_id, origin web_trial, success URL on /trial with the row id', async () => {
    mocks.inserted.mockImplementation(async (row) => ({ data: { id: 'tp9', ...row }, error: null }))
    const r = await POST(req(HATCH_BODY))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: true, data: {
      purchaseId: 'tp9', redirect_url: 'https://pay.un1t.online/s/abc', amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial',
    } })
    expect(mocks.rateLimit).toHaveBeenCalledWith(expect.anything(), 'trialbuy:hatch-street:1.2.3.4', { max: 8, windowMs: 15 * 60_000 })
    // the lead capture runs against Hatch
    expect(mocks.contact).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'loc2', email: 'ava@example.com' }))
    expect(mocks.tag).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ locationId: 'loc2' }))
    expect(mocks.consent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ locationId: 'loc2', source: 'paid_trial' }))
    expect(mocks.deal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ locationId: 'loc2' }))
    // the row: un1t.online provider, the mirrored price, no Glofox ids, the acceptance recorded
    const row = mocks.inserted.mock.calls[0][0]
    expect(row).toMatchObject({
      location_id: 'loc2', contact_id: 'c1', landing_path: 'hatch-street', status: 'awaiting_payment',
      payment_provider: 'un1t_online', un1t_product_id: HATCH_PRODUCT_ID, membership_id: null, plan_code: null,
      amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial', duration_days: 14,
      terms_source: 'website', terms_version: 'terms:1|waiver:2',
    })
    expect(Number.isNaN(Date.parse(row.terms_accepted_at))).toBe(false)
    expect(mocks.legal).toHaveBeenCalledWith(expect.anything(), 'loc2')
    // the account: the contact re-read by id, the row as the request (it carries the terms), origin web_trial
    expect(mocks.ensureAccount).toHaveBeenCalledWith(expect.anything(), {
      locationId: 'loc2', organizationId: 'org1',
      contact: expect.objectContaining({ id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', phone: '0851234567' }),
      request: expect.objectContaining({ id: 'tp9', terms_accepted_at: row.terms_accepted_at, terms_source: 'website', terms_version: 'terms:1|waiver:2' }),
      origin: 'web_trial', originRef: 'tp9', actor: null,
    })
    // the checkout: the block's product, the row-keyed idempotency key, URLs on the customer host's /trial
    expect(mocks.baseUrl).toHaveBeenCalledWith(expect.anything(), 'loc2')
    expect(mocks.checkout).toHaveBeenCalledWith(expect.anything(), {
      locationId: 'loc2', userId: 'u-77', productId: HATCH_PRODUCT_ID,
      successUrl: 'https://www.un1tdublin.com/trial?purchase=tp9&studio=hatch&paid=1',
      cancelUrl: 'https://www.un1tdublin.com/trial?purchase=tp9&studio=hatch&cancelled=1',
      idempotencyKey: 'trial_purchase:tp9:r0', origin: 'web_trial', originRef: 'tp9', actor: null,
    })
    // the stamps, in order, each scoped to the row and the studio; the URL is never stored
    const ups = trialUpdates()
    expect(ups.map((u) => u.patch)).toEqual([{ un1t_user_id: 'u-77' }, { un1t_ledger_id: 'led-1' }])
    for (const u of ups) {
      expect(filterValue(u.filters, 'id')).toBe('tp9')
      expect(filterValue(u.filters, 'location_id')).toBe('loc2')
      expect(JSON.stringify(u.patch)).not.toContain('pay.un1t.online')
    }
    expect(mocks.ensureAccount.mock.invocationCallOrder[0]).toBeLessThan(mocks.checkout.mock.invocationCallOrder[0])
    // Meta: Lead + InitiateCheckout to Hatch's dataset
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'Lead', locationId: 'loc2' }))
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'InitiateCheckout', eventId: 'trialcheckout-lead-abcdefgh', locationId: 'loc2', value: 39 }))
    expect(mocks.capi).toHaveBeenCalledTimes(2)
    expect(mocks.alert).not.toHaveBeenCalled()
  })
  it('Hatch: a refused checkout files help_requested and alerts staff', async () => {
    mocks.checkout.mockRejectedValue(new Un1tWriteRefused('purchase_limit_reached', 'already bought', { verdict: 'refused', retryable: false }))
    const r = await POST(req(HATCH_BODY))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ success: false, code: 'help_filed', error: 'The Hatch team will call you.' })
    const ups = trialUpdates()
    expect(ups.at(-1).patch).toEqual({ status: 'help_requested', last_error: 'un1t_checkout_refused: purchase_limit_reached' })
    expect(filterValue(ups.at(-1).filters, 'id')).toBe('tp1')
    expect(mocks.alert).toHaveBeenCalledTimes(1)
    expect(mocks.alert).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ id: 'tp1', status: 'help_requested', last_error: 'un1t_checkout_refused: purchase_limit_reached' }),
      // PUSHTEXT.1 — the card was filed, so the push is the Approvals sweep's
      'un1t_checkout_refused', 'purchase_limit_reached', { cardMissing: false })
    expect(mocks.capi).toHaveBeenCalledTimes(1)
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'Lead', eventId: 'lead-abcdefgh', locationId: 'loc2', externalId: 'c1' }))
    expect(mocks.capi).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: 'InitiateCheckout' }))
  })
  it('Hatch: a retry answer marks the row failed and answers 503', async () => {
    mocks.ensureAccount.mockResolvedValue({ kind: 'retry', code: 'UN1T_RATE_BUDGET' })
    const r = await POST(req(HATCH_BODY))
    expect(r.status).toBe(503)
    expect((await r.json()).code).toBe('unavailable')
    expect(trialUpdates().map((u) => u.patch)).toEqual([{ status: 'failed', last_error: 'UN1T_RATE_BUDGET' }])
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.alert).not.toHaveBeenCalled()

    // a retryable refusal from the checkout is the same answer
    vi.clearAllMocks()
    mocks.ensureAccount.mockResolvedValue({ kind: 'existing', un1tUserId: 'u-77', executingContactId: 'c1' })
    mocks.checkout.mockRejectedValue(new Un1tWriteRefused('UN1T_RATE_BUDGET', 'busy', { verdict: 'refused', retryable: true }))
    mocks.inserted.mockImplementation(async (row) => ({ data: { id: 'tp2', ...row }, error: null }))
    mocks.updated.mockResolvedValue({ error: null })
    mocks.rateLimit.mockResolvedValue({ allowed: true })
    mocks.contact.mockResolvedValue('c1')
    const again = await POST(req(HATCH_BODY))
    expect(again.status).toBe(503)
    expect(trialUpdates().map((u) => u.patch)).toEqual([{ un1t_user_id: 'u-77' }, { status: 'failed', last_error: 'UN1T_RATE_BUDGET' }])
    expect(mocks.alert).not.toHaveBeenCalled()
  })
  it('Hatch: never calls the Revolut payment helper', async () => {
    // success, a refused account and a retry: none of them reach Revolut
    await POST(req(HATCH_BODY))
    mocks.ensureAccount.mockResolvedValueOnce({ kind: 'card', reason: 'account_ambiguous' })
    const carded = await POST(req(HATCH_BODY))
    expect((await carded.json()).code).toBe('help_filed')
    expect(trialUpdates().at(-1).patch).toEqual({ status: 'help_requested', last_error: 'un1t_account_refused: account_ambiguous' })
    mocks.ensureAccount.mockResolvedValueOnce({ kind: 'retry', code: 'UN1T_RATE_LIMITED' })
    await POST(req(HATCH_BODY))
    expect(mocks.payment).not.toHaveBeenCalled()
    // and a Hatch payment-settings shape that Revolut would refuse is not a reason to refuse here
    mocks.state.locations.loc2.settings = { ...mocks.state.locations.loc2.settings, payments: { provider: 'stripe_connect' } }
    const r = await POST(req(HATCH_BODY))
    expect(r.status).toBe(200)
    expect(mocks.payment).not.toHaveBeenCalled()
  })
})

// PAGES.1 — `page` + `studio`: the studio's entry is built from the page's
// studio row (its merged paid_trial block, its location embed), the price is
// the row's (Hatch: the mirrored product's), the attribution the row's, and
// the row records the page. The body's studio key and any price are ignored.
describe('POST /api/public/trial-purchases — page (PAGES.1)', () => {
  const hatchRow = (settings = { un1t_online: { writes_enabled: true } }) => ({
    page_id: 'page-trial', location_id: 'loc2', enabled: true, sort_order: 1,
    offer: { un1t_product_id: HATCH_PRODUCT_ID }, attribution: { lead_source: 'meta_trial_hatch' },
    locations: { id: 'loc2', name: 'UN1T Hatch Street', membership_source: 'un1t_online', settings },
  })
  const pageOk = (studioRow, blocks, extra = {}) => ({
    ok: true, pageId: 'page-trial', page: { id: 'page-trial', slug: 'trial', offer_type: 'paid_trial' }, studioRow,
    locationId: studioRow.location_id, publicPath: studioRow.location_id === 'loc2' ? 'hatch-street' : 'stillorgan', blocks,
    attribution: { tag: studioRow.location_id === 'loc2' ? 'hatch-street-trial' : 'stillorgan-trial', lead_source: studioRow.attribution.lead_source || 'meta_trial' },
    ...extra,
  })

  it("?page=trial&studio=hatch-street buys Hatch's product and stamps page_id", async () => {
    const row = hatchRow()
    resolvePublicPageRequest.mockResolvedValueOnce(pageOk(row, [{ id: 'pt', type: 'paid_trial', heading: 'H', duration_days: 14, product_name: 'The UN1T Trial', un1t_product_id: HATCH_PRODUCT_ID }]))
    const r = await POST(req({ ...HATCH_BODY, studio: 'hatch-street', page: 'trial', price_cents: 1, amount_cents: 1, tag: 'evil' }))
    expect(r.status).toBe(200)
    expect(resolvePublicPageRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ page: 'trial', studio: 'hatch-street' }))
    expect(mocks.rateLimit).toHaveBeenCalledWith(expect.anything(), 'trialbuy:hatch-street:1.2.3.4', { max: 8, windowMs: 15 * 60_000 })
    expect(mocks.inserted.mock.calls[0][0]).toMatchObject({
      page_id: 'page-trial', location_id: 'loc2', landing_path: 'hatch-street', payment_provider: 'un1t_online',
      un1t_product_id: HATCH_PRODUCT_ID, amount_cents: 3900,
    })
    expect(mocks.tag).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tag: 'hatch-street-trial' }))
    expect(mocks.updated).toHaveBeenCalledWith('contacts', { lead_source: 'meta_trial_hatch' }, expect.anything())
    expect(mocks.payment).not.toHaveBeenCalled()
  })

  it('a Glofox studio on the page buys at the row price through Revolut', async () => {
    const row = { page_id: 'page-trial', location_id: 'loc1', enabled: true, sort_order: 0, offer: {}, attribution: {}, locations: { id: 'loc1', name: 'Stillorgan', membership_source: 'glofox', settings: {} } }
    resolvePublicPageRequest.mockResolvedValueOnce(pageOk(row, [{ ...SELLABLE[0], price_cents: 4900 }]))
    const r = await POST(req({ ...BODY, page: 'trial', studio: 'stillorgan' }))
    expect(r.status).toBe(200)
    expect(mocks.inserted.mock.calls[0][0]).toMatchObject({ page_id: 'page-trial', location_id: 'loc1', amount_cents: 4900, membership_id: 'm1', landing_path: 'stillorgan' })
    expect(mocks.payment).toHaveBeenCalled()
  })

  it("a studio page's purchase is priced from the studio page's row, even with the /trial page unpublished", async () => {
    // The card on /stillorgan posts { page: 'stillorgan', studio: 'stillorgan' }; the resolver answers the studio page.
    const row = { page_id: 'page-studio', location_id: 'loc1', enabled: true, sort_order: 0, offer: { membership_id: 'm9', plan_code: 'p9', price_cents: 5900, product_name: 'Studio Page Trial' }, attribution: {}, locations: { id: 'loc1', name: 'Stillorgan', membership_source: 'glofox', settings: {} } }
    mocks.state.noTrialPage = true
    resolvePublicPageRequest.mockResolvedValueOnce({
      ok: true, pageId: 'page-studio', page: { id: 'page-studio', slug: 'stillorgan', kind: 'studio', offer_type: 'paid_trial' }, studioRow: row,
      locationId: 'loc1', publicPath: 'stillorgan', blocks: [{ id: 'pt', type: 'paid_trial', duration_days: 14, ...row.offer }],
      // A studio page's attribution holds only the row's own values (none here).
      attribution: {}, terms: {},
    })
    const r = await POST(req({ ...BODY, page: 'stillorgan', studio: 'stillorgan', price_cents: 1 }))
    expect(r.status).toBe(200)
    expect(resolvePublicPageRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ page: 'stillorgan', studio: 'stillorgan' }))
    expect(mocks.inserted.mock.calls[0][0]).toMatchObject({ page_id: 'page-studio', location_id: 'loc1', amount_cents: 5900, membership_id: 'm9', plan_code: 'p9', landing_path: 'stillorgan' })
    // Nothing read the trial page: the studio page's own row priced it.
    expect(mocks.read.mock.calls.some(([t, f]) => t === 'landing_pages' && f.some((x) => x[1] === 'slug' && x[2] === 'trial'))).toBe(false)
    expect(mocks.read.mock.calls.some(([t]) => t === 'landing_page_studios')).toBe(false)
    expect(mocks.payment).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 5900 }))
    // Spec §9: paidTrialConfigFromBlocks' defaults, as before PAGES.1 (never stillorgan-stillorgan).
    expect(mocks.tag).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tag: 'stillorgan-trial' }))
    expect(mocks.updated).toHaveBeenCalledWith('contacts', { lead_source: 'meta_trial' }, expect.anything())
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventSourceUrl: 'https://www.un1tdublin.com/trial' }))
  })

  it('the terms tick on a page uses the studio terms wording', async () => {
    resolvePublicPageRequest.mockResolvedValueOnce(pageOk(hatchRow(), [{ id: 'pt', type: 'paid_trial', duration_days: 14, product_name: 'The UN1T Trial', un1t_product_id: HATCH_PRODUCT_ID }]))
    const r = await POST(req({ ...HATCH_BODY, terms_accepted: undefined, page: 'trial', studio: 'hatch-street' }))
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ code: 'terms_required', error: 'Tick the Hatch page terms.' })
  })

  it('refusals: not_found 404, studio_required 400, unreadable 503, a non-trial page 404, a page with nothing for sale not_configured', async () => {
    resolvePublicPageRequest.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    expect((await POST(req({ ...BODY, page: 'trial', studio: 'galway' }))).status).toBe(404)
    resolvePublicPageRequest.mockResolvedValueOnce({ ok: false, reason: 'studio_required' })
    expect((await POST(req({ ...BODY, studio: undefined, page: 'trial' }))).status).toBe(400)
    resolvePublicPageRequest.mockResolvedValueOnce({ ok: false, reason: 'unreadable' })
    expect((await POST(req({ ...BODY, page: 'trial' }))).status).toBe(503)
    resolvePublicPageRequest.mockResolvedValueOnce(pageOk(hatchRow(), [{ type: 'corp_promo' }], { page: { id: 'p', slug: 'corp', offer_type: 'promo_credits' } }))
    expect((await POST(req({ ...BODY, page: 'corp' }))).status).toBe(404)
    resolvePublicPageRequest.mockResolvedValueOnce(pageOk(hatchRow({ un1t_online: { writes_enabled: false } }), [{ id: 'pt', type: 'paid_trial', un1t_product_id: HATCH_PRODUCT_ID }]))
    const off = await POST(req({ ...HATCH_BODY, page: 'trial', studio: 'hatch-street' }))
    expect(off.status).toBe(400)
    expect((await off.json()).code).toBe('not_configured')
    expect(mocks.contact).not.toHaveBeenCalled()
    expect(mocks.inserted).not.toHaveBeenCalled()
  })
})

// HATCHTRACK.1 — what the checkout request keeps for the Purchase, and the
// first touch a later attempt takes from the buyer's own earlier row.
describe('POST /api/public/trial-purchases — HATCHTRACK.1 tracking', () => {
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
  const PRIOR_ID = '44444444-4444-4444-8444-444444444444'
  const priorRead = (attribution, seen = []) => async (table, filters, mode) => {
    if (table === 'trial_purchases' && filterValue(filters, 'id') === PRIOR_ID) {
      seen.push(filters)
      return { data: attribution === undefined ? null : { id: PRIOR_ID, attribution }, error: null }
    }
    return readFixture(table, filters, mode)
  }

  it("the row keeps the request's IP address and user agent for the Purchase, at both studios", async () => {
    await POST(req(BODY, { 'user-agent': UA }))
    expect(mocks.inserted.mock.calls[0][0].attribution).toMatchObject({ client_ip: '1.2.3.4', client_user_agent: UA })
    await POST(req(HATCH_BODY, { 'user-agent': UA }))
    expect(mocks.inserted.mock.calls[1][0].attribution).toMatchObject({ client_ip: '1.2.3.4', client_user_agent: UA, fbc: 'fb.1.xyz', fbp: 'fb.1.1.2' })
  })

  it('a user agent is cut to 512 characters and a missing one is not stored', async () => {
    await POST(req(BODY, { 'user-agent': 'x'.repeat(2000) }))
    expect(mocks.inserted.mock.calls[0][0].attribution.client_user_agent).toHaveLength(512)
    await POST(req(BODY, { 'user-agent': '' }))
    expect(mocks.inserted.mock.calls[1][0].attribution).not.toHaveProperty('client_user_agent')
  })

  it('no answer of this route carries them', async () => {
    for (const body of [BODY, HATCH_BODY]) {
      const text = JSON.stringify(await (await POST(req(body, { 'user-agent': UA }))).json())
      expect(text).not.toContain('1.2.3.4')
      expect(text).not.toContain('AppleWebKit')
      expect(text).not.toContain('attribution')
    }
  })

  it("a second attempt with no click id takes the first touch from the buyer's own earlier row, and the events of this request carry it", async () => {
    const seen = []
    mocks.read.mockImplementation(priorRead({ fbc: 'fb.1.111.FIRSTCLICK', fbp: 'fb.1.9.9', utm_campaign: 'reset', utm_source: 'ig', ad_provider: 'meta', ad_external_id: 'ad1', client_ip: '9.9.9.9', client_user_agent: 'OldAgent', in_app_browser: 'instagram' }, seen))
    const r = await POST(req({ ...HATCH_BODY, attribution: undefined, resume_purchase_id: PRIOR_ID }, { 'user-agent': UA }))
    expect(r.status).toBe(200)
    // The earlier row is read by its id AND this contact AND this studio: an id alone finds nothing.
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual(expect.arrayContaining([['eq', 'id', PRIOR_ID], ['eq', 'contact_id', 'c1'], ['eq', 'location_id', 'loc2']]))
    const a = mocks.inserted.mock.calls[0][0].attribution
    expect(a).toMatchObject({ fbc: 'fb.1.111.FIRSTCLICK', fbp: 'fb.1.9.9', utm_campaign: 'reset', utm_source: 'ig', ad_provider: 'meta', ad_external_id: 'ad1' })
    // The browser details are this request's own, never the earlier row's.
    expect(a).toMatchObject({ client_ip: '1.2.3.4', client_user_agent: UA, in_app_browser: null })
    for (const name of ['Lead', 'InitiateCheckout']) {
      expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventName: name, fbc: 'fb.1.111.FIRSTCLICK', fbp: 'fb.1.9.9', clientIp: '1.2.3.4', userAgent: UA }))
    }
  })

  it("this request's own values win over the earlier row's", async () => {
    mocks.read.mockImplementation(priorRead({ fbc: 'fb.1.111.OLD', fbp: 'fb.1.9.9', utm_campaign: 'old' }))
    await POST(req({ ...HATCH_BODY, resume_purchase_id: PRIOR_ID }))
    expect(mocks.inserted.mock.calls[0][0].attribution).toMatchObject({ fbc: 'fb.1.xyz', fbp: 'fb.1.1.2', utm_campaign: 'c1' })
  })

  it("an earlier row that is not this buyer's (the read finds none), or a read that fails, changes nothing and still sells", async () => {
    mocks.read.mockImplementation(priorRead(undefined))
    expect((await POST(req({ ...HATCH_BODY, attribution: undefined, resume_purchase_id: PRIOR_ID }))).status).toBe(200)
    expect(mocks.inserted.mock.calls[0][0].attribution.fbc).toBeUndefined()
    mocks.read.mockImplementation(async (table, filters, mode) => (table === 'trial_purchases' && filterValue(filters, 'id') === PRIOR_ID
      ? { data: null, error: { code: 'XX000' } }
      : readFixture(table, filters, mode)))
    expect((await POST(req({ ...HATCH_BODY, attribution: undefined, resume_purchase_id: PRIOR_ID }))).status).toBe(200)
    expect(mocks.inserted).toHaveBeenCalledTimes(2)
  })

  // RESUMESOURCE.1 — a sale recovered by the follow-up keeps the ad that brought the buyer.
  it("a buyer back on the follow-up link takes the followed-up checkout's source, named as origin_purchase_id", async () => {
    const seen = []
    mocks.read.mockImplementation(priorRead({ utm_source: 'tiktok', utm_medium: 'paid_social', utm_campaign: 'stillorgan-14-day-reset', utm_content: 'NoPlan', ad_provider: 'tiktok', client_ip: '9.9.9.9' }, seen))
    const r = await POST(req({ ...BODY, attribution: { utm_source: 'crm', utm_medium: 'email', utm_campaign: 'trial-abandoned', ad_provider: 'meta' }, origin_purchase_id: PRIOR_ID }, { 'user-agent': UA }))
    expect(r.status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual(expect.arrayContaining([['eq', 'id', PRIOR_ID], ['eq', 'contact_id', 'c1']]))
    const a = mocks.inserted.mock.calls[0][0].attribution
    expect(a).toMatchObject({ utm_source: 'tiktok', utm_medium: 'paid_social', utm_campaign: 'stillorgan-14-day-reset', utm_content: 'NoPlan', ad_provider: 'tiktok', recovered_via: 'email', client_ip: '1.2.3.4' })
  })

  it('on the follow-up link with nothing to take back, the sale is the follow-up\'s and no ad is invented', async () => {
    mocks.read.mockImplementation(priorRead(undefined))
    await POST(req({ ...BODY, attribution: { utm_source: 'crm', utm_medium: 'email', utm_campaign: 'trial-abandoned', ad_provider: 'meta' }, origin_purchase_id: PRIOR_ID }))
    const a = mocks.inserted.mock.calls[0][0].attribution
    expect(a).toMatchObject({ utm_source: 'crm', utm_medium: 'email', recovered_via: 'email' })
    expect(a).not.toHaveProperty('utm_campaign')
    expect(a).not.toHaveProperty('ad_provider')
  })

  it('origin_purchase_id is ignored off the follow-up link, and a malformed one is a 400', async () => {
    const seen = []
    mocks.read.mockImplementation(priorRead({ utm_source: 'tiktok', ad_provider: 'tiktok' }, seen))
    await POST(req({ ...BODY, attribution: { utm_source: 'ig', utm_campaign: 'c1' }, origin_purchase_id: PRIOR_ID }))
    expect(seen).toHaveLength(0)
    expect(mocks.inserted.mock.calls[0][0].attribution).toMatchObject({ utm_source: 'ig', utm_campaign: 'c1' })
    expect((await POST(req({ ...BODY, origin_purchase_id: "x' or 1=1" }))).status).toBe(400)
  })

  it('without a resume_purchase_id no earlier row is ever read (an email or phone alone inherits nothing)', async () => {
    const seen = []
    mocks.read.mockImplementation(async (table, filters, mode) => {
      if (table === 'trial_purchases' && filterValue(filters, 'id') !== undefined) seen.push(filters)
      return readFixture(table, filters, mode)
    })
    await POST(req({ ...HATCH_BODY, attribution: undefined }))
    expect(seen).toHaveLength(0)
  })
})

describe('TIKTOKEVENTS.1 — the checkout, told to TikTok from the server', () => {
  it('sends nothing and stores no marker when the browser sent no tiktok field', async () => {
    await POST(req(BODY))
    expect(mocks.tiktok).not.toHaveBeenCalled()
    const row = mocks.inserted.mock.calls[0][0]
    expect(row.attribution.tt_consent).toBeUndefined()
    expect(row.attribution.ttclid).toBeUndefined()
  })
  it('sends the checkout under the browser Pixel\'s event id and keeps the ids for the Purchase', async () => {
    await POST(req({ ...BODY, tiktok: { ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij' } }))
    expect(mocks.tiktok).toHaveBeenCalledTimes(1)
    expect(mocks.tiktok.mock.calls[0][0]).toMatchObject({
      consent: true, eventName: 'InitiateCheckout', eventId: 'trialcheckout-lead-abcdefgh',
      ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij', clientIp: '1.2.3.4',
    })
    expect(mocks.inserted.mock.calls[0][0].attribution).toMatchObject({ tt_consent: true, ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij' })
  })
  it('an id that does not look like one is dropped, never a 400', async () => {
    const r = await POST(req({ ...BODY, tiktok: { ttclid: '<bad id>' } }))
    expect(r.status).toBe(200)
    expect(mocks.tiktok.mock.calls[0][0].ttclid).toBeUndefined()
    expect(mocks.inserted.mock.calls[0][0].attribution.ttclid).toBeUndefined()
  })
})
