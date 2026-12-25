// @vitest-environment jsdom
// "My roster" opens on Week on a phone and on Upcoming anywhere wider, and the
// person's own choice then stands.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import MonthRoster from './MonthRoster'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
afterEach(() => { cleanup(); delete window.matchMedia })

const shift = { id: 's1', status: 'scheduled', shift_date: '2099-06-10', location_id: 'loc-1', block_start_time: '09:00:00', block_end_time: '12:00:00', shift_templates: { name: 'Morning' }, locations: { id: 'loc-1', name: 'Studio North' } }
const props = {
  weeks: [[{ iso: '2099-06-10', dayNum: 10, inMonth: true, isToday: false, isPast: false, shifts: [shift] }]],
  monthLabel: '8 June to 26 July', monthSummary: '1 shift, 3 hours', todayIso: '2099-06-09', showLocation: true,
  weekPanels: [{ title: 'This week', startIso: '2099-06-08', endIso: '2099-06-14', shifts: [shift] }],
}
const width = (phone) => { window.matchMedia = () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) }
const pressed = () => screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent)

describe('MonthRoster: which view opens', () => {
  it('a phone opens on Week', () => {
    width(true)
    render(<MonthRoster {...props} />)
    expect(pressed()).toEqual(['Week'])
    expect(screen.getByText('8 to 14 June')).toBeTruthy()
    expect(screen.getByRole('button', { name: /09:00 to 12:00.*Morning, Studio North, 3 hours/ })).toBeTruthy()
    expect(screen.getAllByText('No shift')).toHaveLength(6)
    fireEvent.click(screen.getByRole('button', { name: 'Upcoming' }))
    expect(pressed()).toEqual(['Upcoming'])
    expect(screen.queryByText('8 to 14 June')).toBeNull()
  })

  it('a wider screen opens on Upcoming', () => {
    width(false)
    render(<MonthRoster {...props} />)
    expect(pressed()).toEqual(['Upcoming'])
    expect(screen.getByText('8 June to 26 July, 1 shift, 3 hours')).toBeTruthy()
  })

  it('the server draws both and lets the stylesheet choose, so nothing jumps', () => {
    const html = renderToString(<MonthRoster {...props} />)
    expect(html).toContain('8 to 14 June')
    expect(html).toContain('max-md:hidden')
    expect(html).toContain('md:hidden')
  })
})
