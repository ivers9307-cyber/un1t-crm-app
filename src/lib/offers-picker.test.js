// OFFERSPICKER.1 — the /offers studio picker reads what is on sale.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

const logWarn = vi.fn()
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn, logInfo: vi.fn() }))
const { loadPickerHero } = await import('./offers-picker.js')

const STILL = '00000000-0000-4000-8000-0000000000a1'
const HATCH = '00000000-0000-4000-8000-0000000000a2'
const OTHER = '00000000-0000-4000-8000-0000000000a3'
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date('2026-12-15T12:00:00Z')

const offer = (n, over = {}) => ({
  id: id(n), location_id: STILL, slug: `o${n}`, category: 'gift_card', name: `Offer ${n}`, bonus_headline: '',
  description: '', fine_print: '', price_cents: 10000, currency: 'EUR', active: true,
  starts_at: '2026-08-19T00:00:00Z', ends_at: null, sort: n, ...over,
})
const location = (locId, slug, settings = {}) => ({ id: locId, slug, name: slug, membership_source: 'glofox', settings })
// logos: { [location id]: the logo address in that studio's branding settings }
const db = (offers, { hatchSettings = {}, otherSettings = {}, errors = {}, logos = {} } = {}) => createFakeDb({
  tables: {
    locations: [
      location(STILL, 'un1t-stillorgan'),
      location(HATCH, 'un1t-hatch-street', hatchSettings),
      location(OTHER, 'elsewhere', otherSettings),
    ],
    sale_offers: offers,
    company_settings: Object.entries(logos).map(([location_id, logo_url]) => ({ location_id, logo_url })),
  },
  errors,
})
const STILL_LOGO = 'https://cdn.example.test/branding/stillorgan/logo.png'
const HATCH_LOGO = 'https://cdn.example.test/branding/hatch/logo.png'

describe('loadPickerHero', () => {
  beforeEach(() => logWarn.mockClear())

  it('an ended sale left switched on does not make the picker a sale', async () => {
    const hero = await loadPickerHero(db([
      offer(1),
      offer(2, { location_id: HATCH }),
      offer(3, { category: 'membership', starts_at: '2026-11-16T00:00:00Z', ends_at: '2026-11-30T23:59:59Z' }),
    ]), { now: NOW })
    expect(hero.line1).toBe('GIVE THE GIFT')
    expect(hero.title).toBe('Gift Cards — UN1T')
  })

  it('a live sale at one studio shows that studio\'s own sale copy', async () => {
    const offersPage = { marquee: 'JANUARY SALE · ', line1: 'JANUARY', line2: 'SALE', blurb: 'A new year.' }
    const hero = await loadPickerHero(db([
      offer(1),
      offer(2, { location_id: HATCH, category: 'membership', starts_at: '2026-12-10T00:00:00Z', ends_at: '2026-12-31T23:59:59Z' }),
    ], { hatchSettings: { offers_page: offersPage } }), { now: NOW })
    expect(hero).toEqual({ ...offersPage, title: 'Black Friday — UN1T', logoUrl: null, snow: false })
  })

  it('a location with no storefront never drives the picker', async () => {
    const hero = await loadPickerHero(db([
      offer(1),
      offer(2, { location_id: OTHER, category: 'class_pack', starts_at: '2026-12-10T00:00:00Z', ends_at: '2026-12-31T23:59:59Z' }),
    ]), { now: NOW })
    expect(hero.line1).toBe('GIVE THE GIFT')
  })

  it('offers that could not be read fall back to the sale copy, with a warning', async () => {
    const hero = await loadPickerHero(db([offer(1)], { errors: { sale_offers: { select: { message: 'down', code: 'XX000' } } } }), { now: NOW })
    expect(hero.line2).toBe('HEAD START')
    expect(logWarn).toHaveBeenCalledTimes(1)
  })
})

// OFFERSPICKER.2 — the mark above the headline is the studios' own logo, from
// branding settings, instead of the letters "UN1T" typed into the page.
describe('the picker logo (OFFERSPICKER.2)', () => {
  beforeEach(() => logWarn.mockClear())

  it('is the first storefront studio\'s logo', async () => {
    const hero = await loadPickerHero(db([offer(1)], { logos: { [HATCH]: HATCH_LOGO, [STILL]: STILL_LOGO } }), { now: NOW })
    expect(hero.logoUrl).toBe(STILL_LOGO)
  })

  it('is the next studio\'s when the first has none', async () => {
    const hero = await loadPickerHero(db([offer(1)], { logos: { [HATCH]: HATCH_LOGO } }), { now: NOW })
    expect(hero.logoUrl).toBe(HATCH_LOGO)
  })

  it('is null when no storefront studio has a logo, so the page keeps its typed mark', async () => {
    const hero = await loadPickerHero(db([offer(1)]), { now: NOW })
    expect(hero.logoUrl).toBeNull()
  })

  it('never comes from a location with no storefront', async () => {
    const hero = await loadPickerHero(db([offer(1)], { logos: { [OTHER]: 'https://cdn.example.test/branding/elsewhere/logo.png' } }), { now: NOW })
    expect(hero.logoUrl).toBeNull()
  })

  it('skips an address that is not https', async () => {
    const hero = await loadPickerHero(db([offer(1)], { logos: { [STILL]: 'data:image/svg+xml;base64,PHN2Zy8+', [HATCH]: HATCH_LOGO } }), { now: NOW })
    expect(hero.logoUrl).toBe(HATCH_LOGO)
  })

  it('is still read when the offers could not be', async () => {
    const hero = await loadPickerHero(
      db([offer(1)], { logos: { [STILL]: STILL_LOGO }, errors: { sale_offers: { select: { message: 'down', code: 'XX000' } } } }),
      { now: NOW },
    )
    expect(hero.logoUrl).toBe(STILL_LOGO)
  })
})

// OFFERSSNOW.1 — the picker snows while a storefront studio's snow is on.
describe('snow on the picker (OFFERSSNOW.1)', () => {
  const snowTo = (snowUntil) => ({ offers_page: { snowUntil } })

  it('falls while one storefront studio has snow on', async () => {
    const hero = await loadPickerHero(db([offer(1)], { hatchSettings: snowTo('2026-12-27T00:00:00Z') }), { now: NOW })
    expect(hero.snow).toBe(true)
  })

  it('stops by itself once that studio\'s end has passed', async () => {
    const hero = await loadPickerHero(db([offer(1)], { hatchSettings: snowTo('2026-12-27T00:00:00Z') }), { now: new Date('2026-12-27T00:00:00Z') })
    expect(hero.snow).toBe(false)
  })

  it('does not fall when no storefront studio set it, whatever another location says', async () => {
    const hero = await loadPickerHero(db([offer(1)], { otherSettings: snowTo('2999-01-01T00:00:00Z') }), { now: NOW })
    expect(hero.snow).toBe(false)
  })
})

