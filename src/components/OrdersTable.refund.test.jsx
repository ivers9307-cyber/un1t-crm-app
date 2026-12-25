// @vitest-environment jsdom
// REFUNDCANCEL.1 — the Orders row: a full refund of an upcoming entry cancels
// the booking; a partial refund makes staff choose.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
import { OrderRow } from './OrdersTable.jsx'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const ROW = {
  id: 'o1', status: 'completed', payment_provider: 'stripe_connect', source_type: 'race_registration', source_id: 'p1',
  amount_cents: 4000, refunded_amount_cents: 0, currency: 'EUR', contact_email: 'a@example.com', created_at: '2026-12-01T10:00:00Z',
  timezone: 'Europe/Dublin', metadata: {}, booking_state: 'upcoming',
}
function mount(row = ROW, answer = { success: true, data: { booking_outcome: 'cancelled' } }) {
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => answer }))
  vi.stubGlobal('fetch', fetchMock)
  const onChanged = vi.fn()
  render(<table><tbody><OrderRow row={row} onChanged={onChanged} /></tbody></table>)
  fireEvent.click(screen.getByRole('button', { name: /Refund/ }))
  fireEvent.change(screen.getByLabelText('Refund reason'), { target: { value: 'Cannot attend' } })
  return { fetchMock, onChanged }
}
const amount = () => screen.getByLabelText('Refund amount')
const sent = (fetchMock) => { const { request_id, ...rest } = JSON.parse(fetchMock.mock.calls[0][1].body); expect(request_id).toMatch(/^[0-9a-f-]{36}$/); return rest }

describe('OrderRow refund: the booking', () => {
  it('at the full amount it says the booking is cancelled, offers no choice, and sends none', async () => {
    const { fetchMock, onChanged } = mount()
    expect(screen.getByText('This also cancels the booking.')).toBeTruthy()
    expect(screen.queryByLabelText('Cancel the booking')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(sent(fetchMock)).toEqual({ reason: 'Cannot attend' })
    expect(screen.getByText('Refunded and booking cancelled.')).toBeTruthy()
  })

  it('a partial amount asks, with neither picked, and refuses to send without a choice', async () => {
    const { fetchMock } = mount()
    fireEvent.change(amount(), { target: { value: '10' } })
    expect(screen.queryByText('This also cancels the booking.')).toBeNull()
    expect(screen.getByLabelText('Cancel the booking').checked).toBe(false)
    expect(screen.getByLabelText('Keep the booking').checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    expect(screen.getByText('Choose whether to cancel the booking or keep it.')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([['Keep the booking', false, 'kept', 'Refunded. Booking kept.'], ['Cancel the booking', true, 'cancelled', 'Refunded and booking cancelled.']])('a partial refund with "%s" sends the choice', async (label, value, outcome, text) => {
    const { fetchMock } = mount(ROW, { success: true, data: { booking_outcome: outcome } })
    fireEvent.change(amount(), { target: { value: '10' } })
    fireEvent.click(screen.getByLabelText(label))
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy())
    expect(sent(fetchMock)).toEqual({ amount_cents: 1000, reason: 'Cannot attend', cancel_booking: value })
  })

  it('raising the amount back to the full balance drops the choice', async () => {
    const { fetchMock, onChanged } = mount()
    fireEvent.change(amount(), { target: { value: '10' } })
    fireEvent.click(screen.getByLabelText('Keep the booking'))
    fireEvent.change(amount(), { target: { value: '40' } })
    expect(screen.queryByLabelText('Keep the booking')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(sent(fetchMock)).toEqual({ reason: 'Cannot attend' })
  })

  it('a team entry says the booking will not be cancelled and asks nothing', () => {
    mount({ ...ROW, booking_state: 'team_blocked' })
    fireEvent.change(amount(), { target: { value: '10' } })
    expect(screen.getByText('The booking will not be cancelled: this entry is part of a team. Sort the team by hand.')).toBeTruthy()
    expect(screen.queryByLabelText('Keep the booking')).toBeNull()
  })

  it.each([['past'], ['gap'], [null]])('booking state %s shows nothing extra and a partial refund needs no choice', async (booking_state) => {
    const { fetchMock, onChanged } = mount({ ...ROW, booking_state }, { success: true, data: { booking_outcome: null } })
    fireEvent.change(amount(), { target: { value: '10' } })
    expect(screen.queryByLabelText('Keep the booking')).toBeNull()
    expect(screen.queryByText(/booking/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(sent(fetchMock)).toEqual({ amount_cents: 1000, reason: 'Cannot attend' })
  })

  it('a failed cancel is shown as a warning that staff must act on', async () => {
    mount(ROW, { success: true, data: { booking_outcome: 'failed', booking_error: 'has_placed_solos' } })
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(screen.getByText('Refunded, but the booking could not be cancelled: cancel it by hand.')).toBeTruthy())
  })

  it('when the list did not know the booking but the server asks for the choice, the form offers it', async () => {
    const { fetchMock } = mount({ ...ROW, booking_state: null }, { success: false, code: 'booking_choice_required', error: 'Choose whether to cancel the booking or keep it.' })
    fetchMock.mockImplementationOnce(async () => ({ ok: false, json: async () => ({ success: false, code: 'booking_choice_required', error: 'Choose whether to cancel the booking or keep it.' }) }))
    fireEvent.change(amount(), { target: { value: '10' } })
    expect(screen.queryByLabelText('Keep the booking')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(screen.getByLabelText('Keep the booking')).toBeTruthy())
    expect(screen.getByText('Choose whether to cancel the booking or keep it.')).toBeTruthy()
  })

  it('a retry of the same refund carries the same request id; a different amount gets a new one', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, json: async () => ({ success: false, code: 'provider_outcome_unknown', error: 'The payment provider did not confirm this refund.' }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<table><tbody><OrderRow row={{ ...ROW, booking_state: null }} onChanged={vi.fn()} /></tbody></table>)
    fireEvent.click(screen.getByRole('button', { name: /Refund/ }))
    fireEvent.change(screen.getByLabelText('Refund reason'), { target: { value: 'x' } })
    fireEvent.change(amount(), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Refund €/ }).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const ids = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).request_id)
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(ids[1]).toBe(ids[0])
    await waitFor(() => expect(screen.getByRole('button', { name: /^Refund €/ }).disabled).toBe(false))
    fireEvent.change(amount(), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).request_id).not.toBe(ids[0])
  })

  it('says so when less went back than was asked (an earlier refund was still in progress)', async () => {
    mount(ROW, { success: true, data: { booking_outcome: 'kept', refunded_amount_cents: 1000 } })
    fireEvent.click(screen.getByRole('button', { name: /^Refund €/ }))
    await waitFor(() => expect(screen.getByText('Refunded. Booking kept. €10.00 was refunded, not €40.00: an earlier refund of that amount was still in progress. Refund the rest separately.')).toBeTruthy())
  })

  it('every button in the refund form is type="button"', () => {
    mount()
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('type')).toBe('button')
  })
})
