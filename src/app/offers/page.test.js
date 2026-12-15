// /offers (the studio picker). OFFERSPICKER.1: its hero and tab title follow
// what the two storefronts are selling, instead of the Black Friday copy that
// was typed into the page.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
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
const LOGO = 'https://cdn.example.test/branding/logo.png'
// logo: the logo address in Stillorgan's branding settings, or none.
const seed = (offers, { logo = null, stillorganSettings = {} } = {}) => {
  mocks.db = createFakeDb({
    tables: {
      locations: [
        { id: STILL, slug: 'un1t-stillorgan', name: 'UN1T Stillorgan', membership_source: 'glofox', settings: stillorganSettings },
        { id: HATCH, slug: 'un1t-hatch-street', name: 'UN1T Hatch Street', membership_source: 'un1t_online', settings: {} },
      ],
      sale_offers: offers,
      company_settings: logo ? [{ location_id: STILL, logo_url: logo }] : [],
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

  // OFFERSPICKER.2 — the mark above the headline.
  it('shows the logo from branding settings above the headline', async () => {
    seed([offer(1)], { logo: LOGO })
    const out = await html()
    const img = out.match(/<img[^>]*>/)?.[0] ?? ''
    expect(img).toContain(`src="${LOGO}"`)
    expect(img).toContain('alt="UN1T"')
    expect(img).toContain('class="ofr-logo"')
    expect(out.indexOf('<img')).toBeLessThan(out.indexOf('<h1'))
    expect(out).not.toContain('>UN1T</p>')
  })

  it('keeps the typed UN1T mark when branding has no logo', async () => {
    seed([offer(1)])
    const out = await html()
    expect(out).toContain('>UN1T</p>')
    expect(out).not.toContain('<img')
  })

  // A branding logo is dark ink for the CRM's light pages; this page is black.
  it('draws the logo white, with no box for a logo that has a white background', () => {
    const css = readFileSync(new URL('./offers.css', import.meta.url), 'utf8')
    const rule = css.match(/\.ofr-logo \{[^}]*\}/)?.[0] ?? ''
    // Dark ink turned light and lifted to white; a background that came out
    // black drops into the page.
    expect(rule).toContain('filter: grayscale(1) invert(1) brightness(1.5)')
    expect(rule).toContain('mix-blend-mode: screen')
    // The usual white-logo pair paints a white background as one white box.
    expect(rule).not.toContain('brightness(0)')
    // A fixed height, so the headline does not move when the image arrives.
    expect(rule).toMatch(/[ {]height: \d+px/)
  })

  // OFFERSSNOW.1 — snow while a studio's snow is on, and never after.
  it('snows while a studio has snow on', async () => {
    seed([offer(1)], { stillorganSettings: { offers_page: { snowUntil: '2999-01-01T00:00:00Z' } } })
    const out = await html()
    expect(out).toContain('<div class="ofr-snow" aria-hidden="true">')
  })

  it('does not snow once the studio\'s end has passed, or when none is set', async () => {
    seed([offer(1)], { stillorganSettings: { offers_page: { snowUntil: '2020-01-01T00:00:00Z' } } })
    expect(await html()).not.toContain('ofr-snow')
    seed([offer(1)])
    expect(await html()).not.toContain('ofr-snow')
  })
})
