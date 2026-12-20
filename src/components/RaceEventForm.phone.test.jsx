// @vitest-environment jsdom
//
// EVENTFORM.1 — the staff event form's "Require a phone number" switch
// (race_events.phone_required, mig 920): off for a new event, the stored
// value for an existing one, and it works both ways.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import RaceEventForm from './RaceEventForm.jsx'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}))

const RACE = {
  id: 'race-1', name: 'Charity Day', slug: 'charity-day', kind: 'race', race_date: '2026-11-21',
  allowed_team_sizes: [2, 4], non_member_fee_cents: 5000,
  waves: [{ id: 'w1', start_time: '08:00:00', capacity: 4, label: null, display_order: 0 }],
}

let calls
beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    calls.push({ url: String(url), opts })
    return new Promise(() => {})
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const toggle = () => screen.getByRole('switch', { name: 'Require a phone number' })
const savedBody = () => JSON.parse(calls.find((c) => c.opts?.method === 'PUT').opts.body)

describe('RaceEventForm — require a phone number', () => {
  it('a new event starts with the switch off', () => {
    render(<RaceEventForm locationId="loc-1" />)
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(toggle().getAttribute('type')).toBe('button')
  })

  it('says who WhatsApp reminders reach', () => {
    render(<RaceEventForm locationId="loc-1" />)
    expect(document.body.textContent).toContain('WhatsApp reminders reach only people who gave a number.')
  })

  it('an existing event that requires a phone shows it on and saves it on', () => {
    const { container } = render(<RaceEventForm race={{ ...RACE, phone_required: true }} locationId="loc-1" />)
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    fireEvent.submit(container.querySelector('form'))
    expect(savedBody().phone_required).toBe(true)
  })

  it('an existing event read without the setting is treated as requiring one', () => {
    render(<RaceEventForm race={RACE} locationId="loc-1" />)
    expect(toggle().getAttribute('aria-checked')).toBe('true')
  })

  it('switching it off on an existing event saves false', () => {
    const { container } = render(<RaceEventForm race={{ ...RACE, phone_required: true }} locationId="loc-1" />)
    fireEvent.click(toggle())
    fireEvent.submit(container.querySelector('form'))
    expect(savedBody().phone_required).toBe(false)
  })

  it('an optional event can be switched to required', () => {
    const { container } = render(<RaceEventForm race={{ ...RACE, phone_required: false }} locationId="loc-1" />)
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle())
    fireEvent.submit(container.querySelector('form'))
    expect(savedBody().phone_required).toBe(true)
  })
})
