// @vitest-environment jsdom
//
// The price preview counts a member once, as the server does
// (validateTeamRoster): a member's email repeated on the roster is the member
// rate for the first person and the non-member rate for the rest, so the
// total shown is the total charged.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import RaceSignupWidget from './RaceSignupWidget.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const RACE = {
  id: 'race-1', name: 'Test Race', slug: 'test-race', kind: 'race', race_date: '2026-09-05',
  allowed_team_sizes: [3], waves: [{ id: 'w1', label: '09:00', is_full: false }], registration_state: 'open',
  member_pricing_enabled: true, member_fee_cents: 1000, non_member_fee_cents: 3000, payment_currency: 'EUR', members_only: false,
}
const MEMBERS = ['m@example.test', 'n@example.test']

function jsonRes(body) {
  return { ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) }, json: async () => body }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn((url, init) => {
    const u = String(url)
    if (u.includes('/check-member')) {
      const email = JSON.parse(init.body).email
      return Promise.resolve(jsonRes({ success: true, data: { is_member: MEMBERS.includes(email), applicable: true } }))
    }
    return Promise.resolve(jsonRes({ success: true, data: RACE }))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const totalCard = () => screen.getByText('Total').parentElement.textContent
const type = (placeholder, value) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } })

describe('RaceSignupWidget: a member is priced once', () => {
  it('a member email on every row is one member rate and two non-member rates', async () => {
    render(<RaceSignupWidget slug="test-race" />)
    await screen.findByPlaceholderText('Your email *')
    type('Your email *', 'm@example.test')
    type('2nd email', 'm@example.test')
    type('3rd email', 'M@Example.test')

    await waitFor(() => expect(totalCard()).toContain('1 × member'), { timeout: 2500 })
    expect(totalCard()).toContain('2 × non-member')
    expect(totalCard()).toContain('€70.00')
    expect(document.body.textContent).toContain('Member rate already used above')
  })

  it('different members each keep the member rate', async () => {
    render(<RaceSignupWidget slug="test-race" />)
    await screen.findByPlaceholderText('Your email *')
    type('Your email *', 'm@example.test')
    type('2nd email', 'n@example.test')
    type('3rd email', 'stranger@example.test')

    await waitFor(() => expect(totalCard()).toContain('2 × member'), { timeout: 2500 })
    expect(totalCard()).toContain('1 × non-member')
    expect(totalCard()).toContain('€50.00')
    expect(document.body.textContent).not.toContain('Member rate already used above')
  })
})
