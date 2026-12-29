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
  it('somebody finished has no buttons', () => {
    render(<StaffSetupList rows={[{ ...bounced, state: 'done', next: null, can_send: false, can_fix_email: false }]} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })
})
