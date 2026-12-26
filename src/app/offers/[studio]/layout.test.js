// OFFERSTANDING.1 — the storefront's tab title and link preview follow the
// rows the page lists: an everyday offer is not a Black Friday sale.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'

const mocks = vi.hoisted(() => ({ db: null }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => mocks.db }))

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { generateMetadata } = await import('./layout.js')

const HATCH = '22222222-2222-4222-8222-222222222222'
const row = (over) => ({ location_id: HATCH, active: true, starts_at: '2020-01-01T00:00:00Z', ends_at: null, ...over })
const title = async (offers) => {
  mocks.db = createFakeDb({
    tables: {
      locations: [{ id: HATCH, slug: 'un1t-hatch-street', name: 'UN1T Hatch Street', membership_source: 'un1t_online', settings: {} }],
      sale_offers: offers,
      company_settings: [],
    },
  })
  const meta = await generateMetadata({ params: Promise.resolve({ studio: 'hatch-street' }) })
  expect(meta.openGraph.title).toBe(meta.title)
  return meta.title
}

beforeEach(() => { mocks.db = null })

describe('/offers/<studio> tab title', () => {
  it('names what is sold when nothing has an end date', async () => {
    expect(await title([row({ category: 'gift_card' }), row({ category: 'membership' })])).toBe('Memberships & Gift Cards — UN1T Hatch Street')
  })

  it('is the sale title while a dated membership is on sale', async () => {
    expect(await title([row({ category: 'membership', ends_at: '2999-01-01T00:00:00Z' })])).toBe('Black Friday — UN1T Hatch Street')
  })

  it('ignores an ended sale row left switched on', async () => {
    expect(await title([row({ category: 'gift_card' }), row({ category: 'membership', ends_at: '2020-02-01T00:00:00Z' })])).toBe('Gift Cards — UN1T Hatch Street')
  })
})
