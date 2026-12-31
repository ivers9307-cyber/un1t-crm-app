import { describe, it, expect, vi, beforeEach } from 'vitest'

const api = vi.fn(async () => ({ success: true }))
vi.mock('./api', () => ({ api: (...a) => api(...a) }))
const calls = await import('./marketing-api')
const {
  count, euro, share, plural, dayLabel, everyDay, bestDay, biggestDrop, notRunning, emailStatusTag, emailSummary, shortLink,
} = await import('./marketing-report')

describe('figures', () => {
  it('writes what is known and dashes what is not, never a zero', () => {
    expect([count(12345), euro(1234.5), euro(20), euro(0), share(0.4387), share(0)]).toEqual(['12,345', '€1,234.50', '€20', '€0', '43.9%', '0%'])
    for (const f of [count, euro, share]) expect([f(null), f(undefined), f(NaN)]).toEqual(['–', '–', '–'])
    expect([plural(1, 'visit'), plural(2, 'visit')]).toEqual(['1 visit', '2 visits'])
  })
  it('names a calendar day without a clock', () => {
    expect([dayLabel('2026-03-01'), dayLabel('2026-12-31'), dayLabel(null)]).toEqual(['1 Mar', '31 Dec', ''])
  })
})

describe('the trend', () => {
  it('puts quiet days back, over a month end and the clock change', () => {
    const days = everyDay([{ date: '2026-03-27', spend: 5, bookings: 1 }, { date: '2026-04-01', spend: 9, bookings: 0 }])
    expect(days.map((d) => d.date)).toEqual(['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31', '2026-04-01'])
    expect(days[1]).toEqual({ date: '2026-03-28', spend: 0, bookings: 0 })
    expect(everyDay([])).toEqual([])
    expect(everyDay(undefined)).toEqual([])
  })
  it('finds the best day, and none when nothing happened', () => {
    const days = [{ date: 'a', spend: 1, bookings: 0 }, { date: 'b', spend: 3, bookings: 0 }]
    expect(bestDay(days, 'spend').date).toBe('b')
    expect(bestDay(days, 'bookings')).toBeNull()
  })
})

describe('stages, ads and emails', () => {
  it('marks the step that loses the most, and none when none does', () => {
    expect(biggestDrop([{ dropFromPrev: 0 }, { dropFromPrev: 20 }, { dropFromPrev: 60 }, { dropFromPrev: 10 }])).toBe(2)
    expect(biggestDrop([{ dropFromPrev: 0 }, { dropFromPrev: 0 }])).toBe(-1)
  })
  it('an ad with no status is not called stopped', () => {
    expect([notRunning({ status: 'PAUSED' }), notRunning({ status: 'ACTIVE' }), notRunning({ status: null })]).toEqual([true, false, false])
  })
  it('sums up an email, and tags only one that did not simply go out', () => {
    expect(emailSummary({ sent: 1200, open_rate: 0.4, click_rate: 0.051 })).toBe('1,200 sent · 40% opened · 5.1% clicked')
    expect(emailSummary({ sent: 0 })).toBe('Nobody was sent this')
    expect([emailStatusTag('sent'), emailStatusTag('failed').label]).toEqual([null, 'Failed'])
  })
  it('shortens a link', () => expect(shortLink('https://www.example.test/offers/')).toBe('example.test/offers'))
})

describe('marketing-api', () => {
  beforeEach(() => api.mockClear())
  it('asks for the studio it is given, in the address and the header', async () => {
    await calls.fetchAdsReport('loc-1')
    await calls.fetchTrialSteps('loc-1', '7d')
    await calls.fetchEmailResults('loc-1', 50)
    expect(api.mock.calls).toEqual([
      ['/api/dashboard/ads/report?location_id=loc-1', { locationId: 'loc-1' }],
      ['/api/dashboard/ads/trial-steps?location_id=loc-1&range=7d', { locationId: 'loc-1' }],
      ['/api/communications/campaigns/results?location_id=loc-1&limit=50', { locationId: 'loc-1' }],
    ])
  })
  it('one email: its totals, links and outcomes are three requests', async () => {
    await calls.fetchEmailResult('a/b')
    await calls.fetchEmailLinks('c1')
    await calls.fetchEmailOutcomes('c1', 14)
    expect(api.mock.calls.map((c) => c[0])).toEqual([
      '/api/communications/campaigns/a%2Fb/results', '/api/campaigns/c1/links', '/api/campaigns/c1/outcomes?window_days=14',
    ])
  })
})
