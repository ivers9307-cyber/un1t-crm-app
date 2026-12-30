// @vitest-environment jsdom
//
// PERF.6 — AppShell decides public or staff, and the staff shell (StaffShell)
// is loaded with next/dynamic so a public page never downloads it. StaffShell
// is stubbed here: this file is about which branch mounts it.
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

let pathname = '/'
const replace = vi.fn()
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace }),
}))
vi.mock('./StaffShell', () => ({
  default: ({ children }) => <div data-testid="staff-shell">{children}</div>,
}))

import AppShell from './AppShell.jsx'

beforeEach(() => { replace.mockClear() })
afterEach(cleanup)

describe('AppShell (PERF.6)', () => {
  it('renders a public path bare and never mounts the staff shell', () => {
    pathname = '/terms'
    render(<AppShell user={null}><p>terms body</p></AppShell>)
    expect(screen.getByText('terms body')).toBeTruthy()
    expect(screen.queryByTestId('staff-shell')).toBeNull()
  })

  it('mounts the staff shell around a staff page for a signed-in user', async () => {
    pathname = '/contacts'
    render(<AppShell user={{ id: 'u1' }}><p>contacts body</p></AppShell>)
    expect((await screen.findByTestId('staff-shell')).textContent).toBe('contacts body')
  })

  it('renders nothing and redirects to login for a signed-out staff path', () => {
    pathname = '/contacts'
    const { container } = render(<AppShell user={null}><p>x</p></AppShell>)
    expect(container.innerHTML).toBe('')
    expect(replace).toHaveBeenCalledWith('/login?redirect=%2Fcontacts')
  })

  it('holds a new person in their setup, except on the pages that stay open', async () => {
    const shell = <AppShell user={{ id: 'u1' }} setupLocked><p>body</p></AppShell>
    pathname = '/contacts'
    expect(render(shell).container.innerHTML).toBe('')
    expect(replace).toHaveBeenCalledWith('/setup')
    cleanup(); replace.mockClear()
    pathname = '/setup/policies'
    render(shell)
    expect(screen.getByText('body')).toBeTruthy()
    expect(screen.queryByTestId('staff-shell')).toBeNull()
    cleanup()
    for (const open of ['/account/contracts/1', '/schedule/time-off', '/policies']) {
      pathname = open
      render(shell)
      expect((await screen.findByTestId('staff-shell')).textContent).toBe('body')
      cleanup()
    }
    pathname = '/terms'
    render(shell)
    expect(replace).not.toHaveBeenCalled()
  })

  it('still treats a landing page slug as public', () => {
    pathname = '/stillorgan'
    render(<AppShell user={null} publicPageSlugs={['stillorgan']}><p>studio</p></AppShell>)
    expect(screen.getByText('studio')).toBeTruthy()
    expect(screen.queryByTestId('staff-shell')).toBeNull()
  })
})
