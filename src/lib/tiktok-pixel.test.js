import { describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fireTikTokInitiateCheckout, fireTikTokPurchase, fireTikTokViewContent, fireTikTokAddToCart, onTikTokReady, TIKTOK_READY_EVENT, tiktokMatchKeys, readTikTokServerMatch, identifyTikTokVisitor } from './tiktok-pixel.js'

const sha = (v) => createHash('sha256').update(v).digest('hex')

describe('TIKTOKPIXEL.1 — TikTok Pixel checkout and purchase', () => {
  it('tracks the checkout with the price, currency, product and event id', () => {
    const ttq = { track: vi.fn() }
    const ok = fireTikTokInitiateCheckout({ ttq, eventId: 'trialcheckout-abc', value: 39, currency: 'eur', contentName: '14 Day Reset' })
    expect(ok).toBe(true)
    expect(ttq.track.mock.calls).toEqual([
      ['InitiateCheckout', { value: 39, currency: 'EUR', content_type: 'product', content_name: '14 Day Reset' }, { event_id: 'trialcheckout-abc' }],
    ])
  })
  it('tracks the purchase once per call under its own id', () => {
    const ttq = { track: vi.fn() }
    expect(fireTikTokPurchase({ ttq, eventId: 'trialpurchase-9', value: 39, currency: 'EUR' })).toBe(true)
    expect(ttq.track.mock.calls).toEqual([['Purchase', { value: 39, currency: 'EUR' }, { event_id: 'trialpurchase-9' }]])
  })
  it('the events themselves carry nothing about the person', () => {
    const ttq = { track: vi.fn(), identify: vi.fn() }
    fireTikTokInitiateCheckout({ ttq, eventId: 'e1', value: 39, currency: 'EUR', email: 'sam@example.com', phone: '0871234567' })
    fireTikTokPurchase({ ttq, eventId: 'e2', value: 39, currency: 'EUR', email: 'sam@example.com' })
    expect(ttq.identify).not.toHaveBeenCalled()
    expect(JSON.stringify(ttq.track.mock.calls)).not.toMatch(/sam@example|0871234567/)
  })
  it('does nothing without the Pixel or without an event id, and never throws', () => {
    expect(fireTikTokInitiateCheckout({ eventId: 'e1', value: 39 })).toBe(false)
    expect(fireTikTokPurchase({ eventId: 'e1', value: 39 })).toBe(false)
    const ttq = { track: vi.fn() }
    expect(fireTikTokInitiateCheckout({ ttq, value: 39 })).toBe(false)
    expect(fireTikTokPurchase({ ttq, value: 39 })).toBe(false)
    expect(ttq.track).not.toHaveBeenCalled()
    const broken = { track: () => { throw new Error('blocked') } }
    expect(fireTikTokInitiateCheckout({ ttq: broken, eventId: 'e1' })).toBe(false)
    expect(fireTikTokPurchase({ ttq: broken, eventId: 'e1' })).toBe(false)
  })
  it('leaves a non-finite price out', () => {
    const ttq = { track: vi.fn() }
    fireTikTokPurchase({ ttq, eventId: 'e1', value: NaN, currency: 'EUR' })
    expect(ttq.track.mock.calls[0][1]).toEqual({ currency: 'EUR' })
  })
})

describe('TIKTOKPIXEL.1 — manual matching', () => {
  it('hashes the normalised email and the E.164 phone', async () => {
    expect(await tiktokMatchKeys({ email: ' Sam@Example.COM ', phone: '087 123 4567' })).toEqual({
      email: sha('sam@example.com'),
      phone_number: sha('+353871234567'),
    })
  })
  it('leaves blanks out', async () => {
    expect(await tiktokMatchKeys({ email: 'not-an-email', phone: '12' })).toEqual({})
    expect(await tiktokMatchKeys({ email: 'sam@example.com' })).toEqual({ email: sha('sam@example.com') })
    expect(await tiktokMatchKeys({})).toEqual({})
  })
  it('hands the Pixel only hashes, never what was typed, and no name', async () => {
    const ttq = { identify: vi.fn(), track: vi.fn() }
    const ok = await identifyTikTokVisitor({ ttq, email: 'sam@example.com', phone: '0871234567', firstName: 'Sam', lastName: 'Byrne' })
    expect(ok).toBe(true)
    expect(ttq.identify.mock.calls).toEqual([[{ email: sha('sam@example.com'), phone_number: sha('+353871234567') }]])
    expect(JSON.stringify(ttq.identify.mock.calls)).not.toMatch(/sam@example|871234567|Sam|Byrne/)
  })
  it('does nothing without the Pixel, without anything to match on, or without a way to hash', async () => {
    expect(await identifyTikTokVisitor({ email: 'sam@example.com' })).toBe(false)
    const ttq = { identify: vi.fn() }
    expect(await identifyTikTokVisitor({ ttq })).toBe(false)
    expect(await identifyTikTokVisitor({ ttq, email: 'sam@example.com', subtle: {} })).toBe(false)
    expect(ttq.identify).not.toHaveBeenCalled()
  })
  it('never throws, and gives up on a hash that does not come back', async () => {
    const broken = { identify: () => { throw new Error('blocked') } }
    expect(await identifyTikTokVisitor({ ttq: broken, email: 'sam@example.com' })).toBe(false)
    const ttq = { identify: vi.fn() }
    const stuck = { digest: () => new Promise(() => {}) }
    expect(await identifyTikTokVisitor({ ttq, email: 'sam@example.com', subtle: stuck })).toBe(false)
    expect(ttq.identify).not.toHaveBeenCalled()
  })
})

describe('TIKTOKFUNNEL.1 — the page view and the class pick', () => {
  it('tracks ViewContent and AddToCart in the same shape as the checkout', () => {
    const ttq = { track: vi.fn() }
    expect(fireTikTokViewContent({ ttq, eventId: 'v1', value: 39, currency: 'eur', contentName: '14 Day Reset' })).toBe(true)
    expect(fireTikTokAddToCart({ ttq, eventId: 'c1', value: 39, currency: 'EUR', contentName: '14 Day Reset' })).toBe(true)
    expect(ttq.track.mock.calls).toEqual([
      ['ViewContent', { value: 39, currency: 'EUR', content_type: 'product', content_name: '14 Day Reset' }, { event_id: 'v1' }],
      ['AddToCart', { value: 39, currency: 'EUR', content_type: 'product', content_name: '14 Day Reset' }, { event_id: 'c1' }],
    ])
  })
  it('does nothing without the Pixel or an event id', () => {
    expect(fireTikTokViewContent({ eventId: 'v1' })).toBe(false)
    expect(fireTikTokAddToCart({ ttq: { track: vi.fn() } })).toBe(false)
    expect(fireTikTokViewContent()).toBe(false)
  })
  const fakeWindow = (ttq) => {
    const listeners = new Map()
    return {
      ttq,
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name) },
      announce: () => listeners.get(TIKTOK_READY_EVENT)?.(),
      waiting: () => listeners.has(TIKTOK_READY_EVENT),
    }
  }
  it('runs at once when the Pixel is already on the page', () => {
    const win = fakeWindow({ track: vi.fn() })
    const fn = vi.fn()
    onTikTokReady(fn, { win })
    expect(fn).toHaveBeenCalledTimes(1)
    expect(win.waiting()).toBe(false)
  })
  it('waits for the banner to announce the Pixel, then runs once only', () => {
    const win = fakeWindow(undefined)
    const fn = vi.fn()
    onTikTokReady(fn, { win })
    expect(fn).not.toHaveBeenCalled()
    expect(win.waiting()).toBe(true)
    win.announce()
    win.announce()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(win.waiting()).toBe(false)
  })
  it('stops waiting when told to, and a throwing step never escapes', () => {
    const win = fakeWindow(undefined)
    const fn = vi.fn()
    const stop = onTikTokReady(fn, { win })
    stop()
    win.announce()
    expect(fn).not.toHaveBeenCalled()
    expect(win.waiting()).toBe(false)
    expect(() => onTikTokReady(() => { throw new Error('blocked') }, { win: fakeWindow({ track: vi.fn() }) })).not.toThrow()
    expect(onTikTokReady(null, { win })()).toBe(undefined)
  })
  it('the banner announces the Pixel after loading it, and the funnel tells both steps', () => {
    const banner = readFileSync(new URL('../components/CookieConsent.jsx', import.meta.url), 'utf8')
    const load = banner.indexOf('ttq.load(TIKTOK_PIXEL_ID)')
    const announce = banner.indexOf('window.dispatchEvent(new Event(TIKTOK_READY_EVENT))')
    expect(load).toBeGreaterThan(-1)
    expect(announce).toBeGreaterThan(load)
    const funnel = readFileSync(new URL('../components/landing-page/PaidTrialFunnel.jsx', import.meta.url), 'utf8')
    expect(funnel).toMatch(/onTikTokReady\(\(\) => fireTikTokViewContent\(/)
    expect(funnel).toMatch(/fireStep\('class_chosen', \{ studio: studioKey \}\)\n\s+fireTikTokAddToCart\(/)
  })
})

describe('TIKTOKEVENTS.1 — what the checkout request tells the server', () => {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } }
  it('is undefined without marketing consent, whatever the URL holds', () => {
    expect(readTikTokServerMatch({ consent: false, search: '?ttclid=E.C.P.abcdefghij', cookie: '_ttp=abc' })).toBeUndefined()
    expect(readTikTokServerMatch()).toBeUndefined()
  })
  it('reads the click id off the URL and the cookie id off the cookie', () => {
    expect(readTikTokServerMatch({ consent: true, search: '?studio=stillorgan&ttclid=E.C.P.abcdefghij', cookie: 'a=1; _ttp=ttp_abcdefghij' }))
      .toEqual({ ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij' })
  })
  it('keeps the click id for the tab, so a reload without it still has it', () => {
    const storage = store()
    readTikTokServerMatch({ consent: true, search: '?ttclid=E.C.P.abcdefghij', cookie: '', storage })
    expect(readTikTokServerMatch({ consent: true, search: '?studio=stillorgan', cookie: '', storage })).toEqual({ ttclid: 'E.C.P.abcdefghij' })
  })
  it('is an empty object (consent alone) when there is nothing to read, and survives a storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(readTikTokServerMatch({ consent: true, search: '', cookie: '', storage: broken })).toEqual({})
  })
})
