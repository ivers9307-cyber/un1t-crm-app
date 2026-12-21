// HOSTPORTAL.4 — tagged share links: every token is a source Insights accepts
// and labels, and the URL helper keeps everything but utm_source.
import { describe, it, expect } from 'vitest'
import { sourceOf, attributionSourceLabel } from './event-attribution'
import { SHARE_SOURCES, QR_SOURCE, taggedEventUrl, eventPublicUrl, eventShareText, eventWhatsappShareUrl, mapsSearchUrl } from './event-share-links'

describe('event share links', () => {
  it('every share token and the QR token is a source Insights accepts and labels', () => {
    for (const { token, label } of SHARE_SOURCES) {
      expect(sourceOf({ utm_source: token })).toBe(token)
      expect(attributionSourceLabel(token)).toBe(label)
    }
    expect(sourceOf({ utm_source: QR_SOURCE })).toBe('qr')
    expect(attributionSourceLabel('qr')).toBe('QR code')
  })
  it('lists the six sources in order', () => {
    expect(SHARE_SOURCES.map((s) => s.token)).toEqual(['instagram', 'whatsapp', 'facebook', 'tiktok', 'x', 'linkedin'])
  })
  it('adds utm_source to a bare URL', () => {
    expect(taggedEventUrl('https://example.test/event/abc', 'instagram')).toBe('https://example.test/event/abc?utm_source=instagram')
  })
  it('keeps an existing query and hash, and replaces an existing utm_source', () => {
    expect(taggedEventUrl('https://example.test/event/abc?x=1&utm_source=old#top', 'x')).toBe('https://example.test/event/abc?x=1&utm_source=x#top')
  })
  it('returns the input unchanged when it is not a URL', () => {
    expect(taggedEventUrl('not a url', 'x')).toBe('not a url')
  })
})

// EVENTCONFIRM.1 — the confirmed page's share and map links.

describe('confirmed page share and map links (EVENTCONFIRM.1)', () => {
  it('the public URL is the event page on the given base, slug encoded', () => {
    expect(eventPublicUrl('https://gym.example.test/', 'city relay')).toBe('https://gym.example.test/event/city%20relay')
    expect(eventPublicUrl('https://gym.example.test', null)).toBeNull()
  })
  it('the share text is the name, the day, then the link on its own line', () => {
    expect(eventShareText({ name: 'City Relay', dateLabel: 'Saturday 18 July 2026', url: 'https://gym.example.test/event/city' }))
      .toBe('City Relay · Saturday 18 July 2026\nhttps://gym.example.test/event/city')
    expect(eventShareText({ name: 'City Relay', dateLabel: '', url: null })).toBe('City Relay')
  })
  it('the WhatsApp link is wa.me with the whole text encoded and the link tagged as WhatsApp', () => {
    const href = eventWhatsappShareUrl({ name: 'Tom & Ann’s 5K?', dateLabel: 'Sat 18 Jul', url: 'https://gym.example.test/event/5k' })
    expect(href.startsWith('https://wa.me/?text=')).toBe(true)
    const text = decodeURIComponent(href.slice('https://wa.me/?text='.length))
    expect(text).toBe('Tom & Ann’s 5K? · Sat 18 Jul\nhttps://gym.example.test/event/5k?utm_source=whatsapp')
    // Nothing unencoded can end the text parameter or start another.
    expect(href.slice('https://wa.me/?text='.length)).not.toMatch(/[&#\s?]/)
    expect(eventWhatsappShareUrl({ name: 'x', url: null })).toBeNull()
  })
  it('the map link is a search for the address alone, encoded; none without an address', () => {
    expect(mapsSearchUrl(' 1 Hatch St, Dublin 2 ')).toBe('https://www.google.com/maps/search/?api=1&query=1%20Hatch%20St%2C%20Dublin%202')
    expect(mapsSearchUrl('a&b=c#d')).toBe('https://www.google.com/maps/search/?api=1&query=a%26b%3Dc%23d')
    expect(mapsSearchUrl('')).toBeNull()
    expect(mapsSearchUrl(null)).toBeNull()
  })
})
