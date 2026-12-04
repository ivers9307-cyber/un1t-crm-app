// @vitest-environment jsdom
// REFUNDCANCEL.2 — the host's Refund dialog: one payment at a time, the same
// cancel-or-keep choice as staff, and what happened to the booking.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import HostRefundDialog from './HostRefundDialog.jsx'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const ENTRY = { id: 'reg1', label: 'Team Rocket' }
const ONE = [{ order_id: 'o1', label: 'Entry', remaining_cents: 4000, currency: 'EUR', booking_state: 'upcoming' }]
const TWO = [...ONE, { order_id: 'o2', label: 'Date change', remaining_cents: 500, currency: 'EUR', booking_state: 'gap' }]
function mount(refundables = ONE, answer = { success: true, data: { booking_outcome: 'cancelled' } }, ok = true) {
  const fetchMock = vi.fn(async () => ({ ok, json: async () => answer }))
  vi.stubGlobal('fetch', fetchMock)
  const onClose = vi.fn()
  const onRefunded = vi.fn()
  render(<HostRefundDialog entry={ENTRY} refundables={refundables} onClose={onClose} onRefunded={onRefunded} />)
  return { fetchMock, onClose, onRefunded }
}
const amount = () => screen.getByLabelText('Amount')
const reason = (v = 'Cannot attend') => fireEvent.change(screen.getByLabelText('Reason'), { target: { value: v } })
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Refund' }))
const sent = (fetchMock) => { const { request_id, ...rest } = JSON.parse(fetchMock.mock.calls[0][1].body); expect(request_id).toMatch(/^[0-9a-f-]{36}$/); return [fetchMock.mock.calls[0][0], rest] }

describe('HostRefundDialog', () => {
  it('names the entry, defaults to what is left, and says a full refund cancels the booking', () => {
    mount()
    expect(screen.getByRole('dialog', { name: 'Refund Team Rocket' })).toBeTruthy()
    expect(amount().value).toBe('40.00')
    expect(screen.getByText('This also cancels the booking.')).toBeTruthy()
    expect(screen.queryByLabelText('Cancel the booking')).toBeNull()
  })

  it('a full refund posts the reason only, to the host route, then shows the outcome', async () => {
    const { fetchMock, onRefunded } = mount()
    reason()
    submit()
    await waitFor(() => expect(screen.getByText('Refunded and booking cancelled.')).toBeTruthy())
    expect(sent(fetchMock)).toEqual(['/api/host/orders/o1/refund', { reason: 'Cannot attend' }])
    expect(onRefunded).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onRefunded).toHaveBeenCalledTimes(1)
  })

  it('a partial refund asks, with neither picked, and will not send without a choice', () => {
    const { fetchMock } = mount()
    reason()
    fireEvent.change(amount(), { target: { value: '10' } })
    expect(screen.getByLabelText('Cancel the booking').checked).toBe(false)
    expect(screen.getByLabelText('Keep the booking').checked).toBe(false)
    submit()
    expect(screen.getByText('Choose whether to cancel the booking or keep it.')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a partial refund sends the amount and the choice', async () => {
    const { fetchMock } = mount(ONE, { success: true, data: { booking_outcome: 'kept' } })
    reason('Goodwill')
    fireEvent.change(amount(), { target: { value: '10' } })
    fireEvent.click(screen.getByLabelText('Keep the booking'))
    submit()
    await waitFor(() => expect(screen.getByText('Refunded. Booking kept.')).toBeTruthy())
    expect(sent(fetchMock)[1]).toEqual({ amount_cents: 1000, reason: 'Goodwill', cancel_booking: false })
  })

  it('with two payments the host picks one; a date change never offers the choice', async () => {
    const { fetchMock } = mount(TWO, { success: true, data: { booking_outcome: null } })
    expect(screen.getByLabelText('Entry, €40.00 left').checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Date change, €5.00 left'))
    expect(amount().value).toBe('5.00')
    expect(screen.queryByText(/booking/i)).toBeNull()
    reason()
    fireEvent.change(amount(), { target: { value: '2' } })
    expect(screen.queryByLabelText('Keep the booking')).toBeNull()
    submit()
    await waitFor(() => expect(screen.getByText('Refunded.')).toBeTruthy())
    expect(sent(fetchMock)).toEqual(['/api/host/orders/o2/refund', { amount_cents: 200, reason: 'Cannot attend' }])
  })

  it('a team entry tells the host to ask the studio, before and after', async () => {
    mount([{ ...ONE[0], booking_state: 'team_blocked' }], { success: true, data: { booking_outcome: 'team_blocked' } })
    expect(screen.getByText('The booking will not be cancelled: this entry is part of a team. Ask the studio to sort the team.')).toBeTruthy()
    reason()
    submit()
    await waitFor(() => expect(screen.getByText('Refunded. The booking was not cancelled: this entry is part of a team. Ask the studio to sort the team.')).toBeTruthy())
  })

  it('refuses a missing reason, a zero amount and more than is left, without calling the server', () => {
    const { fetchMock } = mount()
    submit()
    expect(screen.getByText('Give a reason for the refund.')).toBeTruthy()
    reason()
    fireEvent.change(amount(), { target: { value: '0' } })
    submit()
    expect(screen.getByText('Enter an amount above zero.')).toBeTruthy()
    fireEvent.change(amount(), { target: { value: '50' } })
    submit()
    expect(screen.getByText('You can refund up to €40.00.')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("shows the server's refusal and stays open for another try", async () => {
    const { onRefunded } = mount(ONE, { success: false, error: 'Refund failed: card network' }, false)
    reason()
    submit()
    await waitFor(() => expect(screen.getByText('Refund failed: card network')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Refund' })).toBeTruthy()
    expect(onRefunded).not.toHaveBeenCalled()
  })

  // The answer to a refund can be lost after the money has moved. A retry
  // must be the SAME request, so the server can say "that already went through".
  it('a retry after a lost answer carries the same request id and is told it is safe; a new amount is a new request', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ ok: false, json: async () => { throw new Error('not json') } })
    vi.stubGlobal('fetch', fetchMock)
    render(<HostRefundDialog entry={ENTRY} refundables={ONE} onClose={vi.fn()} onRefunded={vi.fn()} />)
    reason()
    fireEvent.change(amount(), { target: { value: '10' } })
    fireEvent.click(screen.getByLabelText('Keep the booking'))
    submit()
    await waitFor(() => expect(screen.getByText('No answer came back, so the refund may or may not have gone through. Press Refund again to check: the same refund is never paid twice.')).toBeTruthy())
    submit()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByText('No answer came back, so the refund may or may not have gone through. Press Refund again to check: the same refund is never paid twice.')).toBeTruthy())
    const ids = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).request_id)
    expect(ids[1]).toBe(ids[0])
    fireEvent.change(amount(), { target: { value: '12' } })
    submit()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).request_id).not.toBe(ids[0])
  })

  it('a retry of a refund that had already gone through says so', async () => {
    mount(ONE, { success: true, data: { already_confirmed: true, booking_outcome: 'kept', refunded_amount_cents: 1000 } })
    reason()
    fireEvent.change(amount(), { target: { value: '10' } })
    fireEvent.click(screen.getByLabelText('Keep the booking'))
    submit()
    await waitFor(() => expect(screen.getByText('This refund had already gone through. Nothing more was refunded. The booking was kept.')).toBeTruthy())
  })

  it('says how much went back when it is less than was asked', async () => {
    mount(ONE, { success: true, data: { booking_outcome: 'kept', refunded_amount_cents: 2000 } })
    reason()
    submit()
    await waitFor(() => expect(screen.getByText('Refunded. Booking kept. €20.00 was refunded, not €40.00: an earlier refund of that amount was still in progress. Refund the rest separately.')).toBeTruthy())
  })

  it('Cancel closes without refunding, and every button is type="button"', () => {
    const { onClose, fetchMock } = mount()
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('type')).toBe('button')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
