// /offers/<studio> (a studio's storefront). OFFERSSNOW.1: the proof line under
// the headline and the snow each end at an instant the studio set, so neither
// is still on the page after Christmas.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'

const mocks = vi.hoisted(() => ({ db: null }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => mocks.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { default: OfferStudioPage } = await import('./page.js')

const STILL = '00000000-0000-4000-8000-0000000000a1'
const LINE = 'Order by 12:00 on Wednesday 23 December to have it for Christmas.'
const FUTURE = '2999-01-01T00:00:00Z'
const PAST = '2020-01-01T00:00:00Z'

const seed = (offersPage) => {
  mocks.db = createFakeDb({
    tables: {
      locations: [
        { id: STILL, slug: 'un1t-stillorgan', name: 'UN1T Stillorgan', membership_source: 'glofox', timezone: 'Europe/Dublin', settings: { offers_page: offersPage } },
      ],
      sale_offers: [{
        id: '00000000-0000-4000-8000-000000000001', location_id: STILL, slug: 'gift-card-100', category: 'gift_card',
        name: '€100 Gift Card', bonus_headline: '', description: '', fine_print: '', price_cents: 10000, currency: 'EUR',
        active: true, starts_at: '2020-01-01T00:00:00Z', ends_at: null, sort: 1, stock_limit: null,
      }],
    },
  })
}
const html = async () => renderToStaticMarkup(
  await OfferStudioPage({ params: Promise.resolve({ studio: 'stillorgan' }), searchParams: Promise.resolve({}) }),
)

beforeEach(() => { mocks.db = null })

describe('/offers/<studio> dated Christmas parts (OFFERSSNOW.1)', () => {
  it('shows the proof line while its cut-off is ahead', async () => {
    seed({ proofLine: LINE, proofLineUntil: FUTURE })
    expect(await html()).toContain(`<p class="ofr-proof">${LINE}</p>`)
  })

  it('drops the proof line once its cut-off has passed', async () => {
    seed({ proofLine: LINE, proofLineUntil: PAST })
    const out = await html()
    expect(out).not.toContain('ofr-proof')
    expect(out).not.toContain('Order by')
  })

  it('keeps a proof line that has no cut-off', async () => {
    seed({ proofLine: '4.9 on Google' })
    expect(await html()).toContain('<p class="ofr-proof">4.9 on Google</p>')
  })

  it('snows while the studio has snow on, and the pause button says so', async () => {
    seed({ snowUntil: FUTURE })
    const out = await html()
    expect(out).toContain('<div class="ofr-snow" aria-hidden="true">')
    expect(out).toContain('aria-label="Pause the banner and the snow"')
  })

  it('does not snow once the end has passed, or when none is set', async () => {
    seed({ snowUntil: PAST })
    expect(await html()).not.toContain('ofr-snow')
    seed({})
    const out = await html()
    expect(out).not.toContain('ofr-snow')
    expect(out).toContain('aria-label="Pause the scrolling banner"')
  })
})
