// @vitest-environment jsdom
// LPIMG.1: a landing-page picture in this project's branding bucket is asked
// for at the size it is drawn; any other address is left as it is.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import VideoTestimonials from './VideoTestimonials'

const BASE = 'https://proj.supabase.example.test'
const OWN = `${BASE}/storage/v1/object/public/branding/pages/p1/poster.jpg`
const OTHER = 'https://cdn.example.test/poster.jpg'

describe('landing-page picture sizes', () => {
  let before
  beforeEach(() => { before = process.env.NEXT_PUBLIC_SUPABASE_URL; process.env.NEXT_PUBLIC_SUPABASE_URL = BASE })
  afterEach(() => { cleanup(); process.env.NEXT_PUBLIC_SUPABASE_URL = before })

  it('a testimonial poster in the branding bucket gets a srcset from the optimiser', () => {
    const { container } = render(<VideoTestimonials items={[{ video_url: 'https://cdn.example.test/v.mp4', poster_url: OWN, name: 'A' }]} />)
    const img = container.querySelector('img')
    expect(img.getAttribute('sizes')).toBe('300px')
    expect(img.getAttribute('srcset')).toContain(`/_next/image?url=${encodeURIComponent(OWN)}&w=384&q=75 384w`)
    expect(img.getAttribute('src')).toContain('/_next/image?url=')
    expect(img.getAttribute('loading')).toBe('lazy')
  })

  it('a poster from anywhere else keeps its own address and no srcset', () => {
    const { container } = render(<VideoTestimonials items={[{ video_url: 'https://cdn.example.test/v.mp4', poster_url: OTHER, name: 'A' }]} />)
    const img = container.querySelector('img')
    expect(img.getAttribute('src')).toBe(OTHER)
    expect(img.hasAttribute('srcset')).toBe(false)
  })
})
