// @vitest-environment jsdom
// ONBOARD.3 — the Setup tab. Invented names.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
import StaffSetupList from './StaffSetupList.jsx'

const bounced = {
  profile_id: 'p1', full_name: 'Juno Adair', email: 'juno@example.test', location_name: 'North', position: 'coach', start: '2027-03-08',
  state: 'failed', next: { label: 'Welcome email', words: 'Did not arrive. Check the address' }, can_send: true, can_fix_email: true,
  steps: [{ key: 'welcome', label: 'Welcome email', state: 'failed', words: 'Did not arrive. Check the address' }],
}
const answer = (body, ok = true) => ({ ok, json: async () => body })
beforeEach(() => { refresh.mockClear(); global.fetch = vi.fn() })
afterEach(cleanup)

describe('StaffSetupList', () => {
  it('says when nobody is being set up', () => {
    render(<StaffSetupList rows={[]} />)
    expect(screen.getByText(/Nobody is being set up/)).toBeTruthy()
  })
  it('sends the email again', async () => {
    fetch.mockResolvedValueOnce(answer({ success: true }))
    render(<StaffSetupList rows={[bounced]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send the welcome email to Juno Adair again' }))
    expect(await screen.findByText('Welcome email sent to Juno Adair.')).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith('/api/staff/p1/welcome', expect.objectContaining({ method: 'POST', body: '{}' }))
    expect(refresh).toHaveBeenCalled()
  })
  it('a refused address stays in the box with the reason', async () => {
    fetch.mockResolvedValueOnce(answer({ success: false, error: 'Somebody else already uses that email address.' }, false))
    render(<StaffSetupList rows={[bounced]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Change email for Juno Adair' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'j@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and send' }))
    expect(await screen.findByText('Somebody else already uses that email address.')).toBeTruthy()
    expect(screen.getByLabelText('Email').value).toBe('j@example.test')
  })
  it('asks the people chosen for the step chosen, with nothing chosen for them', async () => {
    fetch.mockResolvedValueOnce(answer({ success: true, data: { asked: 1, emailed: 1, already: 0, failed: 0 } }))
    render(<StaffSetupList rows={[]} askable={[{ profile_id: 'p2', full_name: 'Wren Oake', location_name: 'North' }, { profile_id: 'p3', full_name: 'Sol Marsh', location_name: 'North' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask for one step' }))
    expect([...screen.getAllByRole('checkbox'), ...screen.getAllByRole('radio')].some((b) => b.checked)).toBe(false)
    expect(screen.getByRole('button', { name: 'Send email' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Wren Oake/ }))
    expect(screen.getByRole('button', { name: 'Email 1 person' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Add a photo/ }))
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Email 1 person' }))
    expect(await screen.findByText('We emailed 1 person.')).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith('/api/staff/ask-setup', expect.objectContaining({ body: '{"profile_ids":["p2"],"step":"photo"}' }))
  })
  it('says who had already done it, and which emails did not go', async () => {
    fetch.mockResolvedValueOnce(answer({ success: true, data: { asked: 1, emailed: 0, already: 1, failed: 0 } }))
    render(<StaffSetupList rows={[]} askable={[{ profile_id: 'p2', full_name: 'Wren Oake', location_name: 'North' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask for one step' }))
    fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(screen.getByRole('radio', { name: /Get the app/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Email 1 person' }))
    expect(await screen.findByText('1 person had already done it, so we did not email them. 1 email could not be sent. Send again from the list.')).toBeTruthy()
  })
  it('one step that is done still says which', () => {
    render(<StaffSetupList rows={[{ ...bounced, here_before: true, state: 'done', next: null, asked: { label: 'Add a photo', words: 'Accepted' }, can_send: false, can_fix_email: false }]} />)
    expect(screen.getByText('Add a photo: Accepted')).toBeTruthy()
    expect(screen.queryByText(/All steps/)).toBeNull()
  })
  it('somebody finished has no buttons', () => {
    render(<StaffSetupList rows={[{ ...bounced, state: 'done', next: null, can_send: false, can_fix_email: false }]} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })
})
