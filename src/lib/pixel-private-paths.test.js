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
  it('the cookie banner asks before it loads the TikTok Pixel', () => {
    const src = readFileSync(new URL('../components/CookieConsent.jsx', import.meta.url), 'utf8')
    expect(src).toMatch(/!TIKTOK_PIXEL_ID\.includes\('XXXX'\) && tiktokPixelMayLoad\(window\.location\.pathname, window\.location\.search\)/)
  })
})
