// /offers (the studio picker). OFFERSPICKER.1: its hero and tab title follow
// what the two storefronts are selling, instead of the Black Friday copy that
// was typed into the page.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

const mocks = vi.hoisted(() => ({ db: null }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => mocks.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { default: OffersPickerPage, generateMetadata } = await import('./page.js')

const STILL = '00000000-0000-4000-8000-0000000000a1'
const HATCH = '00000000-0000-4000-8000-0000000000a2'
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const offer = (n, over = {}) => ({
  id: id(n), location_id: STILL, slug: `o${n}`, category: 'gift_card', name: `Offer ${n}`, bonus_headline: '',
  description: '', fine_print: '', price_cents: 10000, currency: 'EUR', active: true,
  starts_at: '2020-01-01T00:00:00Z', ends_at: null, sort: n, ...over,
})
const seed = (offers) => {
  mocks.db = createFakeDb({
    tables: {
      locations: [
        { id: STILL, slug: 'un1t-stillorgan', name: 'UN1T Stillorgan', membership_source: 'glofox', settings: {} },
        { id: HATCH, slug: 'un1t-hatch-street', name: 'UN1T Hatch Street', membership_source: 'un1t_online', settings: {} },
      ],
      sale_offers: offers,
    },
  })
}
const html = async () => renderToStaticMarkup(await OffersPickerPage())

// A sale that never ends in a test's lifetime, and one long over.
const LIVE_SALE = { category: 'membership', starts_at: '2020-01-01T00:00:00Z', ends_at: '2999-01-01T00:00:00Z' }
const ENDED_SALE = { category: 'membership', starts_at: '2020-01-01T00:00:00Z', ends_at: '2020-02-01T00:00:00Z' }

beforeEach(() => { mocks.db = null })

describe('/offers studio picker (OFFERSPICKER.1)', () => {
  it('with gift cards the only thing on sale, the hero and the title are the gift ones', async () => {
    seed([offer(1), offer(2, { location_id: HATCH }), offer(3, ENDED_SALE)])
    const out = await html()
    expect(out).toContain('GIVE THE GIFT')
    expect(out).toContain('OF TRAINING')
    expect(out).not.toContain('BLACK FRIDAY')
    const meta = await generateMetadata()
    expect(meta.title).toBe('Gift Cards — UN1T')
    expect(meta.description).toMatch(/gift card/i)
    expect(meta.robots).toEqual({ index: false, follow: false })
  })

  it('with a sale running, the hero and the title are the sale ones', async () => {
    seed([offer(1), offer(2, { location_id: HATCH, ...LIVE_SALE })])
    const out = await html()
    expect(out).toContain('HEAD START')
    expect(out).not.toContain('GIVE THE GIFT')
    expect((await generateMetadata()).title).toBe('Black Friday — UN1T')
  })

  it('links to both studios whatever is on sale', async () => {
    seed([])
    const out = await html()
    expect(out).toContain('href="/offers/stillorgan"')
    expect(out).toContain('href="/offers/hatch-street"')
  })
})
