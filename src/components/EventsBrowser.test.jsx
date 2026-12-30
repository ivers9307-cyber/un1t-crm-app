// @vitest-environment jsdom
// EVENTSLIST.1 — the staff events list: the next event, the months, the
// filters, and that every action the old row had is still one or two presses away.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
import EventsBrowser from './EventsBrowser.jsx'

const ev = (id, extra = {}) => ({
  id, name: `Event ${id}`, slug: id, kind: 'workshop', race_date: '2027-01-09', start_time: '10:00:00', hosted_by: null, shared: false,
  is_public: true, days_away: 12, taken: 18, capacity: 24, unit: 'places', people: 18, waiting: 0, sale: { label: 'On sale', tone: 'mint' },
  preview_url: `https://example.test/event/${id}?preview=1`, show_donations: false, show_raffle: false, ...extra,
})
const TABS = [{ id: 'upcoming', label: 'Upcoming', href: '/events' }, { id: 'past', label: 'Past', href: '/events?tab=past' }]
const KINDS = [{ value: 'race', label: 'Race' }, { value: 'workshop', label: 'Workshop' }]
const show = (props) => render(<EventsBrowser tab="upcoming" tabs={TABS} kinds={KINDS} hosts={['Harbour Coaching']} {...props} />)
const LIST = [
  ev('page', { name: 'Trial sign-up', race_date: null, start_time: null, days_away: null, capacity: null, taken: 41, people: 41 }),
  ev('soon', { name: 'Rowing workshop' }),
  ev('race', { name: 'Winter race', kind: 'race', race_date: '2027-01-30', unit: 'teams', people: 88, show_raffle: true, show_donations: true }),
  ev('host', { name: 'Strength day', race_date: '2027-02-17', hosted_by: 'Harbour Coaching', waiting: 4, sale: { label: 'Full', tone: 'apricot' } }),
]
const headings = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
const row = (name) => screen.getByRole('link', { name }).closest('li')

afterEach(cleanup)

describe('EventsBrowser', () => {
  it('leads with the next event, then the months, then what has no date', () => {
    show({ events: LIST })
    expect(headings()).toEqual(['Rowing workshop', 'January 2027', 'February 2027', 'No set date'])
    const next = screen.getByRole('region', { name: 'Next event' })
    expect(next.textContent).toContain('Next, in 12 days')
    expect(next.textContent).toContain('Saturday 9 January at 10:00')
    expect(next.textContent).toContain('6 left')
    expect(within(next).getByRole('link', { name: 'Check in' }).getAttribute('href')).toBe('/events/soon/checkin')
    expect(row('Strength day').textContent).toContain('4 on the waiting list')
    expect(row('Winter race').textContent).toContain('88 people')
  })

  it('searches and filters into one plain list, and clears', () => {
    show({ events: LIST })
    fireEvent.change(screen.getByLabelText('Search events'), { target: { value: 'rowing' } })
    expect(screen.queryByRole('region', { name: 'Next event' })).toBeNull()
    expect(headings()).toEqual(['January 2027'])
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'race' } })
    expect(screen.getByText('No events match')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(headings()).toHaveLength(4)
    fireEvent.change(screen.getByLabelText('Run by'), { target: { value: 'Harbour Coaching' } })
    expect(headings()).toEqual(['February 2027'])
  })

  it('keeps every other action behind More, and closes on Escape', () => {
    show({ events: LIST })
    const more = screen.getByRole('button', { name: 'More for Winter race' })
    fireEvent.click(more)
    const hrefs = [...more.parentElement.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/events/race/control', '/events/race/checkin', '/events/race/donations', '/events/race/raffle', 'https://example.test/event/race?preview=1', '/api/events/race/qr-code'])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(more.parentElement.querySelector('a')).toBeNull()
    expect(document.activeElement).toBe(more)
  })

  it('opens the copy form under the event and Cancel puts it away', () => {
    show({ events: LIST })
    fireEvent.click(screen.getByRole('button', { name: 'More for Strength day' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy to a new date' }))
    expect(within(row('Strength day')).getByLabelText('New date').value).toBe('2027-02-24')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('New date')).toBeNull()
  })

  it('shows past events as quiet lines that can still be edited', () => {
    show({ tab: 'past', events: [ev('old', { race_date: '2026-12-20', days_away: null, sale: null })] })
    expect(headings()).toEqual(['December 2026'])
    expect(screen.getByRole('link', { name: 'Open Event old' }).getAttribute('href')).toBe('/events/old/teams')
    fireEvent.click(screen.getByRole('button', { name: 'More for Event old' }))
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/events/old/edit')
  })

  it('says there are none only when the read worked', () => {
    show({ events: [] })
    expect(screen.getByText('No upcoming events')).toBeTruthy()
    cleanup()
    show({ events: [], loadFailed: true })
    expect(screen.queryByText('No upcoming events')).toBeNull()
  })
})
