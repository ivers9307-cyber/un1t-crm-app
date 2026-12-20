// @vitest-environment jsdom
// EVENTFORM.1 — the host form's "Require a phone number" switch
// (race_events.phone_required, mig 920): off for a new event, the stored
// value for an existing one, and it works both ways.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/unsaved-guard', () => ({ setUnsaved: vi.fn(), hasUnsaved: () => false, confirmLeave: () => true }))

const { default: HostEventForm } = await import('./HostEventForm.jsx')

const initial = {
  kind: 'workshop', name: 'Mobility', venue_name: 'Studio 1', race_date: '2026-12-05', allowed_team_sizes: [1, 2],
  non_member_fee_cents: 2500,
  sessions: [{ id: 'f0000000-0000-4000-8000-0000000000f1', start_time: '10:00', label: null, capacity: 20 }],
}

let fetchMock
function stubFetch() {
  fetchMock = vi.fn(async (url) => (String(url) === '/api/host/series'
    ? { ok: true, status: 200, json: async () => ({ success: true, data: [] }) }
    : { ok: true, status: 200, json: async () => ({ success: true, data: { id: 'E1' } }) }))
  vi.stubGlobal('fetch', fetchMock)
}
const box = () => screen.getByLabelText(/Require a phone number/)
async function savedBody() {
  fireEvent.click(screen.getByRole('button', { name: /Save changes|Save event|Create event/ }))
  await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/host/events/E1')).toBe(true))
  return JSON.parse(fetchMock.mock.calls.find(([u]) => String(u) === '/api/host/events/E1')[1].body)
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('HostEventForm — require a phone number', () => {
  it('a new event starts with the switch off', () => {
    stubFetch()
    render(<HostEventForm mode="create" brandName="Example Studios" />)
    expect(box().checked).toBe(false)
  })

  it('says who WhatsApp reminders reach', () => {
    stubFetch()
    render(<HostEventForm mode="create" brandName="Example Studios" />)
    expect(document.body.textContent).toContain('WhatsApp reminders reach only people who gave a number.')
  })

  it('an existing event that requires a phone shows it on and saves it on', async () => {
    stubFetch()
    render(<HostEventForm mode="edit" eventId="E1" initial={{ ...initial, phone_required: true }} brandName="Example Studios" />)
    expect(box().checked).toBe(true)
    expect((await savedBody()).phone_required).toBe(true)
  })

  it('an existing event read without the setting is treated as requiring one', () => {
    stubFetch()
    render(<HostEventForm mode="edit" eventId="E1" initial={initial} brandName="Example Studios" />)
    expect(box().checked).toBe(true)
  })

  it('switching it off on an existing event saves false; on again saves true', async () => {
    stubFetch()
    render(<HostEventForm mode="edit" eventId="E1" initial={{ ...initial, phone_required: true }} brandName="Example Studios" />)
    fireEvent.click(box())
    expect(box().checked).toBe(false)
    expect((await savedBody()).phone_required).toBe(false)
  })

  it('an optional event can be switched to required', async () => {
    stubFetch()
    render(<HostEventForm mode="edit" eventId="E1" initial={{ ...initial, phone_required: false }} brandName="Example Studios" />)
    expect(box().checked).toBe(false)
    fireEvent.click(box())
    expect((await savedBody()).phone_required).toBe(true)
  })
})
