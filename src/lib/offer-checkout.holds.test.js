// An unpaid checkout of a stock-limited offer holds one of its places for 35
// minutes (OFFERSTOCK.1). Opening one costs nothing, so one client address may
// have only a few of them open on one offer at a time: a single visitor must
// not be able to hold the stock against real buyers.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

let db
const LOC = 'a0000000-0000-4000-8000-000000000001'
const OFFER = 'd0000000-0000-4000-8000-000000000001'
const OPEN_OFFER = 'd0000000-0000-4000-8000-000000000002'

vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/revolut', () => ({ createOrder: vi.fn(async ({ idempotencyKey }) => ({ id: `order-${idempotencyKey}`, token: 'tok' })) }))
vi.mock('@/lib/offer-purchase-conversion', () => ({ sendOfferCheckoutConversions: vi.fn() }))
vi.mock('@/lib/offer-studios', async (orig) => ({
  ...(await orig()),
  resolveOfferStudio: vi.fn(async () => ({ studio: { key: 'teststudio' }, location: { id: LOC, name: 'Test Studio', membership_source: 'glofox', settings: {} } })),
}))

const { createOrder } = await import('@/lib/revolut')
const { handleOfferCheckout, MAX_OPEN_HOLDS_PER_ADDRESS } = await import('./offer-checkout.js')

const HOLD_MS = 35 * 60_000
// The database's own count (offer_stock_counts, mig 850): paid rows are sold;
// distinct emails with an unpaid page checkout in the last 35 minutes are held.
function stockCounts({ p_offer_ids, p_exclude_email }, fake) {
  return p_offer_ids.map((offer_id) => {
    const rows = fake.tables.offer_purchases.filter((p) => p.offer_id === offer_id)
    const held = new Set(rows
      .filter((p) => p.state === 'created' && p.origin === 'page' && Date.parse(p.created_at) > Date.now() - HOLD_MS)
      .map((p) => p.buyer_email.toLowerCase())
      .filter((e) => !p_exclude_email || e !== p_exclude_email.toLowerCase()))
    return { offer_id, sold: rows.filter((p) => p.state === 'paid').length, held: held.size }
  })
}

const offer = (over) => ({
  location_id: LOC, category: 'pack', name: 'Ten classes', bonus_headline: '+2', price_cents: 10000, currency: 'EUR',
  active: true, starts_at: '2026-01-01T00:00:00Z', ends_at: null, un1t_product_id: null, ...over,
})
const checkout = (email, ip = '198.51.100.7', slug = 'limited') => handleOfferCheckout(
  new Request(`http://localhost/api/public/offers/teststudio/${slug}/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ name: 'Test Buyer', email, phone: '0850000000' }),
  }),
  { studio: 'teststudio', slug },
)
// The fake has no column defaults: give each new row the database's.
function stampDefaults() {
  for (const p of db.tables.offer_purchases) {
    p.state ??= 'created'
    p.created_at ??= new Date().toISOString()
  }
}
const open = async (...args) => { const res = await checkout(...args); stampDefaults(); return res }
const holds = (offerId = OFFER) => db.tables.offer_purchases.filter((p) => p.offer_id === offerId && p.state === 'created')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-20T10:00:00Z'))
  vi.clearAllMocks()
  db = createFakeDb({
    tables: {
      sale_offers: [
        offer({ id: OFFER, slug: 'limited', stock_limit: 5 }),
        offer({ id: OPEN_OFFER, slug: 'unlimited', stock_limit: null }),
      ],
      offer_purchases: [],
    },
    rpc: { rate_limit_hit: () => 1, offer_stock_counts: stockCounts },
  })
})
afterEach(() => { vi.useRealTimers() })

describe('handleOfferCheckout: unpaid holds of a stock-limited offer', () => {
  it('one address cannot hold the whole stock: a real buyer still gets a place', async () => {
    const statuses = []
    for (const email of ['a@example.test', 'b@example.test', 'c@example.test', 'd@example.test', 'e@example.test']) {
      statuses.push((await open(email)).status)
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(MAX_OPEN_HOLDS_PER_ADDRESS)
    expect(holds()).toHaveLength(MAX_OPEN_HOLDS_PER_ADDRESS)
    expect(db.tables.offer_purchases.some((p) => p.state === 'paid')).toBe(false)

    // Nothing has been paid, and a buyer at another address is not turned away.
    const real = await open('real@example.test', '203.0.113.9')
    expect(real.status).toBe(200)
  })

  it('the refusal opens no provider order and no purchase row, and says why', async () => {
    for (let i = 0; i < MAX_OPEN_HOLDS_PER_ADDRESS; i++) await open(`p${i}@example.test`)
    createOrder.mockClear()
    const res = await open('next@example.test')

    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ success: false, code: 'too_many_open_checkouts', error: expect.any(String) })
    expect(createOrder).not.toHaveBeenCalled()
    expect(holds()).toHaveLength(MAX_OPEN_HOLDS_PER_ADDRESS)
  })

  it('a buyer may come back to their own checkout, whatever the count', async () => {
    for (let i = 0; i < MAX_OPEN_HOLDS_PER_ADDRESS; i++) await open(`p${i}@example.test`)
    expect((await open('P0@Example.test')).status).toBe(200)
  })

  it('a paid or expired checkout is no longer a hold', async () => {
    for (let i = 0; i < MAX_OPEN_HOLDS_PER_ADDRESS; i++) await open(`p${i}@example.test`)
    db.tables.offer_purchases[0].state = 'paid'
    expect((await open('next@example.test')).status).toBe(200)
    expect((await open('again@example.test')).status).toBe(429)

    vi.setSystemTime(Date.now() + HOLD_MS + 60_000)
    expect((await open('later@example.test')).status).toBe(200)
  })

  it('an offer with no stock limit has no holds to cap', async () => {
    for (let i = 0; i < MAX_OPEN_HOLDS_PER_ADDRESS + 2; i++) {
      expect((await open(`p${i}@example.test`, '198.51.100.7', 'unlimited')).status).toBe(200)
    }
  })

  it('a hold count that cannot be read does not stop the checkout', async () => {
    for (let i = 0; i < MAX_OPEN_HOLDS_PER_ADDRESS; i++) await open(`p${i}@example.test`)
    db = createFakeDb({
      tables: db.tables,
      rpc: { rate_limit_hit: () => 1, offer_stock_counts: stockCounts },
      errors: { offer_purchases: { select: { message: 'down' } } },
    })
    expect((await open('next@example.test')).status).toBe(200)
  })
})
