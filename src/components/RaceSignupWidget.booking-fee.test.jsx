// @vitest-environment jsdom
//
// EVENTFEE.1 — a hosted event's checkout adds a flat booking fee per ticket.
// The event page used to say "€18.00 per person", "Total €18.00" and "Book and
// pay €18.00" while the payment step charged €20.00. The page now states the
// fee and both buttons carry what checkout will charge.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import RaceSignupWidget from './RaceSignupWidget.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const BASE = {
  id: 'ev-1', name: 'Run club social', slug: 'run-social', kind: 'workshop', race_date: '2026-12-28',
  allowed_team_sizes: [1, 2, 3], waves: [{ id: 'w1', start_time: '10:00:00', label: null, is_full: false }],
  registration_state: 'open', payment_currency: 'EUR', members_only: false, organization_name: 'Example Studios',
  host_name: 'Example Run Club', member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 1800,
  booking_fee_cents_per_ticket: 200,
}

const jsonRes = (body) => ({
  ok: true, status: 200,
  headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => body,
})

async function renderWith(race = {}) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonRes({ success: true, data: { ...BASE, ...race } }))))
  render(<RaceSignupWidget slug="run-social" />)
  await screen.findByPlaceholderText('Your email *')
  return document.body.textContent
}
const submitLabels = () => [...document.querySelectorAll('button[type="submit"]')].map((b) => b.textContent)

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('event page — booking fee', () => {
  it('the price line names the fee beside the ticket price', async () => {
    const text = await renderWith()
    expect(text).toContain('€18.00 per person + €2.00 booking fee')
  })

  it('the Total card itemises tickets and fee, and shows the all-in total', async () => {
    const text = await renderWith()
    expect(text).toContain('Entry€18.00')
    expect(text).toContain('Booking fee€2.00')
    expect(text).toContain('Total€20.00')
  })

  it('both submit buttons carry what checkout will charge', async () => {
    await renderWith()
    const labels = submitLabels()
    expect(labels).toHaveLength(2) // the form's own and the mobile sticky bar's
    for (const l of labels) expect(l).toContain('Book and pay €20.00')
    expect(document.body.textContent).not.toContain('pay €18.00')
  })

  it('the fee follows the number of spots', async () => {
    await renderWith()
    fireEvent.click(screen.getByRole('button', { name: /^2/ }))
    const text = document.body.textContent
    expect(text).toContain('Entry€36.00')
    expect(text).toContain('Booking fee (2 × €2.00)€4.00')
    expect(text).toContain('Total€40.00')
    for (const l of submitLabels()) expect(l).toContain('Book and pay €40.00')
  })

  it('a free event shows no fee, as checkout charges none', async () => {
    const text = await renderWith({ non_member_fee_cents: null })
    expect(text).not.toContain('booking fee')
    expect(text).not.toContain('Booking fee')
    for (const l of submitLabels()) expect(l).toContain('Book spot')
  })

  it('member pricing keeps its two-rate line and adds the fee as its own row', async () => {
    const text = await renderWith({ member_pricing_enabled: true, member_fee_cents: null, non_member_fee_cents: 1800 })
    expect(text).toContain('Members free · Non-members €18.00')
    expect(text).toContain('Plus a €2.00 booking fee per ticket on a paid booking')
  })

  it('no fee in the payload: the page reads as it always did', async () => {
    const text = await renderWith({ booking_fee_cents_per_ticket: null })
    expect(text).toContain('€18.00 per person')
    expect(text).toContain('Total€18.00')
    expect(text).not.toMatch(/booking fee/i)
    for (const l of submitLabels()) expect(l).toContain('Book and pay €18.00')
  })
})
