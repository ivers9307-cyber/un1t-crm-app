// @vitest-environment jsdom
// HOSTTOOLS.1 — the Bookings over time chart: a picture, a sentence that says
// the same thing, and a table for a screen reader.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import EventSalesChart, { salesSummary } from './EventSalesChart.jsx'

afterEach(cleanup)

const SERIES = {
  total_bookings: 3, total_people: 6, first_day: '2026-06-01', last_day: '2026-06-04', event_day: '2026-06-04',
  busiest: { day: '2026-06-03', people: 4, bookings: 1 }, clipped: false,
  days: [
    { day: '2026-06-01', bookings: 2, people: 2, total_bookings: 2, total_people: 2 },
    { day: '2026-06-02', bookings: 0, people: 0, total_bookings: 2, total_people: 2 },
    { day: '2026-06-03', bookings: 1, people: 4, total_bookings: 3, total_people: 6 },
    { day: '2026-06-04', bookings: 0, people: 0, total_bookings: 3, total_people: 6 },
  ],
}

describe('EventSalesChart', () => {
  it('says what it shows in a sentence, and labels the picture with the same words', () => {
    render(<EventSalesChart series={SERIES} />)
    const summary = '6 people in 3 bookings since 1 Jun. Busiest day: 3 Jun (4 people).'
    expect(salesSummary(SERIES)).toBe(summary)
    expect(screen.getByText(summary)).toBeTruthy()
    expect(screen.getByRole('img', { name: summary })).toBeTruthy()
  })

  it('draws a bar for each day with a booking and one line for the running total', () => {
    const { container } = render(<EventSalesChart series={SERIES} />)
    expect([...container.querySelectorAll('rect')].map((r) => r.getAttribute('data-day'))).toEqual(['2026-06-01', '2026-06-03'])
    const points = container.querySelector('polyline').getAttribute('points').split(' ')
    expect(points).toHaveLength(4)
    // The total never falls: each y is at or above the one before it (smaller y is higher).
    const ys = points.map((p) => Number(p.split(',')[1]))
    expect(ys.every((y, i) => i === 0 || y <= ys[i - 1])).toBe(true)
    expect(screen.getByText('1 Jun', { selector: 'span' })).toBeTruthy()
    expect(screen.getByText('4 Jun (event day)')).toBeTruthy()
  })

  it('carries a table of the days that had a booking, for a screen reader', () => {
    render(<EventSalesChart series={SERIES} />)
    const table = screen.getByRole('table', { name: 'Bookings by day' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3) // header + two days
    expect(rows[1].textContent).toBe('1 Jun222')
    expect(rows[2].textContent).toBe('3 Jun146')
  })

  it('says unavailable when the read failed, and never draws', () => {
    const { container } = render(<EventSalesChart series={null} dark />)
    expect(screen.getByText('Bookings over time unavailable right now.')).toBeTruthy()
    expect(container.querySelector('svg')).toBeNull()
  })

  it('says so when there are no bookings yet', () => {
    const { container } = render(<EventSalesChart series={{ ...SERIES, total_bookings: 0, total_people: 0, days: [], busiest: null, first_day: null }} />)
    expect(screen.getByText('No bookings yet.')).toBeTruthy()
    expect(container.querySelector('svg')).toBeNull()
  })

  it('one day of bookings still draws, and uses the singular', () => {
    const one = { ...SERIES, total_bookings: 1, total_people: 1, first_day: '2026-06-01', last_day: '2026-06-01', event_day: '2026-06-09', busiest: { day: '2026-06-01', people: 1, bookings: 1 }, days: [{ day: '2026-06-01', bookings: 1, people: 1, total_bookings: 1, total_people: 1 }] }
    const { container } = render(<EventSalesChart series={one} />)
    expect(screen.getByText('1 person in 1 booking since 1 Jun.')).toBeTruthy()
    expect(container.querySelectorAll('rect')).toHaveLength(1)
  })

  it('renders the same markup on the server whatever the clock (no dates are built)', () => {
    const tz = process.env.TZ
    process.env.TZ = 'Pacific/Kiritimati'
    const a = renderToString(<EventSalesChart series={SERIES} dark />)
    process.env.TZ = 'America/Los_Angeles'
    const b = renderToString(<EventSalesChart series={SERIES} dark />)
    process.env.TZ = tz
    expect(a).toBe(b)
    expect(a).toContain('1 Jun')
  })

  it('uses the host tokens when dark and the CRM tokens otherwise', () => {
    const { container, unmount } = render(<EventSalesChart series={SERIES} dark />)
    expect(container.querySelector('section').className).toContain('bg-host-panel')
    unmount()
    const light = render(<EventSalesChart series={SERIES} />)
    expect(light.container.querySelector('section').className).toContain('bg-un1t-surface')
  })
})
