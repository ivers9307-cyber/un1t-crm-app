import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { isPrivateLinkPath, PRIVATE_LINK_PREFIXES } from './pixel-private-paths.js'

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
  it('the cookie banner asks before it loads the TikTok Pixel', () => {
    const src = readFileSync(new URL('../components/CookieConsent.jsx', import.meta.url), 'utf8')
    expect(src).toMatch(/!TIKTOK_PIXEL_ID\.includes\('XXXX'\) && !isPrivateLinkPath\(window\.location\.pathname\)/)
  })
})
