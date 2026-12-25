// @vitest-environment jsdom
// The menu parts shared by Sidebar, AccountShell and PlatformShell, and the
// two shells that have no test of their own.
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
const mockPathname = vi.fn(() => '/portfolio')
vi.mock('next/navigation', () => ({ usePathname: () => mockPathname(), useRouter: () => router }))
const signOut = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({ auth: { signOut } }) }))
const setActiveLocation = vi.hoisted(() => vi.fn())
vi.mock('@/lib/active-location', () => ({ setActiveLocation }))

import { MenuLink, MenuSection } from './MenuFrame.jsx'
import AccountMenu from './AccountMenu.jsx'
import AccountShell from '../account/AccountShell.jsx'
import PlatformShell from '../platform/PlatformShell.jsx'
import LocationSwitcher, { placeUnder } from '../LocationSwitcher.jsx'

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })

const STUDIOS = [
  { id: 'a', name: 'Example North', organization_id: 'org' },
  { id: 'b', name: 'Example South', organization_id: 'org' },
]
const OWNER = {
  role: 'owner', full_name: 'Test Owner', locations: STUDIOS, activeLocation: STUDIOS[0],
  activeOrganization: { id: 'org', name: 'Example Gyms' }, orgAdminOrgIds: ['org'],
}
const menuText = () => [...screen.getByRole('navigation').querySelectorAll('a, button')].map((el) => el.textContent)

describe('MenuSection', () => {
  it('shows its heading over two links, not over one, and nothing over none', () => {
    const { rerender, container } = render(<MenuSection label="Group" count={2}>x</MenuSection>)
    expect(screen.getByText('Group')).toBeTruthy()
    rerender(<MenuSection label="Group" count={1}>x</MenuSection>)
    expect(screen.queryByText('Group')).toBeNull()
    rerender(<MenuSection label="Group" count={0}>x</MenuSection>)
    expect(container.innerHTML).toBe('')
  })
})

describe('MenuLink', () => {
  it('opens an outside page in a new tab and still carries its count', () => {
    render(<MenuLink href="/out" label="Outside" newTab badge={3} />)
    const link = screen.getByRole('link')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(screen.getByTestId('nav-badge').textContent).toBe('3')
  })
})

describe('signing out', () => {
  it('signs out this browser only, then goes to the sign-in page', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<AccountMenu user={{ role: 'staff', full_name: 'Test Person' }} />)
    fireEvent.click(screen.getByRole('button', { name: /^Your account/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/login'))
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('ends a view-as session first, and signs out even when that fails', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('offline') })
    vi.stubGlobal('fetch', fetchSpy)
    render(<AccountMenu user={{ role: 'staff', full_name: 'Test Person', impersonatingFrom: { masterName: 'Test Master' } }} />)
    fireEvent.click(screen.getByRole('button', { name: /^Your account/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/login'))
    expect(fetchSpy).toHaveBeenCalledWith('/api/impersonate/stop', { method: 'POST' })
  })
})

describe('View as user', () => {
  it('asks for the list on opening, once, and starts viewing with the same request', async () => {
    const people = [
      { id: 'u1', full_name: 'Test Coach', email: 'coach@example.test', role: 'head_coach', active: true, locations: ['Example North'] },
      { id: 'u2', full_name: 'Test Manager', email: 'manager@example.test', role: 'manager', active: true, locations: [] },
    ]
    const fetchSpy = vi.fn(async (url) => ({ json: async () => (url === '/api/impersonate/users' ? { success: true, users: people } : { success: false, error: 'Not allowed' }) }))
    vi.stubGlobal('fetch', fetchSpy)
    render(<AccountMenu user={{ role: 'master', full_name: 'Test Master' }} canViewAs />)
    const name = () => screen.getByRole('button', { name: /^Your account/ })
    fireEvent.click(name())
    expect(fetchSpy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'View as user' }))
    expect(await screen.findByText('Test Coach')).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox', { name: 'Find a person' }), { target: { value: 'coach' } })
    expect(screen.queryByText('Test Manager')).toBeNull()
    fireEvent.click(screen.getByText('Test Coach'))
    expect((await screen.findByRole('alert')).textContent).toBe('Not allowed')
    expect(fetchSpy.mock.calls.at(-1)).toEqual(['/api/impersonate', expect.objectContaining({ method: 'POST', body: '{"target_user_id":"u1"}' })])

    fireEvent.click(name())
    fireEvent.click(name())
    fireEvent.click(screen.getByRole('button', { name: 'View as user' }))
    expect(fetchSpy.mock.calls.filter(([u]) => u === '/api/impersonate/users')).toHaveLength(1)
  })
})

describe('LocationSwitcher', () => {
  it('switches with the shared cookie and a refresh, and marks the studio you are in', () => {
    render(<LocationSwitcher locations={STUDIOS} activeLocationId="a" title="Example" place="Example North" />)
    fireEvent.click(screen.getByRole('button', { name: /switch studio/ }))
    expect(screen.getByRole('button', { name: 'Example North' }).getAttribute('aria-current')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Example South' }))
    expect(setActiveLocation).toHaveBeenCalledWith('b')
    expect(router.refresh).toHaveBeenCalled()
  })

  it('is no button with one studio', () => {
    render(<LocationSwitcher locations={[STUDIOS[0]]} activeLocationId="a" title="Example" place="Example North" />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('North')).toBeTruthy()
  })

  it('drops the company name from the studio only when it leads it', () => {
    expect(placeUnder('Example', 'Example North')).toBe('North')
    expect(placeUnder('Example', 'Examples North')).toBe('Examples North')
    expect(placeUnder('Repset', 'Example North')).toBe('Example North')
    expect(placeUnder('Example', undefined)).toBeUndefined()
  })
})

describe('AccountShell', () => {
  it('lists Overview, the studios and the live admin pages', () => {
    render(<AccountShell user={OWNER} />)
    expect(menuText()).toEqual(['Overview', 'Example NorthActive', 'Example South', 'Billing & usage', 'Integrations'])
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(screen.getByRole('button', { name: 'Example South' }))
    expect(setActiveLocation).toHaveBeenCalledWith('b')
    expect(router.push).toHaveBeenCalledWith('/dashboard')
  })

  it('hides billing from someone who is no admin of the organisation', () => {
    render(<AccountShell user={{ ...OWNER, orgAdminOrgIds: [] }} />)
    expect(screen.queryByText('Billing & usage')).toBeNull()
  })
})

describe('PlatformShell', () => {
  it('keeps its links, the way out, and offers no View as user', () => {
    mockPathname.mockReturnValue('/admin/plans')
    render(<PlatformShell user={{ role: 'master', full_name: 'Test Master' }} />)
    expect(screen.getAllByRole('link').filter((l) => l.getAttribute('aria-current')).map((l) => l.textContent)).toEqual(['Plans & pricing'])
    expect(screen.getByRole('link', { name: 'Exit to app' }).getAttribute('href')).toBe('/dashboard')
    fireEvent.click(screen.getByRole('button', { name: /^Your account/ }))
    expect(screen.queryByRole('button', { name: 'View as user' })).toBeNull()
  })
})
