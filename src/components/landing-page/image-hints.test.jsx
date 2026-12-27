// @vitest-environment jsdom
//
// PERF.8 — loading hints on the landing pages' visitor images. The first image
// a visitor sees is asked for early and never deferred; the ones further down
// wait until they are near the screen. The header logo is above the fold, so it
// is decoded off the main thread but not deferred.
//
// The `hero` block has no case for its image: it is a CSS background, so there
// is no <img> to hint.
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { GalleryBlock, PillarsBlock, ReviewsBlock, SiteHeader } from './BlockRenderers'
import CampaignHero from './CampaignHero'
import VideoTestimonials from './VideoTestimonials'
import InstagramStrip from './InstagramStrip'

const SRC = 'https://cdn.example.test/photo.jpg'

// Parsed, so attribute names match however React spells them.
function images(element) {
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(element), 'text/html')
  return [...doc.querySelectorAll('img')]
}
const hints = (img) => ({
  loading: img.getAttribute('loading'),
  decoding: img.getAttribute('decoding'),
  fetchpriority: img.getAttribute('fetchpriority'),
})

const DEFERRED = { loading: 'lazy', decoding: 'async', fetchpriority: null }

describe('landing-page image hints', () => {
  it('asks for the campaign hero poster first', () => {
    const [img, ...rest] = images(<CampaignHero posterUrl={SRC} heading="H" />)
    expect(rest).toHaveLength(0)
    expect(hints(img)).toEqual({ loading: null, decoding: 'async', fetchpriority: 'high' })
  })

  it.each([
    ['gallery', <GalleryBlock key="g" block={{ id: 'g', type: 'gallery', items: [{ url: SRC }] }} />],
    ['pillars', <PillarsBlock key="p" block={{ id: 'p', type: 'pillars', items: [{ title: 'T', photo_url: SRC }] }} />],
    ['review author photo', (
      <ReviewsBlock
        key="r"
        block={{ id: 'r', type: 'reviews', min_rating: 4 }}
        reviewsData={{ reviews: [{ id: '1', rating: 5, comment: 'Great', author_name: 'A', author_photo_url: SRC, review_time: '2026-01-01', hidden: false }] }}
      />
    )],
    ['video testimonial poster', <VideoTestimonials key="v" items={[{ video_url: 'https://cdn.example.test/c.mp4', poster_url: SRC }]} />],
    ['Instagram tile', <InstagramStrip key="i" posts={[{ id: '1', permalink: 'https://example.test/p', thumb_url: SRC }]} />],
  ])('defers the %s', (_name, element) => {
    const found = images(element)
    expect(found.length).toBeGreaterThan(0)
    for (const img of found) expect(hints(img)).toEqual(DEFERRED)
  })

  it('decodes the header logo off the main thread without deferring it', () => {
    const [img] = images(<SiteHeader logoUrl={SRC} />)
    expect(hints(img)).toEqual({ loading: null, decoding: 'async', fetchpriority: null })
  })
})
