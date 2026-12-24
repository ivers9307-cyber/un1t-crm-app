// @vitest-environment jsdom
// The two banners that say "you are not looking at your own CRM". The wording
// names who or which tenant, and each button sends the request it always sent.
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import ImpersonationBanner from './ImpersonationBanner.jsx'
import SupportBanner from './SupportBanner.jsx'

const fetchSpy = vi.fn(() => new Promise(() => {}))
beforeEach(() => vi.stubGlobal('fetch', fetchSpy))
afterEach(() => { cleanup(); fetchSpy.mockClear(); vi.unstubAllGlobals() })

describe('ImpersonationBanner', () => {
  it('names the person, their role and the master, and stops on one press', () => {
    render(<ImpersonationBanner user={{ full_name: 'Test Coach', role: 'head_coach', impersonatingFrom: { masterName: 'Alex Example' } }} />)
    expect(screen.getByRole('status').textContent).toContain('You’re viewing the CRM as Test Coach (Head coach). Signed in as Alex Example.')
    fireEvent.click(screen.getByRole('button', { name: 'Go back to Alex' }))
    expect(fetchSpy).toHaveBeenCalledWith('/api/impersonate/stop', { method: 'POST' })
    expect(screen.getByRole('button', { name: 'Going back…' }).disabled).toBe(true)
  })
})

describe('SupportBanner', () => {
  const user = (mode) => ({ supportSession: { mode, organizationName: 'Example Gyms' } })

  it('says read-only, and switches to acting on behalf', () => {
    render(<SupportBanner user={user('read_only')} />)
    expect(screen.getByRole('status').textContent).toContain('Support mode, read-only: Example Gyms. Changes are switched off.')
    fireEvent.click(screen.getByRole('button', { name: 'Act on behalf' }))
    expect(fetchSpy.mock.calls[0]).toEqual(['/api/support-session/switch', expect.objectContaining({ body: '{"mode":"act_on_behalf"}' })])
  })

  it('says changes are live, and exits', () => {
    render(<SupportBanner user={user('act_on_behalf')} />)
    expect(screen.getByRole('status').textContent).toContain('Acting on behalf of Example Gyms. Changes are live.')
    fireEvent.click(screen.getByRole('button', { name: 'Exit' }))
    expect(fetchSpy).toHaveBeenCalledWith('/api/support-session/exit', { method: 'POST' })
  })

  it('shows nothing without a session', () => {
    const { container } = render(<SupportBanner user={{}} />)
    expect(container.innerHTML).toBe('')
  })
})
