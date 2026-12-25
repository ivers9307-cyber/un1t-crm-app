// @vitest-environment jsdom
// HOSTTOOLS.1 — the host's Add attendee dialog: what it sends, and that a full
// event is only ever passed by the host's own "Add anyway".
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import HostAddAttendeeDialog from './HostAddAttendeeDialog.jsx'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body })
const sent = (fetchMock, n = 0) => JSON.parse(fetchMock.mock.calls[n][1].body)
function open(props = {}) {
  const onClose = vi.fn()
  const onAdded = vi.fn()
  render(<HostAddAttendeeDialog eventId="e1" waves={[{ id: 'w1', label: '10:00' }]} sizes={[1]} onClose={onClose} onAdded={onAdded} {...props} />)
  return { onClose, onAdded }
}
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const who = () => { fill('Name', 'Sam Example'); fill('Email', 'sam@example.test') }

describe('HostAddAttendeeDialog', () => {
  it('sends the name, email, reason and the one time, with the ticket email on by default', async () => {
    const fetchMock = vi.fn(async () => answer(200, { success: true, data: { name: 'Sam Example', email: 'sam@example.test', emailed: true } }))
    vi.stubGlobal('fetch', fetchMock)
    const { onAdded } = open()
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText('Sam Example was added and their ticket was emailed to sam@example.test.')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/host/events/e1/attendees')
    expect(sent(fetchMock)).toEqual({ name: 'Sam Example', email: 'sam@example.test', party_size: 1, wave_id: 'w1', reason: 'Comp', send_email: true })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onAdded).toHaveBeenCalled()
  })

  it('unticked, it says no ticket email was sent', async () => {
    const fetchMock = vi.fn(async () => answer(200, { success: true, data: { name: 'Sam Example', emailed: false } }))
    vi.stubGlobal('fetch', fetchMock)
    open()
    who()
    fill('Reason', 'Paid cash')
    fireEvent.click(screen.getByLabelText('Email them their ticket'))
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText('Sam Example was added. No ticket email was sent.')
    expect(sent(fetchMock)).toMatchObject({ reason: 'Paid cash', send_email: false })
  })

  it('a ticket email that did not go is a warning, not a success line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { success: true, data: { name: 'Sam Example', emailed: false } })))
    open()
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText('Sam Example was added, but their ticket email could not be sent. Tell them yourself.')
  })

  it('a full event: says it will be over its limit, and only "Add anyway" confirms', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(answer(409, { success: false, code: 'over_capacity', error: 'This event is full. Adding this person puts it over its limit.', spots_left: 0 }))
      .mockResolvedValueOnce(answer(200, { success: true, data: { name: 'Sam Example', email: 'sam@example.test', emailed: true, over_capacity: true } }))
    vi.stubGlobal('fetch', fetchMock)
    open()
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText('If you add them anyway, the event will be over its limit.')
    expect(sent(fetchMock).confirm_over_capacity).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Add attendee' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }))
    await screen.findByText(/The event is now over its limit\./)
    expect(sent(fetchMock, 1).confirm_over_capacity).toBe(true)
  })

  it('editing the form after a "full" answer withdraws the confirmation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(409, { success: false, code: 'over_capacity', error: 'This event is full.' })))
    open()
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByRole('button', { name: 'Add anyway' })
    fill('Name', 'Someone Else')
    expect(screen.queryByRole('button', { name: 'Add anyway' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add attendee' })).toBeTruthy()
  })

  it('asks for a time when the event has several, and for the other names in a party', async () => {
    const fetchMock = vi.fn(async () => answer(200, { success: true, data: { name: 'Sam Example', emailed: true } }))
    vi.stubGlobal('fetch', fetchMock)
    open({ waves: [{ id: 'w1', label: '10:00' }, { id: 'w2', label: '12:00' }], sizes: [1, 2] })
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('Choose a time.')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
    fill('Time', 'w2')
    fill('How many people', '2')
    fill('Person 2 name (optional)', 'Alex Example')
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(sent(fetchMock)).toMatchObject({ wave_id: 'w2', party_size: 2, guests: [{ name: 'Alex Example' }] })
  })

  it('a double press answer says nobody was added twice', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { success: true, data: { name: 'Sam Example', duplicate: true } })))
    open()
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText('Sam Example was already added a moment ago. Nobody was added twice.')
  })

  it('shows the server\'s refusal, and an unreadable answer is not called a failure', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(answer(400, { success: false, error: 'Invalid request body', issues: [{ path: 'email', message: 'Enter a valid email address.' }] }))
      .mockResolvedValueOnce({ ok: false, status: 504, json: async () => { throw new Error('not json') } })
    vi.stubGlobal('fetch', fetchMock)
    open()
    who()
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText('Enter a valid email address.')
    fireEvent.click(screen.getByRole('button', { name: 'Add attendee' }))
    await screen.findByText(/they may or may not have been added/)
  })

  it('every button that is not the submit says type="button"', () => {
    open()
    expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('type')).toBe('button')
    expect(screen.getByRole('button', { name: 'Add attendee' }).getAttribute('type')).toBe('submit')
  })
})
