// @vitest-environment jsdom
//
// OPENSOON.1 — the signup widget, while booking has not opened: it says when
// booking opens on the event studio's clock and offers the one-email form,
// in place of the bare "hasn't opened yet" line. Closed and sold-out pages
// are as they were.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import RaceSignupWidget from './RaceSignupWidget.jsx'
import { OPENS_SOON_COPY } from './EventOpensSoon.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const base = {
  id: 'ev-1', name: 'Mobility', slug: 'mob', kind: 'workshop', race_date: '2026-10-18',
  allowed_team_sizes: [1], member_pricing_enabled: false, non_member_fee_cents: null, payment_currency: 'EUR', members_only: false,
  registration_opens_at: '2099-07-04T08:00:00Z',
  locations: { id: 'L1', name: 'Example Studio', address: '1 Example St', timezone: 'Europe/Dublin' },
  waves: [{ id: 'w1', start_time: '11:00:00', label: null, is_full: false }],
}
const jsonRes = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body })
const serve = (data) => vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonRes({ success: true, data }))))
const rendered = () => waitFor(() => { if (!document.getElementById('event-signup-form-mob')) throw new Error('not rendered') })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RaceSignupWidget — booking opens soon', () => {
  it('not open yet: says when booking opens in the studio\'s zone and offers the notice form', async () => {
    serve({ ...base, registration_state: 'not_yet_open' })
    render(<RaceSignupWidget slug="mob" />)
    expect(await screen.findByRole('form', { name: OPENS_SOON_COPY.form_heading })).toBeTruthy()
    expect(document.body.textContent).toMatch(/Booking opens Saturday,? 4 July.*09:00\./)
    expect(document.body.textContent).not.toContain("Bookings haven't opened yet for this workshop.")
  })

  it('a race says "Registration opens"', async () => {
    serve({ ...base, kind: 'race', registration_state: 'not_yet_open' })
    render(<RaceSignupWidget slug="mob" />)
    await screen.findByRole('form', { name: OPENS_SOON_COPY.form_heading })
    expect(document.body.textContent).toMatch(/Registration opens Saturday,? 4 July/)
  })

  it.each([
    ['closed', 'Bookings have closed for this workshop.'],
    ['full', 'This workshop is full.'],
  ])('%s: the closed line as before, and no notice form', async (state, line) => {
    serve({ ...base, registration_state: state })
    render(<RaceSignupWidget slug="mob" />)
    await rendered()
    expect(screen.getByText(line)).toBeTruthy()
    expect(screen.queryByRole('form', { name: OPENS_SOON_COPY.form_heading })).toBeNull()
  })

  it('open: neither the closed line nor the notice form', async () => {
    serve({ ...base, registration_state: 'open' })
    render(<RaceSignupWidget slug="mob" />)
    await rendered()
    expect(screen.queryByRole('form', { name: OPENS_SOON_COPY.form_heading })).toBeNull()
  })
})
