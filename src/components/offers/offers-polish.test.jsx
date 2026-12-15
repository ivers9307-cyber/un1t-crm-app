// OFFERSPOLISH.1 — the markup the /offers accessibility fixes rest on, read
// from the server render (what a phone or a screen reader receives first)
// and from the stylesheet itself.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('@/lib/revolut-embed', () => ({ loadRevolutSdk: vi.fn(), revolutMode: () => 'sandbox', revolutPublicKey: () => 'pk' }))

import OfferCheckout from './OfferCheckout'
import OfferMarquee from './OfferMarquee'

const css = readFileSync(new URL('../../app/offers/offers.css', import.meta.url), 'utf8')
const TERMS = { required: true, label: 'I accept the {terms} and {waiver}', terms_link_label: 'terms', waiver_link_label: 'waiver', terms_url: '/t', waiver_url: '/w' }

describe('offers checkout form', () => {
  const html = renderToStaticMarkup(<OfferCheckout studio="hatch-street" slug="x" priceLabel="€627" provider="un1t_online" terms={TERMS} />)

  // Attribute order is the renderer's business: read each tag on its own.
  const tag = (id) => html.match(new RegExp(`<input id="${id}"[^>]*>`))[0]

  it('names every field and tells the keyboard what it holds', () => {
    expect(tag('ofr-name')).toContain('name="name"')
    expect(tag('ofr-name')).toContain('autoComplete="name"')
    expect(tag('ofr-email')).toContain('name="email"')
    expect(tag('ofr-email')).toContain('autoCapitalize="none"')
    expect(tag('ofr-email')).toContain('spellCheck="false"')
    expect(tag('ofr-phone')).toContain('name="tel"')
    for (const id of ['ofr-name', 'ofr-email', 'ofr-phone']) expect(tag(id)).toMatch(/enterKeyHint="(next|go)"/)
  })

  it('ties the terms tick to its label by id', () => {
    expect(html).toContain('<label for="ofr-terms"')
    expect(tag('ofr-terms')).toContain('name="terms_accepted"')
    expect(tag('ofr-terms')).not.toContain('aria-invalid')
  })

  it('never renders a field under 16px, which iOS Safari zooms into', () => {
    const rule = css.match(/\.ofr-input \{[^}]*\}/)[0]
    expect(rule).toContain('font-size: max(16px, 1rem)')
    expect(rule).not.toMatch(/font-size: 1[0-5]px/)
  })
})

// STANDINGOFFER.1 — back from un1t.online's checkout. Only a dated sale has a
// bonus for staff to add; a standing offer must not promise one.
describe('the thank-you panel after un1t.online\'s checkout', () => {
  const back = (extra = {}) => renderToStaticMarkup(
    <OfferCheckout studio="hatch-street" slug="x" priceLabel="€99" provider="un1t_online" terms={TERMS} resumePurchaseId="p1" {...extra} />,
  )

  it('a standing offer promises no bonus', () => {
    const html = back({ standing: true })
    expect(html).toContain('Thanks, your payment is with un1t.online. Your purchase is on your account as soon as the payment goes through.')
    expect(html).not.toContain('bonus')
  })

  it('a dated sale still says the bonus is added within 24 hours', () => {
    expect(back()).toContain('within 24 hours to add your bonus')
  })
})

describe('offers marquee', () => {
  const html = renderToStaticMarkup(<OfferMarquee text="HEAD START · " />)

  it('hides the repeated words but not the pause button', () => {
    expect(html).toMatch(/^<div class="ofr-strip" data-paused="false">/)
    expect(html).toContain('<span aria-hidden="true">HEAD START · </span>')
    expect(html).toMatch(/<button type="button" class="ofr-strip-toggle" aria-label="Pause the scrolling banner">/)
  })

  it('moves only for people who have not asked for reduced motion', () => {
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/, '')
    expect(outside).not.toMatch(/animation: ofr-slide/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*animation: ofr-slide 18s linear infinite/)
    expect(css).toMatch(/\.ofr-strip\[data-paused="true"\] > span \{ animation-play-state: paused; \}/)
  })
})

// OFFERSSNOW.1 — falling snow. It is decoration that moves for ever, so it
// follows the banner's rules: hidden from screen readers, never in the way of
// a tap, still for people who asked for reduced motion, and stopped by the
// same pause button.
describe('offers snow', () => {
  const html = renderToStaticMarkup(<OfferMarquee text="GIFT CARDS · " snow />)
  const layer = html.match(/<div class="ofr-snow"[^>]*>[\s\S]*<\/div>$/)?.[0] ?? ''

  it('is not rendered unless asked for', () => {
    expect(renderToStaticMarkup(<OfferMarquee text="GIFT CARDS · " />)).not.toContain('ofr-snow')
  })

  it('comes straight after the banner, hidden from screen readers', () => {
    expect(html).toMatch(/^<div class="ofr-strip" data-paused="false">[\s\S]*?<\/div><div class="ofr-snow" aria-hidden="true">/)
  })

  it('has a few dozen flakes, each with its own place, size, speed and start', () => {
    const flakes = layer.match(/<i style="[^"]*">/g) || []
    expect(flakes.length).toBeGreaterThanOrEqual(30)
    expect(flakes.length).toBeLessThanOrEqual(60)
    for (const f of flakes) {
      expect(f).toMatch(/--x:\d+(\.\d+)?%/)
      expect(f).toMatch(/--s:\dpx/)
      expect(f).toMatch(/--t:\d+(\.\d+)?s/)
      // A negative start, so the sky is already full when the page opens.
      expect(f).toMatch(/--d:-\d+(\.\d+)?s/)
    }
    expect(new Set(flakes).size).toBeGreaterThan(flakes.length * 0.9)
  })

  it('renders the same flakes every time, so the server and the browser agree', () => {
    expect(renderToStaticMarkup(<OfferMarquee text="GIFT CARDS · " snow />)).toBe(html)
  })

  it('says the pause button stops the snow too', () => {
    expect(html).toContain('aria-label="Pause the banner and the snow"')
  })

  it('moves only for people who have not asked for reduced motion', () => {
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, '')
    expect(outside).toMatch(/\.ofr-snow \{ display: none; \}/)
    expect(outside).not.toMatch(/animation: ofr-snow/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*\.ofr-snow \{ display: block;[^}]*pointer-events: none;/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*animation: ofr-snow-fall/)
  })

  it('stops with the banner\'s pause button', () => {
    expect(css).toMatch(/\.ofr-strip\[data-paused="true"\] \+ \.ofr-snow i, \.ofr-strip\[data-paused="true"\] \+ \.ofr-snow b \{ animation-play-state: paused; \}/)
  })
})

