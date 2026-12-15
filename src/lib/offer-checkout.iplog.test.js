// IPLOG.1 — an offer bought through un1t.online knows its buyer's contact when
// the checkout starts, so that is when the address goes on the contact's IP
// log (a Revolut-rail buyer is linked only once paid: offer-purchase-paid.js).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

let db
const LOC = 'a0000000-0000-4000-8000-000000000001'
const OFFER = 'd0000000-0000-4000-8000-000000000001'
const CONTACT = 'cccccccc-0000-4000-8000-000000000001'

const m = vi.hoisted(() => ({ start: vi.fn(), ipLog: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/revolut', () => ({ createOrder: vi.fn(async ({ idempotencyKey }) => ({ id: `order-${idempotencyKey}`, token: 'tok' })) }))
vi.mock('@/lib/offer-purchase-conversion', () => ({ sendOfferCheckoutConversions: vi.fn() }))
vi.mock('@/lib/offer-checkout-un1t', () => ({ startUn1tOfferCheckout: m.start }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => CONTACT) }))
vi.mock('@/lib/un1t-online-legal', () => ({ readUn1tLegalDocs: vi.fn(async () => ({ version: 'v1' })) }))
vi.mock('@/lib/landing-pages', async (orig) => ({ ...(await orig()), studioTermsCopy: vi.fn(async () => ({})) }))
vi.mock('@/lib/contact-ip-log', () => ({ recordContactIp: m.ipLog }))
vi.mock('@/lib/offer-studios', async (orig) => ({
  ...(await orig()),
  offerRail: vi.fn(() => m.rail),
  resolveOfferStudio: vi.fn(async () => ({
    studio: { key: 'teststudio' },
    location: { id: LOC, name: 'Test Studio', membership_source: 'un1t_online', settings: { un1t_online: { writes_enabled: true } } },
  })),
}))

const { handleOfferCheckout } = await import('./offer-checkout.js')

const checkout = (headers = {}) => handleOfferCheckout(
  new Request('http://localhost/api/public/offers/teststudio/pack/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7', 'user-agent': 'UA/1', ...headers },
    body: JSON.stringify({ name: 'Test Buyer', email: 'buyer@example.test', phone: '0850000000', terms_accepted: true }),
  }),
  { studio: 'teststudio', slug: 'pack' },
)

beforeEach(() => {
  vi.clearAllMocks()
  m.rail = 'un1t_online'
  m.start.mockResolvedValue({ kind: 'redirect', checkoutUrl: 'https://pay.example.test/s/abc' })
  m.ipLog.mockResolvedValue(true)
  db = createFakeDb({
    tables: {
      sale_offers: [{
        id: OFFER, location_id: LOC, slug: 'pack', category: 'pack', name: 'Ten classes', bonus_headline: '+2', price_cents: 10000, currency: 'EUR',
        active: true, starts_at: '2026-01-01T00:00:00Z', ends_at: null, un1t_product_id: 'prod-1', stock_limit: null,
      }],
      un1t_products: [{ location_id: LOC, un1t_id: 'prod-1', price_cents: 10000 }],
      contacts: [{ id: CONTACT, email: 'buyer@example.test', name: 'Test Buyer', location_id: LOC }],
      offer_purchases: [],
    },
    rpc: { rate_limit_hit: () => 1, offer_stock_counts: () => [] },
  })
})

describe('handleOfferCheckout — the IP log (IPLOG.1)', () => {
  it('a un1t.online checkout that opened records the buyer\'s address against the purchase', async () => {
    const res = await checkout()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(m.ipLog).toHaveBeenCalledTimes(1)
    expect(m.ipLog).toHaveBeenCalledWith(db, {
      contactId: CONTACT, locationId: LOC, action: 'purchase', detail: 'Ten classes',
      sourceType: 'offer_purchase', sourceId: data.purchaseId, ip: '203.0.113.7', userAgent: 'UA/1',
    })
  })

  it('a checkout handed to the team (help_filed) still records who asked', async () => {
    m.start.mockResolvedValue({ kind: 'help_filed' })
    expect((await checkout()).status).toBe(202)
    expect(m.ipLog).toHaveBeenCalledTimes(1)
  })

  it('a checkout that never started (out of stock, unavailable) records nothing', async () => {
    m.start.mockResolvedValue({ kind: 'stock_refused', state: 'sold_out' })
    await checkout()
    m.start.mockResolvedValue({ kind: 'unavailable' })
    await checkout()
    expect(m.ipLog).not.toHaveBeenCalled()
  })

  it('the checkout still opens when the record fails', async () => {
    m.ipLog.mockResolvedValue(false)
    expect((await checkout()).status).toBe(200)
  })

  it('a Revolut-rail checkout records nothing here: its buyer has no contact until they have paid', async () => {
    m.rail = 'revolut'
    expect((await checkout()).status).toBe(200)
    expect(m.ipLog).not.toHaveBeenCalled()
  })
})
