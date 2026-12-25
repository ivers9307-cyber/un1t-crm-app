// EVENTSHARE.1 — the generated share card: what it says, and that drawing it
// asks no other service for anything.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ImageResponse } from 'next/og'
import { cardText, cardDate, cardAccent, shareCardModel, shareCardElement, ownStorageUrl, loadOwnLogoDataUri, LOGO_MAX_BYTES, SHARE_IMAGE_SIZE } from './event-share-image'

const STORAGE = 'https://proj.example.test'
const LOGO = `${STORAGE}/storage/v1/object/public/branding/loc-1/logo.png`
// A 2 × 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAD0lEQVR4nGP4z8Dwn4EBAAj+Af9KkQ0TAAAAAElFTkSuQmCC', 'base64')

const event = (over = {}) => ({
  name: 'Summer Throwdown', race_date: '2026-07-12', start_time: null, venue_name: null, accent_hex: null,
  waves: [{ start_time: '13:30:00' }, { start_time: '11:00:00' }],
  locations: { name: 'North Studio', is_host_anchor: false }, host: null,
  ...over,
})

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('cardText', () => {
  it('keeps Latin text, accents and common punctuation', () => {
    expect(cardText('Éire ’26 — Łódź & friends: €10')).toBe('Éire ’26 — Łódź & friends: €10')
  })
  it('drops an emoji and a script the bundled font cannot draw', () => {
    expect(cardText('Fun run 🎉 東京')).toBe('Fun run')
    expect(cardText('東京')).toBe('')
  })
  it('cuts a long title with an ellipsis', () => {
    const out = cardText('a'.repeat(200), 90)
    expect(out.length).toBe(90)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('the allowed characters', () => {
  it('a soft hyphen goes without leaving a gap', () => {
    expect(cardText('Mara\u00ADthon')).toBe('Marathon')
  })
  it('a Latin letter the bundled font has no glyph for is dropped', () => {
    for (const cp of [0x0060, 0x00B4, 0x0114, 0x0115, 0x012C, 0x012D, 0x0138, 0x013F, 0x0140, 0x0149, 0x014E, 0x014F, 0x017F]) {
      expect(cardText(`a${String.fromCodePoint(cp)}b`), cp.toString(16)).toBe('a b')
    }
  })
  it('every character cardText keeps is drawn with no request to another service', async () => {
    const kept = []
    for (let cp = 0x21; cp <= 0x2200; cp++) {
      const ch = String.fromCodePoint(cp)
      if (ch.normalize('NFC') === ch && cardText(`a ${ch} b`) === `a ${ch} b`) kept.push(ch)
    }
    expect(kept.length).toBeGreaterThan(300)
    const real = globalThis.fetch
    const asked = []
    vi.stubGlobal('fetch', async (input, init) => {
      const url = String(input?.url || input)
      if (url.startsWith('data:')) return real(input, init)
      asked.push(url)
      throw new Error(`unexpected request: ${url}`)
    })
    const h = (await import('react')).createElement
    const element = h('div', { style: { display: 'flex', flexWrap: 'wrap', width: '100%', height: '100%', fontSize: 20, color: '#fff', backgroundColor: '#000' } }, kept.join(' '))
    const res = new ImageResponse(element, { ...SHARE_IMAGE_SIZE })
    await res.arrayBuffer()
    expect(asked).toEqual([])
  }, 30_000)
})

describe('shareCardModel', () => {
  it('the name, the day, the earliest session time, the venue and the brand', () => {
    expect(shareCardModel({ event: event(), brand: 'Gym A' })).toEqual({
      brand: 'Gym A', title: 'Summer Throwdown', when: 'Sunday 12 July 2026 · 11:00', venue: 'North Studio', accent: '#FFFFFF',
    })
  })
  it('the day is the calendar day stored, whatever zone the server runs in', () => {
    expect(cardDate('2026-01-01')).toBe('Thursday 1 January 2026')
    expect(cardDate('not-a-date')).toBe('')
  })
  it('a host\'s anchor label never reaches the card', () => {
    const m = shareCardModel({ event: event({ locations: { name: 'Some Host (host events)', is_host_anchor: true } }), brand: 'Gym A' })
    expect(m.venue).toBe('')
    expect(shareCardModel({ event: event({ venue_name: 'The Park', locations: { name: 'x (host events)', is_host_anchor: true } }), brand: '' }).venue).toBe('The Park')
  })
  it('the accent is the event\'s, else its host\'s, else white', () => {
    expect(cardAccent({ accent_hex: '#FF5A1F', host: { accent_hex: '#000000' } })).toBe('#FF5A1F')
    expect(cardAccent({ accent_hex: 'red', host: { accent_hex: '#123ABC' } })).toBe('#123ABC')
    expect(cardAccent({})).toBe('#FFFFFF')
  })
})

describe('the logo', () => {
  const stubStorage = () => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STORAGE)
  const response = (body, type, extra = {}) => new Response(body, { status: 200, headers: { 'content-type': type, ...extra } })

  it('only an object in this project\'s own Storage is ours', () => {
    stubStorage()
    expect(ownStorageUrl(LOGO)).toBe(true)
    expect(ownStorageUrl('https://cdn.example.test/logo.png')).toBe(false)
    expect(ownStorageUrl(`${STORAGE}/rest/v1/contacts`)).toBe(false)
    expect(ownStorageUrl(LOGO.replace('https:', 'http:'))).toBe(false)
    expect(ownStorageUrl(null)).toBe(false)
  })
  it('a logo on any other host is never fetched', async () => {
    stubStorage()
    const fetchImpl = vi.fn()
    expect(await loadOwnLogoDataUri('https://cdn.example.test/logo.png', { fetchImpl })).toBeNull()
    expect(await loadOwnLogoDataUri('http://169.254.169.254/latest/meta-data', { fetchImpl })).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('our own PNG comes back as bytes, read with no redirect followed', async () => {
    stubStorage()
    const fetchImpl = vi.fn(async () => response(PNG, 'image/png'))
    expect(await loadOwnLogoDataUri(LOGO, { fetchImpl })).toBe(`data:image/png;base64,${PNG.toString('base64')}`)
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })
  it('a wrong type, an oversize file, a failed or a thrown read is no logo', async () => {
    stubStorage()
    expect(await loadOwnLogoDataUri(LOGO, { fetchImpl: async () => response('<svg/>', 'image/svg+xml') })).toBeNull()
    expect(await loadOwnLogoDataUri(LOGO, { fetchImpl: async () => response(Buffer.alloc(LOGO_MAX_BYTES + 1), 'image/png') })).toBeNull()
    expect(await loadOwnLogoDataUri(LOGO, { fetchImpl: async () => new Response('no', { status: 404 }) })).toBeNull()
    expect(await loadOwnLogoDataUri(LOGO, { fetchImpl: async () => { throw new Error('down') } })).toBeNull()
  })
})

describe('drawing the card', () => {
  it('makes a PNG and asks no other service for a font, an emoji or an image', async () => {
    const real = globalThis.fetch
    const asked = []
    // The renderer loads its own bundled wasm through fetch('data:…'); anything
    // else is a request to another service, which must not happen.
    vi.stubGlobal('fetch', async (input, init) => {
      const url = String(input?.url || input)
      if (url.startsWith('data:')) return real(input, init)
      asked.push(url)
      throw new Error(`unexpected request: ${url}`)
    })
    const element = shareCardElement({
      event: event({ name: 'Fun run 🎉 東京 — Éire ’26', accent_hex: '#FF5A1F' }),
      brand: 'Gym A',
      logoDataUri: `data:image/png;base64,${PNG.toString('base64')}`,
    })
    const res = new ImageResponse(element, { ...SHARE_IMAGE_SIZE })
    const bytes = Buffer.from(await res.arrayBuffer())
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    expect(bytes.length).toBeGreaterThan(5000)
    expect(asked).toEqual([])
  }, 30_000)
})
