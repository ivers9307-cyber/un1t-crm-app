import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { landingImageProps, landingImageUrl, optimisable, LANDING_IMAGE_WIDTHS } from './landing-image'

const BASE = 'https://proj.supabase.example.test'
const OWN = `${BASE}/storage/v1/object/public/branding/pages/p1/photo.jpg`

describe('landing-image', () => {
  let before
  beforeEach(() => { before = process.env.NEXT_PUBLIC_SUPABASE_URL; process.env.NEXT_PUBLIC_SUPABASE_URL = BASE })
  afterEach(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = before })

  it('rewrites only a raster file in this project\'s branding bucket', () => {
    expect(optimisable(OWN)).toBe(true)
    expect(optimisable(OWN.replace('.jpg', '.PNG'))).toBe(true)
    expect(optimisable(OWN.replace('.jpg', '.webp'))).toBe(true)
    expect(optimisable(OWN.replace('.jpg', '.svg'))).toBe(false)
    expect(optimisable(OWN.replace('.jpg', '.gif'))).toBe(false)
    expect(optimisable(OWN.replace('/branding/', '/email-images/'))).toBe(false)
    expect(optimisable('https://elsewhere.example.test/storage/v1/object/public/branding/a.jpg')).toBe(false)
    expect(optimisable(OWN.replace('https:', 'http:'))).toBe(false)
    expect(optimisable('')).toBe(false)
    expect(optimisable(null)).toBe(false)
  })

  it('leaves every picture as it is when no Supabase address is set', () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    expect(landingImageProps(OWN, { sizes: '100vw' })).toEqual({ src: OWN })
    expect(landingImageUrl(OWN, 1920)).toBe(OWN)
  })

  it('gives src, srcSet and sizes between the widths asked for', () => {
    const p = landingImageProps(OWN, { sizes: '300px', minWidth: 256, maxWidth: 828 })
    expect(p.sizes).toBe('300px')
    const entries = p.srcSet.split(', ')
    expect(entries.map((e) => e.split(' ')[1])).toEqual(['256w', '384w', '640w', '828w'])
    for (const e of entries) {
      const u = new URL(e.split(' ')[0], 'https://site.example.test')
      expect(u.pathname).toBe('/_next/image')
      expect(u.searchParams.get('url')).toBe(OWN)
      expect(u.searchParams.get('q')).toBe('75')
      expect(LANDING_IMAGE_WIDTHS).toContain(Number(u.searchParams.get('w')))
    }
    expect(p.src).toBe(entries[entries.length - 1].split(' ')[0])
  })

  it('returns the address alone for anything it may not rewrite', () => {
    const other = 'https://cdn.example.test/a.jpg'
    expect(landingImageProps(other, { sizes: '100vw' })).toEqual({ src: other })
    expect(landingImageProps(OWN)).toEqual({ src: OWN })
    expect(landingImageProps(undefined, { sizes: '100vw' })).toEqual({ src: undefined })
    expect(landingImageUrl(other, 1920)).toBe(other)
  })

  it('gives one address at an allowed width, and the original at any other', () => {
    const u = new URL(landingImageUrl(OWN, 1920), 'https://site.example.test')
    expect(u.searchParams.get('w')).toBe('1920')
    expect(u.searchParams.get('url')).toBe(OWN)
    expect(landingImageUrl(OWN, 1000)).toBe(OWN)
  })
})
