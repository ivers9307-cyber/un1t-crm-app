// HOSTPORTAL.2 — Insights tab: signups card and ratings for the host's own
// event; another host's event id answers 404.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => { throw new Error('NOT_FOUND') }),
  redirect: vi.fn(() => { throw new Error('REDIRECT') }),
}))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => ({ host: { id: 'h1' } })) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
const state = { event: null }
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: () => {
      const b = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = async () => ({ data: state.event, error: null })
      return b
    },
  }),
}))
vi.mock('@/lib/event-stats', () => ({ loadEventStats: vi.fn() }))
vi.mock('@/lib/event-sales-series', () => ({ loadEventSalesSeries: vi.fn() }))
vi.mock('@/components/EventSalesChart', () => ({ default: function EventSalesChart() { return null } }))
vi.mock('@/components/EventSignupsCard', () => ({ default: function EventSignupsCard() { return null } }))
vi.mock('@/components/host/HostEventRatings', () => ({ default: function HostEventRatings() { return null } }))

const { default: Page } = await import('./page.js')
const { getCurrentHost } = await import('@/lib/host-auth')
const { loadEventStats } = await import('@/lib/event-stats')
const { default: EventSignupsCard } = await import('@/components/EventSignupsCard')
const { loadEventSalesSeries } = await import('@/lib/event-sales-series')
const { default: EventSalesChart } = await import('@/components/EventSalesChart')
const { default: HostEventRatings } = await import('@/components/host/HostEventRatings')

function find(el, type) {
  if (!el || typeof el !== 'object') return null
  if (Array.isArray(el)) { for (const c of el) { const f = find(c, type); if (f) return f } return null }
  if (el.type === type) return el
  return find(el.props?.children, type)
}
const params = { params: Promise.resolve({ id: 'e1' }) }
const STATS = { views: 10 }
const SERIES = { days: [], total_people: 0 }

beforeEach(() => {
  state.event = { id: 'e1', host_id: 'h1' }
  getCurrentHost.mockResolvedValue({ host: { id: 'h1' } })
  loadEventStats.mockReset()
  loadEventStats.mockResolvedValue({ ok: true, stats: STATS })
  loadEventSalesSeries.mockReset()
  loadEventSalesSeries.mockResolvedValue({ ok: true, series: SERIES })
})

describe('host event Insights tab', () => {
  it('redirects to login without a host session', async () => {
    getCurrentHost.mockResolvedValueOnce(null)
    await expect(Page(params)).rejects.toThrow('REDIRECT')
  })

  it("404s for another host's event, without reading stats", async () => {
    state.event = { id: 'e1', host_id: 'someone-else' }
    await expect(Page(params)).rejects.toThrow('NOT_FOUND')
    expect(loadEventStats).not.toHaveBeenCalled()
    expect(loadEventSalesSeries).not.toHaveBeenCalled()
  })

  it('passes the stats to the dark signups card and the event id to ratings', async () => {
    const el = await Page(params)
    expect(find(el, EventSignupsCard).props).toEqual({ stats: STATS, dark: true })
    expect(find(el, HostEventRatings).props).toEqual({ eventId: 'e1' })
  })

  it('passes stats={null} when the stats read is not ok', async () => {
    loadEventStats.mockResolvedValue({ ok: false, error: new Error('x') })
    const el = await Page(params)
    expect(find(el, EventSignupsCard).props.stats).toBeNull()
  })

  it('passes stats={null} when the stats loader throws', async () => {
    loadEventStats.mockRejectedValue(new Error('boom'))
    const el = await Page(params)
    expect(find(el, EventSignupsCard).props.stats).toBeNull()
  })
})

// HOSTTOOLS.1 — bookings over time, for the host's own event only.
describe('host event Insights tab: bookings over time', () => {
  it("reads the series for the host's own event and hands it to the dark chart", async () => {
    const el = await Page(params)
    expect(loadEventSalesSeries.mock.calls[0][1]).toBe('e1')
    expect(find(el, EventSalesChart).props).toEqual({ series: SERIES, dark: true })
  })

  it('hands the chart null when the read failed or was capped, so it says unavailable', async () => {
    loadEventSalesSeries.mockResolvedValue({ ok: false, reason: 'capped' })
    expect(find(await Page(params), EventSalesChart).props.series).toBeNull()
    loadEventSalesSeries.mockRejectedValue(new Error('boom'))
    const el = await Page(params)
    expect(find(el, EventSalesChart).props.series).toBeNull()
    expect(find(el, EventSignupsCard).props.stats).toEqual(STATS)
  })
})
