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
const db = (offers, { hatchSettings = {}, errors = {} } = {}) => createFakeDb({
  tables: {
    locations: [
      location(STILL, 'un1t-stillorgan'),
      location(HATCH, 'un1t-hatch-street', hatchSettings),
      location(OTHER, 'elsewhere'),
    ],
    sale_offers: offers,
  },
  errors,
})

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
    expect(hero).toEqual({ ...offersPage, title: 'Black Friday — UN1T' })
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
