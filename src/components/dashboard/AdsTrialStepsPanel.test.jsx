// @vitest-environment jsdom
// TRIALPANEL.1 — the Ads page's "Trial page steps" panel. The server hands it
// the default period; another period is fetched from the route. Fictional ad
// names only: the repo is public.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'

const { default: AdsTrialStepsPanel } = await import('./AdsTrialStepsPanel.jsx')

const LOC = 'a0000000-0000-4000-8000-00000000000a'

function steps(over = {}) {
  return {
    available: true,
    failed: false,
    range: '30d',
    pagePath: '/trial',
    window: { since: '2026-11-24', until: '2026-12-24', zone: 'Europe/Dublin' },
    recorded: true,
    countedFrom: null,
    pickerVisits: 0,
    choseStudio: 0,
    stages: [
      { key: 'view', label: 'Saw the trial card', visits: 40, pctOfTop: 100, dropFromPrev: 0 },
      { key: 'class', label: 'Chose or skipped a class', visits: 20, pctOfTop: 50, dropFromPrev: 50, chose: 15, skipped: 6 },
      { key: 'checkout', label: 'Reached payment', visits: 10, pctOfTop: 25, dropFromPrev: 50 },
      { key: 'sales', label: 'Bought', visits: 4, pctOfTop: 10, dropFromPrev: 60 },
    ],
    ads: [
      { tag: 'fictional-ad-one', view: 25, classStep: 14, checkout: 8, sales: 3 },
      { tag: null, view: 15, classStep: 6, checkout: 2, sales: 1 },
    ],
    moreAds: 0,
    ...over,
  }
}
const SEVEN = steps({
  range: '7d',
  window: { since: '2026-12-17', until: '2026-12-24', zone: 'Europe/Dublin' },
  stages: [
    { key: 'view', label: 'Saw the trial card', visits: 9, pctOfTop: 100, dropFromPrev: 0 },
    { key: 'class', label: 'Chose or skipped a class', visits: 6, pctOfTop: 67, dropFromPrev: 33, chose: 6, skipped: 0 },
    { key: 'checkout', label: 'Reached payment', visits: 3, pctOfTop: 33, dropFromPrev: 50 },
    { key: 'sales', label: 'Bought', visits: 2, pctOfTop: 22, dropFromPrev: 33 },
  ],
  ads: [{ tag: 'fictional-ad-two', view: 9, classStep: 6, checkout: 3, sales: 2 }],
})

const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
const failed = () => ({ ok: false, status: 500, json: async () => ({ success: false, error: 'The trial page steps could not be read. Try again.' }) })
/** The stage's row: its label, its count and share, and its lines under the bar. (The by-ad table's headers repeat two of the labels.) */
const stage = (label) => within(screen.getByRole('list')).getByText(label).closest('li')
const pickRange = (key) => fireEvent.change(screen.getByLabelText('Date range'), { target: { value: key } })

beforeEach(() => {
  globalThis.fetch = vi.fn(async () => ok(SEVEN))
})
afterEach(() => cleanup())

describe('AdsTrialStepsPanel', () => {
  it('shows each stage with its visits and its share of the first', () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    expect(within(stage('Saw the trial card')).getByText('40 · 100%')).toBeTruthy()
    expect(within(stage('Chose or skipped a class')).getByText('20 · 50%')).toBeTruthy()
    expect(within(stage('Reached payment')).getByText('10 · 25%')).toBeTruthy()
    expect(within(stage('Bought')).getByText('4 · 10%')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says how the class stage splits, and marks the one biggest drop', () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    expect(within(stage('Chose or skipped a class')).getByText('15 chose a class · 6 skipped')).toBeTruthy()
    expect(screen.getAllByText(/biggest drop/)).toHaveLength(1)
    expect(within(stage('Bought')).getByText('−60% from previous — biggest drop')).toBeTruthy()
    expect(within(stage('Reached payment')).getByText('−50% from previous')).toBeTruthy()
  })

  it('names the page and the days counted', () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    expect(screen.getByText('Trial page steps')).toBeTruthy()
    expect(screen.getByText('Visits to /trial at this studio · 24 Nov 2026 to 24 Dec 2026')).toBeTruthy()
  })

  it('a one-day period is written as one day', () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps({ range: 'today', window: { since: '2026-12-24', until: '2026-12-24', zone: 'Europe/Dublin' } })} />)
    expect(screen.getByText('Visits to /trial at this studio · 24 Dec 2026')).toBeTruthy()
  })

  it('splits by ad, with untagged visits as one row', () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    const row = (name) => screen.getByText(name).closest('tr')
    expect([...row('fictional-ad-one').querySelectorAll('td')].map((td) => td.textContent)).toEqual(['fictional-ad-one', '25', '14', '8', '3'])
    expect([...row('No ad tag').querySelectorAll('td')].map((td) => td.textContent)).toEqual(['No ad tag', '15', '6', '2', '1'])
    expect(screen.queryByText(/not shown/)).toBeNull()
  })

  it('a long ad name keeps its whole text for the hover', () => {
    const long = `fictional-ad-${'long-name-'.repeat(12)}end`
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps({ ads: [{ tag: long, view: 2, classStep: 1, checkout: 0, sales: 0 }] })} />)
    expect(screen.getByText(long).getAttribute('title')).toBe(long)
  })

  it('an ad tag is only ever written as text, whatever the link carried', () => {
    const tag = '<img src=x onerror="window.__tagRan = true"><b>fictional</b>'
    const { container } = render(<AdsTrialStepsPanel locationId={LOC} initial={steps({ ads: [{ tag, view: 1, classStep: 0, checkout: 0, sales: 0 }] })} />)
    expect(screen.getByText(tag).closest('td').textContent).toBe(tag)
    expect(container.querySelector('img, b')).toBeNull()
    expect(globalThis.__tagRan).toBeUndefined()
  })

  it('says how many ad tags it left out', () => {
    const { rerender } = render(<AdsTrialStepsPanel locationId={LOC} initial={steps({ moreAds: 3 })} />)
    expect(screen.getByText('3 more ad tags not shown.')).toBeTruthy()
    rerender(<AdsTrialStepsPanel locationId={LOC} initial={steps({ moreAds: 1 })} />)
    expect(screen.getByText('1 more ad tag not shown.')).toBeTruthy()
  })

  it('shows the studio choice once, apart from the stages, only when someone met it', () => {
    const { rerender } = render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    expect(screen.queryByText(/no studio picked/)).toBeNull()
    rerender(<AdsTrialStepsPanel locationId={LOC} initial={steps({ pickerVisits: 12, choseStudio: 5 })} />)
    expect(screen.getByText('12 visits opened /trial with no studio picked · 5 chose this studio')).toBeTruthy()
    expect(screen.getByText('The same visits are filed under every studio the page offers: read this number once, never add it across studios.')).toBeTruthy()
    rerender(<AdsTrialStepsPanel locationId={LOC} initial={steps({ pickerVisits: 1, choseStudio: 0 })} />)
    expect(screen.getByText('1 visit opened /trial with no studio picked · 0 chose this studio')).toBeTruthy()
  })

  it('says where counting started when that is inside the period', () => {
    const { rerender } = render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    expect(screen.queryByText(/Counted from/)).toBeNull()
    rerender(<AdsTrialStepsPanel locationId={LOC} initial={steps({ countedFrom: '2026-12-24T18:39:57.033Z' })} />)
    expect(screen.getByText(/^Counted from 24 Dec 2026, 18:39/).textContent).toMatch(/first step was recorded\. Nothing before that is counted, sales included\.$/)
  })

  it('another period is fetched for this studio, and the default one is the server\'s again', async () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    pickRange('7d')
    expect(await screen.findByText('9 · 100%')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenLastCalledWith(`/api/dashboard/ads/trial-steps?location_id=${LOC}&range=7d`, expect.objectContaining({ credentials: 'same-origin' }))
    expect(screen.getByText('Visits to /trial at this studio · 17 Dec 2026 to 24 Dec 2026')).toBeTruthy()
    expect(screen.getByText('fictional-ad-two')).toBeTruthy()
    expect(screen.queryByText('40 · 100%')).toBeNull()

    pickRange('30d')
    expect(screen.getByText('40 · 100%')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('shows no number while another period loads', async () => {
    let release
    globalThis.fetch = vi.fn(() => new Promise((resolve) => { release = () => resolve(ok(SEVEN)) }))
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    pickRange('7d')
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.queryByText('40 · 100%')).toBeNull()
    release()
    expect(await screen.findByText('9 · 100%')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('a period that could not be read shows no number, and can be tried again', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(failed()).mockResolvedValueOnce(ok(SEVEN))
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    pickRange('7d')
    expect(await screen.findByText('The trial page steps could not be read.')).toBeTruthy()
    expect(screen.queryByText(/· 100%/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('9 · 100%')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a default period the server could not read says so, and Try again fetches it', async () => {
    globalThis.fetch = vi.fn(async () => ok(steps()))
    render(<AdsTrialStepsPanel locationId={LOC} initial={{ available: true, failed: true, range: '30d', pagePath: '/trial', window: { since: '2026-11-24', until: '2026-12-24', zone: 'Europe/Dublin' } }} />)
    expect(screen.getByText('The trial page steps could not be read.')).toBeTruthy()
    expect(screen.queryByText(/· 100%/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('40 · 100%')).toBeTruthy()
    expect(fetch).toHaveBeenLastCalledWith(`/api/dashboard/ads/trial-steps?location_id=${LOC}&range=30d`, expect.anything())
  })

  it('a studio whose trial page is gone shows no number', async () => {
    globalThis.fetch = vi.fn(async () => ok({ available: false }))
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    pickRange('7d')
    expect(await screen.findByText('The trial page steps could not be read.')).toBeTruthy()
    expect(screen.queryByText(/· 100%/)).toBeNull()
  })

  it('nothing recorded yet is said in words, with no row of zeros', () => {
    const none = steps({ recorded: false, stages: steps().stages.map((s) => ({ ...s, visits: 0, pctOfTop: 0, dropFromPrev: 0, chose: 0, skipped: 0 })), ads: [] })
    render(<AdsTrialStepsPanel locationId={LOC} initial={none} />)
    expect(screen.getByText('Nothing recorded yet. This fills in as people open /trial for this studio.')).toBeTruthy()
    expect(screen.queryByText('Saw the trial card')).toBeNull()
    expect(screen.queryByText('By ad')).toBeNull()
  })

  it('a quiet period says so', () => {
    const quiet = steps({ stages: steps().stages.map((s) => ({ ...s, visits: 0, pctOfTop: 0, dropFromPrev: 0, chose: 0, skipped: 0 })), ads: [] })
    render(<AdsTrialStepsPanel locationId={LOC} initial={quiet} />)
    expect(screen.getByText('No visits or sales in this period.')).toBeTruthy()
    expect(screen.queryByText('Saw the trial card')).toBeNull()
  })

  it('a sale with no visit in the period is still shown', () => {
    const lateSale = steps({
      stages: steps().stages.map((s) => (s.key === 'sales' ? { ...s, visits: 1, pctOfTop: 0, dropFromPrev: 0 } : { ...s, visits: 0, pctOfTop: 0, dropFromPrev: 0, chose: 0, skipped: 0 })),
      ads: [{ tag: null, view: 0, classStep: 0, checkout: 0, sales: 1 }],
    })
    render(<AdsTrialStepsPanel locationId={LOC} initial={lateSale} />)
    expect(within(stage('Bought')).getByText('1')).toBeTruthy()
    expect(within(stage('Saw the trial card')).getByText('0')).toBeTruthy()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('new numbers from the server replace the old ones on the default period', () => {
    const { rerender } = render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    const next = steps()
    next.stages = next.stages.map((s) => (s.key === 'view' ? { ...s, visits: 41 } : s))
    rerender(<AdsTrialStepsPanel locationId={LOC} initial={next} />)
    expect(screen.getByText('41 · 100%')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('offers the six periods, the Ads page\'s 30 days first chosen', () => {
    render(<AdsTrialStepsPanel locationId={LOC} initial={steps()} />)
    const select = screen.getByLabelText('Date range')
    expect(select.value).toBe('30d')
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Today', 'Yesterday', 'Last 7 days', 'Last 14 days', 'Last 30 days', 'Last 90 days'])
  })
})
