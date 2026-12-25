// @vitest-environment jsdom
// HOSTSTATS.1 — the Signups card: the four figures, the source list and the
// waitlist line, with the unavailable copy when the stats could not be read.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import EventSignupsCard from './EventSignupsCard.jsx'

afterEach(cleanup)

const STATS = {
  views: 48, unique_visitors: 40, registrations: 6, bookings: 5, people: 11, visitors_booked: 5, conversion_pct: 12.5,
  by_source: [
    { source: 'host_email', label: 'Host email', views: 30, bookings: 4, people: 10 },
    { source: 'instagram', label: 'Instagram', views: 10, bookings: 1, people: 1 },
  ],
  waitlist: { waiting: 3, offered: 1, claimed: 2 },
  capped: false,
}

describe('EventSignupsCard', () => {
  it('shows the four figures and the sources', () => {
    render(<EventSignupsCard stats={STATS} />)
    expect(screen.getByText('Signups')).toBeTruthy()
    expect(screen.getByText('48')).toBeTruthy()
    expect(screen.getByText('40')).toBeTruthy()
    // Booked is people; the bookings they came in sit under it.
    expect(screen.getByText('People booked')).toBeTruthy()
    expect(screen.getByText('11')).toBeTruthy()
    expect(screen.getByText('in 5 bookings')).toBeTruthy()
    expect(screen.getByText('Visitors who booked')).toBeTruthy()
    expect(screen.getByText('12.5%')).toBeTruthy()
    expect(screen.getByText('Host email')).toBeTruthy()
    expect(screen.getByText('Instagram')).toBeTruthy()
    expect(screen.getByText('30 views · 10 people booked')).toBeTruthy()
    expect(screen.getByText('10 views · 1 person booked')).toBeTruthy()
    expect(screen.getByText(/3 waiting/)).toBeTruthy()
    expect(screen.getByText(/1 offered/)).toBeTruthy()
    expect(screen.getByText(/2 booked from the list/)).toBeTruthy()
  })
  it('a null conversion is a dash; an empty waitlist and no sources show no lines', () => {
    render(<EventSignupsCard stats={{ ...STATS, conversion_pct: null, by_source: [], waitlist: { waiting: 0, offered: 0, claimed: 0 } }} />)
    expect(screen.getByText('—')).toBeTruthy()
    expect(screen.queryByText(/waiting/)).toBeNull()
    expect(screen.queryByText('Where they came from')).toBeNull()
  })
  it('a zero conversion reads 0%', () => {
    render(<EventSignupsCard stats={{ ...STATS, conversion_pct: 0 }} />)
    expect(screen.getByText('0%')).toBeTruthy()
  })
  it('null stats → the unavailable copy', () => {
    render(<EventSignupsCard stats={null} />)
    expect(screen.getByText('Signup stats unavailable right now.')).toBeTruthy()
  })
  // EVENTFUNNEL.1
  it('shows the funnel under the figures, each step with its share of the visitors', () => {
    const funnel = { since: '2026-12-01T10:00:00.000Z', visitors: 40, started: 20, submitted: 10, checkout_opened: 8, paid: 5, took_payment: true }
    render(<EventSignupsCard stats={{ ...STATS, funnel }} />)
    const list = screen.getByText('From visit to booking').parentElement.querySelector('ol')
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Visitors40', 'Started the form20 · 50%', 'Submitted10 · 25%', 'Opened checkout8 · 20%', 'Paid5 · 13%',
    ])
  })
  it('a free event (took_payment false) has no checkout line and ends on Booked', () => {
    const funnel = { since: '2026-12-01T10:00:00.000Z', visitors: 4, started: 2, submitted: 1, checkout_opened: 0, paid: 1, took_payment: false }
    render(<EventSignupsCard stats={{ ...STATS, funnel }} dark />)
    const list = screen.getByText('From visit to booking').parentElement.querySelector('ol')
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Visitors4', 'Started the form2 · 50%', 'Submitted1 · 25%', 'Booked1 · 25%'])
  })
  it('no funnel on record: the block is left out, not shown as zeros', () => {
    render(<EventSignupsCard stats={{ ...STATS, funnel: null }} />)
    expect(screen.queryByText('From visit to booking')).toBeNull()
    expect(screen.queryByText('Started the form')).toBeNull()
  })
})
