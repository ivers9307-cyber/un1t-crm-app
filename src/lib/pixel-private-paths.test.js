import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { isPrivateLinkPath, tiktokPixelMayLoad, PRIVATE_LINK_PREFIXES } from './pixel-private-paths.js'

describe('TIKTOKPIXEL.1 — pages the TikTok Pixel stays off', () => {
  it('is true on every private-link page, with or without a token after it', () => {
    for (const prefix of PRIVATE_LINK_PREFIXES) {
      expect(isPrivateLinkPath(`${prefix}abc123`)).toBe(true)
      expect(isPrivateLinkPath(prefix)).toBe(true)
      expect(isPrivateLinkPath(prefix.slice(0, -1))).toBe(true)
    }
    expect(isPrivateLinkPath('/Unsubscribe/TOKEN')).toBe(true)
    expect(isPrivateLinkPath('/book/manage/tok/extra')).toBe(true)
  })
  it('is false on the public marketing and trial pages', () => {
    for (const p of ['/', '/trial', '/trial/', '/stillorgan', '/book', '/book/class', '/event/summer-open', '/events', '/buyers-guide', '/cancellation-policy', '', null, undefined]) {
      expect(isPrivateLinkPath(p)).toBe(false)
    }
  })
  it('lists the event payment page', () => {
    expect(PRIVATE_LINK_PREFIXES).toContain('/event-pay/')
  })
  it('the Pixel may load on the home page and one-part pages with ad parameters only', () => {
    expect(tiktokPixelMayLoad('/', '')).toBe(true)
    expect(tiktokPixelMayLoad('/trial', '?studio=stillorgan')).toBe(true)
    expect(tiktokPixelMayLoad('/trial/', '?studio=stillorgan&utm_source=tiktok&utm_content=2027-plan&ttclid=abc')).toBe(true)
    expect(tiktokPixelMayLoad('/stillorgan', '?fbclid=x&gclid=y&meta_ad_id=1')).toBe(true)
  })
  it('the Pixel stays off any address with an id or token in its query', () => {
    expect(tiktokPixelMayLoad('/trial', '?studio=stillorgan&purchase=abc')).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '?registration=abc')).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '?wl=abc')).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '?token=abc')).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '?PURCHASE=abc')).toBe(false)
  })
  it('the Pixel stays off deeper pages and private-link pages, listed or not', () => {
    expect(tiktokPixelMayLoad('/event/summer-open/confirmed', '')).toBe(false)
    expect(tiktokPixelMayLoad('/event-pay/abc', '')).toBe(false)
    expect(tiktokPixelMayLoad('/some/new-route', '')).toBe(false)
    expect(tiktokPixelMayLoad('/unsubscribe', '')).toBe(false)
    for (const prefix of PRIVATE_LINK_PREFIXES) expect(tiktokPixelMayLoad(`${prefix}tok`, '')).toBe(false)
  })
  it('the Pixel stays off when the visitor came from a private address on this site', () => {
    const origin = 'https://www.un1tdublin.com'
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: `${origin}/unsubscribe/tok123` })).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: `${origin}/trial?purchase=abc` })).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: `${origin}/event/x/confirmed?registration=abc` })).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: `${origin}/stillorgan?utm_source=tiktok` })).toBe(true)
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: 'https://www.tiktok.com/' })).toBe(true)
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: '' })).toBe(true)
    expect(tiktokPixelMayLoad('/trial', '', { origin, referrer: 'not a url' })).toBe(false)
    expect(tiktokPixelMayLoad('/trial', '', { referrer: `${origin}/trial` })).toBe(false)
  })
  it('the cookie banner asks before it loads the TikTok Pixel', () => {
    const src = readFileSync(new URL('../components/CookieConsent.jsx', import.meta.url), 'utf8')
    expect(src).toMatch(/!TIKTOK_PIXEL_ID\.includes\('XXXX'\) && tiktokPixelMayLoad\(window\.location\.pathname, window\.location\.search, \{ referrer: document\.referrer, origin: window\.location\.origin \}\)/)
  })
})
