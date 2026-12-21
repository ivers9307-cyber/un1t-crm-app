// @vitest-environment jsdom
// CLASSCOACH.1 — the class coach preview dialog: what a manager reads.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react'
import ClassCoachPreviewDialog from './ClassCoachPreviewDialog'

const row = (id, date, start, status, coaches = []) => ({ id, name: 'DUO', date, start, end: '07:00', status, coaches })
const alex = { profile_id: 'p1', name: 'Alex Example', shift_start: '05:45', shift_end: '06:30' }
const WEEK = {
  week_start: '2027-01-11', week_end: '2027-01-17',
  summary: { total: 4, filled: 1, draft: 1, partial: 1, none: 1 },
  classes: [
    row('c1', '2027-01-11', '06:00', 'filled', [alex, { ...alex, profile_id: 'p2', name: 'Jordan Sample' }]),
    row('c2', '2027-01-11', '07:00', 'draft', [alex]),
    row('c3', '2027-01-12', '06:00', 'partial', [alex]),
    row('c4', '2027-01-12', '12:30', 'none'),
  ],
}
const reply = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) })
const show = () => render(<ClassCoachPreviewDialog locationId="loc1" weekStart="2027-01-11" weekLabel="11 – 17 Jan 2027" onClose={() => {}} />)

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('ClassCoachPreviewDialog', () => {
  it('asks for the week on screen and says nothing is sent', async () => {
    const fetchMock = vi.fn(() => reply({ success: true, data: WEEK }))
    vi.stubGlobal('fetch', fetchMock)
    show()
    await screen.findByText('1 of 4 classes have a coach on the published roster')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/schedule/class-coaches?location_id=loc1&start_date=2027-01-11')
    expect(screen.getByText(/nothing is sent to un1t\.online/i)).toBeTruthy()
  })

  it('lists each class under its day with its coaches or what is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ success: true, data: WEEK })))
    show()
    const monday = await screen.findByRole('region', { name: 'Monday 11 January' })
    const mon = within(monday).getAllByRole('listitem').map((li) => li.textContent)
    expect(mon[0]).toContain('Alex Example, Jordan Sample')
    expect(mon[0]).not.toContain('Not published')
    expect(mon[1]).toContain('Alex Example')
    expect(mon[1]).toContain('Not published')
    const tue = within(screen.getByRole('region', { name: 'Tuesday 12 January' })).getAllByRole('listitem').map((li) => li.textContent)
    expect(tue[0]).toContain('Alex Example (05:45–06:30)')
    expect(tue[0]).toContain('Part of class')
    expect(tue[1]).toContain('Nobody rostered')
  })

  it('says so when the week has no classes', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ success: true, data: { ...WEEK, classes: [], summary: { total: 0, filled: 0, draft: 0, partial: 0, none: 0 } } })))
    show()
    expect(await screen.findByText('No classes on un1t.online this week.')).toBeTruthy()
  })

  it('shows a failed load and tries again', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => reply({ success: false, error: 'Could not load the class coaches. Try again.' }, false))
      .mockImplementationOnce(() => reply({ success: true, data: WEEK }))
    vi.stubGlobal('fetch', fetchMock)
    show()
    await screen.findByText('Could not load the class coaches. Try again.')
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(await screen.findByText('1 of 4 classes have a coach on the published roster')).toBeTruthy()
  })
})
