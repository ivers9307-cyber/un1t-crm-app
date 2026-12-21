// @vitest-environment jsdom
//
// PUBLISHCHECK.1 — the staff event form: the Active switch is on the create
// form too (an event saved Active is on sale at once and is checked first, so
// one that is not ready can be saved with it off), and a save the route
// refuses lists the route's reasons.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import RaceEventForm from './RaceEventForm.jsx'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}))

const RACE = {
  id: 'race-1', name: 'Charity Day', slug: 'charity-day', kind: 'race', race_date: '2026-11-21',
  allowed_team_sizes: [2, 4], non_member_fee_cents: 5000, active: false,
  waves: [{ id: 'w1', start_time: '08:00:00', capacity: 4, label: null, display_order: 0 }],
}

let calls
let answer
beforeEach(() => {
  calls = []
  answer = null
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    calls.push({ url: String(url), opts })
    return answer ? Promise.resolve(answer) : new Promise(() => {})
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const active = () => screen.getByRole('switch', { name: 'Active' })
const savedBody = () => JSON.parse(calls.find((c) => c.opts?.method === 'PUT').opts.body)

describe('RaceEventForm — Active and the publish checks', () => {
  it('a new event shows the Active switch, on, and it is not a submit button', () => {
    render(<RaceEventForm locationId="loc-1" />)
    expect(active().getAttribute('aria-checked')).toBe('true')
    expect(active().getAttribute('type')).toBe('button')
  })

  it('an existing event shows its stored value and saves a change', () => {
    const { container } = render(<RaceEventForm race={RACE} locationId="loc-1" />)
    expect(active().getAttribute('aria-checked')).toBe('false')
    fireEvent.click(active())
    fireEvent.submit(container.querySelector('form'))
    expect(savedBody().active).toBe(true)
  })

  it('a refused save lists the reasons the route gave', async () => {
    answer = {
      ok: false,
      status: 409,
      json: async () => ({
        success: false,
        code: 'publish_blocked',
        error: 'This event cannot go on sale yet: Booking opens after it closes. Move the booking opening time earlier, or clear it.',
        issues: [{ code: 'booking_never_opens', message: 'Booking opens after it closes. Move the booking opening time earlier, or clear it.', fix: 'event' }],
      }),
    }
    const { container } = render(<RaceEventForm race={RACE} locationId="loc-1" />)
    fireEvent.click(active())
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(screen.getByText(/This event cannot go on sale yet\. Fix these, or switch Active off/)).toBeTruthy())
    // The reason once, as a list item (not twice: the route's one-line error is for clients with no list).
    expect(screen.getAllByText(/Booking opens after it closes/)).toHaveLength(1)
  })
})
