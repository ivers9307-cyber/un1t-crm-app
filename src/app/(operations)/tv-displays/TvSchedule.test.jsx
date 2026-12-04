// @vitest-environment jsdom
//
// TVDATE.1 — the dated-image pieces of the web TV admin: the date label, the
// "Coming up" list and the Now / On a date choice.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import { formatScheduleDate, ComingUp, WhenChoice } from './TvSchedule.jsx'

afterEach(() => cleanup())

describe('formatScheduleDate', () => {
  it('reads the YYYY-MM-DD string as written, whatever the browser zone', () => {
    expect(formatScheduleDate('2026-12-01')).toBe('Tue 1 Dec')
    expect(formatScheduleDate('2027-01-01')).toBe('Fri 1 Jan')
  })
})

describe('ComingUp', () => {
  const entries = [
    { id: 'e1', show_on: '2026-11-29', source_ref: 'a', label: 'Open day', image_url: 'https://x.invalid/a.png', overridden_at: null },
    { id: 'e2', show_on: '2026-11-30', source_ref: 'b', label: null, image_url: 'https://x.invalid/b.png', overridden_at: null },
    { id: 'e3', show_on: '2026-12-02', source_ref: 'c', label: 'Sale', image_url: 'https://x.invalid/c.png', overridden_at: '2026-12-02T09:00:00Z' },
  ]

  it('says so when nothing is scheduled', () => {
    render(<ComingUp today="2026-11-29" entries={[]} onRemove={() => {}} />)
    expect(screen.getByText(/nothing scheduled/i)).toBeTruthy()
  })

  it("shows today's entry as Today and later ones as a readable date, each with a thumbnail", () => {
    const { container } = render(<ComingUp today="2026-11-29" entries={entries} onRemove={() => {}} />)
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('Mon 30 Nov')).toBeTruthy()
    expect(screen.getByText('Wed 2 Dec')).toBeTruthy()
    expect(container.querySelectorAll('img')).toHaveLength(3)
  })

  it('marks a replaced entry for today only', () => {
    const replaced = [{ ...entries[0], overridden_at: '2026-11-29T08:00:00Z' }, entries[2]]
    render(<ComingUp today="2026-11-29" entries={replaced} onRemove={() => {}} />)
    // the later entry carries an overridden_at too, but it is not today's
    expect(screen.getAllByText(/replaced by a manual push/i)).toHaveLength(1)
  })

  it('removing hands the entry back', () => {
    const onRemove = vi.fn()
    render(<ComingUp today="2026-11-29" entries={entries} onRemove={onRemove} />)
    fireEvent.click(screen.getAllByTitle('Remove')[1])
    expect(onRemove).toHaveBeenCalledWith(entries[1])
  })
})

describe('WhenChoice', () => {
  it('offers Now and On a date, and shows the date input (min = the studio\'s today) only for a date', () => {
    const onWhen = vi.fn()
    const { rerender } = render(<WhenChoice when="now" onWhen={onWhen} date="" onDate={() => {}} today="2026-11-29" />)
    expect(screen.queryByLabelText('Date')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'On a date' }))
    expect(onWhen).toHaveBeenCalledWith('date')
    rerender(<WhenChoice when="date" onWhen={onWhen} date="" onDate={() => {}} today="2026-11-29" />)
    const input = screen.getByLabelText('Date')
    expect(input.getAttribute('type')).toBe('date')
    expect(input.getAttribute('min')).toBe('2026-11-29')
  })
})
