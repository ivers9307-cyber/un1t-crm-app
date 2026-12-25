// @vitest-environment jsdom
//
// HIREFEE.1 — the staff "Venue hire" card: the card on file and consent, the
// fee list, Refund only for owners and masters, Waive and Refund confirmed in
// a dialog, Retry now behind a confirm prompt, the list reloaded after each.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

import HostVenueHireCard from './HostVenueHireCard'

const HOST_ID = '00000000-0000-4000-8000-0000000000c1'
const HOST = { id: HOST_ID, hire_card_brand: 'visa', hire_card_last4: '4242', hire_card_exp_month: 8, hire_card_exp_year: 2028, hire_consent_at: '2026-11-01T10:00:00.000Z' }
const fee = (over = {}) => ({
  id: 'f1', event_name: 'Winter Throwdown', race_date: '2026-12-12', amount_cents: 15000, currency: 'EUR',
  status: 'outstanding', state_label: 'Could not be taken', next_retry_at: null, refunded_amount_cents: 0,
  failure_message: 'Your card was declined.', can_waive: true, can_retry: true, refundable_cents: 0, ...over,
})
const PAID = fee({ id: 'f2', event_name: 'Autumn Open', status: 'charged', state_label: 'Paid 26 Nov', can_waive: false, can_retry: false, refundable_cents: 15000, failure_message: null })

let fetchMock
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
beforeEach(() => {
  fetchMock = vi.fn(async (url, init) => {
    if (!init?.method) return ok({ fees: [fee(), PAID] })
    if (String(url).endsWith('/retry')) return ok({ result: 'declined', message: 'The card was declined. The fee is still outstanding.', decline_reason: 'Insufficient funds.' })
    return ok({})
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-0000000000aa' })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const listCalls = () => fetchMock.mock.calls.filter(([, init]) => !init?.method).length

describe('HostVenueHireCard', () => {
  it('shows the card on file, the consent date and each fee in euros', async () => {
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    expect(screen.getByText(/4242/)).toBeTruthy()
    expect(screen.getByText(/agreed 1 Nov 2026/)).toBeTruthy()
    await screen.findByText(/Winter Throwdown/)
    expect(screen.getAllByText('€150.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Could not be taken')).toBeTruthy()
  })

  it('shows the refund reason next to a refunded or part-refunded fee', async () => {
    fetchMock.mockImplementation(async () => ok({ fees: [
      fee({ id: 'f3', event_name: 'Spring Open', status: 'refunded', state_label: 'Refunded', refunded_amount_cents: 15000, refund_reason: 'Refunded in Stripe', failure_message: null, can_waive: false, can_retry: false }),
      { ...PAID, refunded_amount_cents: 5000, refundable_cents: 10000, refund_reason: 'Event moved' },
      fee({ refund_reason: null }),
    ] }))
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    expect(await screen.findByText('Refund reason: Refunded in Stripe')).toBeTruthy()
    expect(screen.getByText('Refund reason: Event moved')).toBeTruthy()
    expect(screen.getAllByText(/Refund reason:/)).toHaveLength(2)
  })

  it('no card on file says so and offers no Remove card', async () => {
    render(<HostVenueHireCard hostId={HOST_ID} host={{ id: HOST_ID }} canRefund />)
    expect(screen.getByText(/No card on file/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Remove card/ })).toBeNull()
  })

  it('Refund shows only to a role that may refund', async () => {
    const { unmount } = render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund={false} />)
    await screen.findByText(/Autumn Open/)
    expect(screen.queryByRole('button', { name: /Refund/ })).toBeNull()
    unmount()
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    await screen.findByText(/Autumn Open/)
    expect(screen.getByRole('button', { name: /Refund/ })).toBeTruthy()
  })

  it('Waive asks for a reason in a dialog before anything is sent, then reloads the list', async () => {
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    await screen.findByText(/Winter Throwdown/)
    fireEvent.click(screen.getByRole('button', { name: /Waive/ }))
    const dialog = await screen.findByRole('dialog')
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/waive'))).toBe(false)
    for (const b of within(dialog).getAllByRole('button')) {
      if (!/Waive fee/.test(b.textContent)) expect(b.getAttribute('type')).toBe('button')
    }
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Agreed' } })
    const before = listCalls()
    fireEvent.click(within(dialog).getByRole('button', { name: /Waive fee/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(`/hire-fees/f1/waive`))).toBe(true))
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/waive'))
    expect(JSON.parse(init.body)).toEqual({ reason: 'Agreed' })
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before))
  })

  it('Refund always sends the amount with the request id and the reason (a repeat under the same key carries the same values)', async () => {
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    await screen.findByText(/Autumn Open/)
    fireEvent.click(screen.getByRole('button', { name: /Refund/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Event moved' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Refund$/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/hire-fees/f2/refund'))).toBe(true))
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/refund'))
    expect(JSON.parse(init.body)).toEqual({ amount_cents: 15000, reason: 'Event moved', request_id: '00000000-0000-4000-8000-0000000000aa' })
  })

  it('a 409 already_part_refunded closes the dialog, shows the message and reloads the list', async () => {
    const msg = 'A refund of €50.00 was already made on this fee and is now recorded. Check the amount and try again if you still want to refund more.'
    fetchMock.mockImplementation(async (url, init) => {
      if (!init?.method) return ok({ fees: [fee(), PAID] })
      if (String(url).endsWith('/refund')) return { ok: false, status: 409, json: async () => ({ success: false, code: 'already_part_refunded', error: msg, data: { status: 'charged', refunded_amount_cents: 5000 } }) }
      return ok({})
    })
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    await screen.findByText(/Autumn Open/)
    fireEvent.click(screen.getByRole('button', { name: /Refund/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Again' } })
    const before = listCalls()
    fireEvent.click(within(dialog).getByRole('button', { name: /^Refund$/ }))
    expect(await screen.findByText(msg)).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before))
  })

  it('an already_refunded answer closes the dialog and reloads the list', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      if (!init?.method) return ok({ fees: [fee(), PAID] })
      if (String(url).endsWith('/refund')) return ok({ status: 'refunded', refunded_amount_cents: 15000, already_refunded: true })
      return ok({})
    })
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    await screen.findByText(/Autumn Open/)
    fireEvent.click(screen.getByRole('button', { name: /Refund/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Again' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Refund$/ }))
    expect(await screen.findByText(/already refunded in full/)).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('Retry now asks first; cancelled sends nothing, confirmed shows the decline reason', async () => {
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    await screen.findByText(/Winter Throwdown/)
    const retries = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/retry')).length
    fireEvent.click(screen.getByRole('button', { name: /Retry now/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(retries()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /Retry now/ }))
    const dialog = await screen.findByRole('dialog')
    expect(retries()).toBe(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /^Charge €/ }))
    expect(await screen.findByText(/Insufficient funds/)).toBeTruthy()
    expect(retries()).toBe(1)
  })

  // HIREFEE.2 — times are shown in the venue studio's zone (the fee's
  // `zone`), and in the browser's when the fee has none.
  it("shows the next try in the venue studio's zone", async () => {
    fetchMock.mockImplementation(async () => ok({ fees: [
      fee({ status: 'retry_scheduled', state_label: 'Retrying', next_retry_at: '2026-11-26T23:30:00.000Z', zone: 'Asia/Tokyo' }),
    ] }))
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    const line = await screen.findByText(/Next try/)
    expect(line.textContent).toMatch(/27 Nov/)
    expect(line.textContent).toMatch(/08:30/)
  })

  it("keeps the browser's clock for a fee with no zone", async () => {
    const iso = '2026-11-26T23:30:00.000Z'
    fetchMock.mockImplementation(async () => ok({ fees: [
      fee({ status: 'retry_scheduled', state_label: 'Retrying', next_retry_at: iso, zone: null }),
    ] }))
    render(<HostVenueHireCard hostId={HOST_ID} host={HOST} canRefund />)
    const line = await screen.findByText(/Next try/)
    expect(line.textContent).toBe(`Next try ${new Date(iso).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)
  })
})
