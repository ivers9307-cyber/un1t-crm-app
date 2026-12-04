// @vitest-environment jsdom
//
// HIREFEE.1 — the per-event venue hire fee override on the staff event form:
// shown only when editing an event with a host (the host list loads only for
// managers and up), blank = use the host's fee (sent as null), 0 = no fee.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import RaceEventForm from './RaceEventForm.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }))

const HOST = { id: '00000000-0000-4000-8000-0000000000c1', name: 'A host', payment_provider: 'stripe_connect', charges_enabled: true, platform_fee_cents: 100, venue_hire_fee_cents: 15000 }
const EVENT = {
  id: 'ev-1', kind: 'open_day', name: 'Opening Day', slug: 'opening-day', race_date: '2026-10-03',
  allowed_team_sizes: [1], capacity_mode: 'people', active: true, host_id: HOST.id, venue_hire_fee_cents: null,
  waves: [{ id: 'w9', start_time: '09:00:00', capacity: 28, label: null }],
}

function stubFetch({ hosts = [HOST] } = {}) {
  const calls = []
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    calls.push({ url: String(url), opts })
    if (opts?.method === 'PUT' || opts?.method === 'POST') return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true }) })
    if (String(url) === '/api/hosts') return Promise.resolve({ ok: true, json: async () => ({ success: true, data: hosts }) })
    return new Promise(() => {})
  }))
  return calls
}

async function submitAndGetBody(container, calls) {
  fireEvent.submit(container.querySelector('form'))
  await waitFor(() => expect(calls.some((c) => c.opts?.method === 'PUT')).toBe(true))
  return JSON.parse(calls.find((c) => c.opts?.method === 'PUT').opts.body)
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RaceEventForm — venue hire fee override', () => {
  it('blank sends null (use the host fee); a typed amount is sent in cents', async () => {
    const calls = stubFetch()
    const { container } = render(<RaceEventForm race={EVENT} locationId="loc-1" />)
    const input = await screen.findByLabelText(/Venue hire fee for this event/)
    expect(input.value).toBe('')
    expect((await submitAndGetBody(container, calls)).venue_hire_fee_cents).toBeNull()

    calls.length = 0
    fireEvent.change(input, { target: { value: '0' } })
    expect((await submitAndGetBody(container, calls)).venue_hire_fee_cents).toBe(0)

    calls.length = 0
    fireEvent.change(input, { target: { value: '120.50' } })
    expect((await submitAndGetBody(container, calls)).venue_hire_fee_cents).toBe(12050)
  })

  it('not shown, and never sent, when the host list is not available (below manager)', async () => {
    const calls = stubFetch({ hosts: [] })
    const { container } = render(<RaceEventForm race={EVENT} locationId="loc-1" />)
    expect(screen.queryByLabelText(/Venue hire fee for this event/)).toBeNull()
    const body = await submitAndGetBody(container, calls)
    expect('venue_hire_fee_cents' in body).toBe(false)
  })

  it('shown for a host on the Revolut rail too: the fee applies to any host', async () => {
    const revolutHost = { ...HOST, payment_provider: 'revolut', charges_enabled: false, venue_hire_fee_cents: 9000 }
    const calls = stubFetch({ hosts: [revolutHost] })
    const { container } = render(<RaceEventForm race={EVENT} locationId="loc-1" />)
    const input = await screen.findByLabelText(/Venue hire fee for this event/)
    expect(input.getAttribute('placeholder')).toBe('90.00')
    fireEvent.change(input, { target: { value: '75' } })
    expect((await submitAndGetBody(container, calls)).venue_hire_fee_cents).toBe(7500)
  })

  it('not shown on an event with no host', async () => {
    stubFetch()
    render(<RaceEventForm race={{ ...EVENT, host_id: null }} locationId="loc-1" />)
    await waitFor(() => expect(screen.queryByText(/settles via Revolut/)).toBeTruthy())
    expect(screen.queryByLabelText(/Venue hire fee for this event/)).toBeNull()
  })
})
