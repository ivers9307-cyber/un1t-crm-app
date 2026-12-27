import { describe, it, expect, vi } from 'vitest'
import { settledMarkup } from '../../../tests/_settled-markup.js'
// The stub prints the props it was handed as raw JSON (inner HTML, so React
// does not escape the quotes to &quot; the way it would in an attribute).
vi.mock('./PaidTrialFunnel', () => ({ default: (p) => <div data-funnel="" dangerouslySetInnerHTML={{ __html: JSON.stringify({ keys: p.studios.map((s) => s.key), initial: p.initialStudio, returnPath: p.returnPath, preview: p.preview }) }} /> }))
import BlockRenderer, { HeroBlock } from './BlockRenderers.jsx'

const hero = { id: 'h', type: 'hero', eyebrow: 'Stillorgan, Dublin', headline: 'Fourteen days.', subhead: 'Every class.', subtext: 'Pay once.', image_url: 'https://x/y.jpg' }
const studio = { key: 'stillorgan', label: 'UN1T Stillorgan', sellable: true, block: {}, priceCents: 3900, currency: 'EUR', durationDays: 14, productName: 'Reset' }
const trial = { studio, returnPath: '/stillorgan', resumePurchaseId: null, cancelled: false, hatchTerms: null, preview: false }

describe('HeroBlock trial-first (TRIALFIRST.1)', () => {
  it('renders the card beside mixed-case copy under id=trial, with no marquee, cue or hero button', async () => {
    const html = await settledMarkup(<HeroBlock block={hero} trial={trial} ctaHref="#trial" ctaLabel="Start" />)
    expect(html).toContain('id="trial"')
    expect(html).toContain('"keys":["stillorgan"],"initial":"stillorgan","returnPath":"/stillorgan","preview":false')
    expect(html).toContain('Fourteen days.')
    expect(html).not.toMatch(/<h1[^>]*uppercase/)
    expect(html).not.toContain('lp-marquee-track')
    expect(html).not.toContain('lp-cue')
    expect(html).not.toContain('class="lp-btn')
  })
  it('HEROFIT.1: on a phone the copy and the card share one column that cannot grow past the screen', async () => {
    const html = await settledMarkup(<HeroBlock block={hero} trial={trial} />)
    // A grid with no column template sizes its one column to the widest child
    // (the day picker's scrolling row); grid-cols-1 holds it to the screen.
    // HEROFIT.2: from md the card's column may shrink below the day row (which
    // scrolls); the copy's column keeps its automatic minimum, so a long
    // headline word widens it and never runs under the card.
    expect(html).toMatch(/class="[^"]*\bgrid grid-cols-1 md:grid-cols-\[1\.05fr_minmax\(0,1fr\)\][^"]*"/)
  })
  it('without trial the classic hero is unchanged (marquee, cue, button)', async () => {
    const html = await settledMarkup(<HeroBlock block={hero} ctaHref="#waitlist" ctaLabel="Join" />)
    expect(html).toContain('lp-marquee-track')
    expect(html).toContain('lp-cue')
    expect(html).toContain('Join')
    expect(html).not.toContain('id="trial"')
  })
  it('an empty hero block still renders the card on the wordmark backdrop', async () => {
    const html = await settledMarkup(<HeroBlock block={{ id: 'h', type: 'hero' }} trial={trial} wordmark="UN1T" />)
    expect(html).toContain('id="trial"')
    expect(html).toContain('lp-outline')
    expect(html).toContain('"keys":["stillorgan"]')
  })
  it('keeps every copy field, with the subhead as a grey block span', async () => {
    const html = await settledMarkup(<HeroBlock block={hero} trial={trial} />)
    expect(html).toContain('Stillorgan, Dublin')
    expect(html).toContain('<span class="block text-white/50 text-[clamp(1.35rem,3vw,2.4rem)] leading-[1.1] mt-2">Every class.</span>')
    expect(html).toContain('Pay once.')
    expect(html).toContain('md:grid-cols-[1.05fr_minmax(0,1fr)]')
    expect(html).toContain('lp-kenburns')
  })
  it('the video still wins over the image in the trial-first backdrop', async () => {
    const html = await settledMarkup(<HeroBlock block={{ ...hero, video_url: 'https://x/v.mp4' }} trial={trial} />)
    expect(html).toContain('<video')
    expect(html).not.toContain('lp-kenburns')
  })
})

describe('BlockRenderer trial props (TRIALFIRST.1)', () => {
  it('forwards trial to the hero', async () => {
    const html = await settledMarkup(<BlockRenderer block={hero} trial={trial} />)
    expect(html).toContain('id="trial"')
    expect(html).toContain('"keys":["stillorgan"]')
  })
  it('forwards trialShown to the lead form as compact', async () => {
    const lead = { id: 'l', type: 'lead_form', heading: 'Not ready yet?', subtext: 'Keep in touch.' }
    expect(await settledMarkup(<BlockRenderer block={lead} publicPath="x" trialShown />)).toContain('bg-lp-pale')
    expect(await settledMarkup(<BlockRenderer block={lead} publicPath="x" />)).not.toContain('bg-lp-pale')
  })
})
