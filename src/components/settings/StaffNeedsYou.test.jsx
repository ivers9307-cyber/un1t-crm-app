// @vitest-environment jsdom
// ONBOARD.2 — the "Needs you" list. Invented names.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
import StaffNeedsYou from './StaffNeedsYou.jsx'

const base = { profile_id: 'p1', full_name: 'Sol Sample', location_id: 'a', location_name: 'North' }
const doors = { ...base, kind: 'doors', signed: true, start: '2027-03-08' }
const leaving = (over) => ({ ...base, kind: 'leaving', last_day: '2027-03-12', over: false, doors_on: true, ...over })
const answer = (body, ok = true) => ({ ok, json: async () => body })
beforeEach(() => { refresh.mockClear(); global.fetch = vi.fn() })
afterEach(cleanup)

describe('StaffNeedsYou', () => {
  it('is not there when nothing waits', () => {
    expect(render(<StaffNeedsYou rows={[]} />).container.innerHTML).toBe('')
  })
  it('turns on doors with one press, and says a refusal in its own words', async () => {
    render(<StaffNeedsYou rows={[doors]} />)
    fetch.mockResolvedValueOnce(answer({ success: false, error: 'Not ready yet. They have no signed contract.' }, false))
    fireEvent.click(screen.getByRole('button', { name: 'Turn on doors for Sol Sample at North' }))
    expect(await screen.findByText(/Not ready yet/)).toBeTruthy()
    fetch.mockResolvedValueOnce(answer({ success: true, data: { doors_on: true } }))
    fireEvent.click(screen.getByRole('button', { name: 'Turn on doors for Sol Sample at North' }))
    expect(await screen.findByText("Sol Sample's doors at North are on.")).toBeTruthy()
    expect(fetch).toHaveBeenLastCalledWith('/api/staff/p1/studios/a/doors', { method: 'POST' })
    expect(refresh).toHaveBeenCalledTimes(2)
  })
  it('finishing asks first, showing the shifts, and only then does it', async () => {
    render(<StaffNeedsYou rows={[leaving()]} />)
    expect(screen.getByText(/turn off by themselves at midnight/)).toBeTruthy()
    fetch.mockResolvedValueOnce(answer({ success: true, data: { last_studio: true, shifts: [] } }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish leaving for Sol Sample at North' }))
    expect(await screen.findByText(/This is their only studio/)).toBeTruthy()
    expect(fetch.mock.calls.every(([, o]) => o?.method !== 'POST')).toBe(true)
    fetch.mockResolvedValueOnce(answer({ success: true, data: { last_studio: true, removed_shifts: 0 } }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish leaving now' }))
    expect(await screen.findByText(/Sol Sample is archived at North/)).toBeTruthy()
  })
  it('a last day that has passed says what is still on', () => {
    render(<StaffNeedsYou rows={[leaving({ over: true }), leaving({ over: true, doors_on: false, location_id: 'b' })]} />)
    expect(screen.getByText('Doors may still be on')).toBeTruthy()
    expect(screen.getByText(/can still sign in until you finish/)).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Change last day for Sol Sample' })[0].getAttribute('href')).toBe('/settings/staff/p1#staff-job')
  })
})
