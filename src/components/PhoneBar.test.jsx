// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

const mockPathname = vi.fn(() => '/dashboard/today')
const push = vi.fn()
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
  useRouter: () => ({ push, refresh: vi.fn() }),
}))
const setActiveLocation = vi.hoisted(() => vi.fn())
vi.mock('@/lib/active-location', () => ({ setActiveLocation }))

import StudioPhoneBar, { AccountPhoneBar, PlatformPhoneBar } from './PhoneBar.jsx'

const LOC = { id: 'loc-1', name: 'Example Studio', features: {}, organization_id: 'org-a' }
const person = (role, permissions = {}) => ({
  id: 'p1', role, profileRole: role, isMaster: role === 'master', activeOrganization: { id: 'org-a' },
  activeLocation: LOC, locations: [LOC], activeAssignment: { role, permissions },
})
const frame = () => ({ menuOpen: false, onMore: vi.fn(), onNavigate: vi.fn() })
const labels = () => [...screen.getByRole('navigation').querySelectorAll('a, button')].map((el) => el.textContent)
const current = () => screen.getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page').map((l) => l.textContent)

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('StudioPhoneBar', () => {
  it('has the five buttons, in order, for someone allowed all of them', () => {
    render(<StudioPhoneBar user={person('master')} {...frame()} />)
    expect(labels()).toEqual(['Today', 'Messages', 'Members', 'Search', 'More'])
  })

  it('leaves out what the person may not open; Search and More always stay', () => {
    render(<StudioPhoneBar user={person('staff', { dashboard_personal: false })} {...frame()} />)
    expect(labels()).not.toContain('Today')
    expect(labels()).not.toContain('Messages')
    expect(labels().slice(-2)).toEqual(['Search', 'More'])
  })

  it('lights the button for the page, by the menu’s own rule', () => {
    const at = (path) => {
      mockPathname.mockReturnValue(path)
      render(<StudioPhoneBar user={person('master')} {...frame()} />)
      const lit = current()
      cleanup()
      return lit
    }
    expect(at('/dashboard/today')).toEqual(['Today'])
    expect(at('/communications/mail')).toEqual(['Messages'])
    expect(at('/bookings/event-types')).toEqual(['Members'])
    expect(at('/pipeline')).toEqual([])
    expect(at('/dashboard/studio')).toEqual([])
  })

  it('opens search with the event the palette listens for', () => {
    const heard = vi.fn()
    window.addEventListener('un1t:open-search', heard)
    const props = frame()
    render(<StudioPhoneBar user={person('staff')} {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    window.removeEventListener('un1t:open-search', heard)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(props.onNavigate).toHaveBeenCalled()
  })

  it('More says whether the menu is open, and never prints', () => {
    const props = frame()
    render(<StudioPhoneBar user={person('staff')} {...props} menuOpen />)
    const more = screen.getByRole('button', { name: 'More' })
    expect(more.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(more)
    expect(props.onMore).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('navigation').className).toContain('print:hidden')
  })
})

describe('the other frames', () => {
  it('account: Overview, Enter studio and More; no Search, whose palette is not there', () => {
    render(<AccountPhoneBar user={person('owner')} {...frame()} />)
    expect(labels()).toEqual(['Overview', 'Enter studio', 'More'])
    fireEvent.click(screen.getByRole('button', { name: 'Enter studio' }))
    expect(setActiveLocation).toHaveBeenCalledWith('loc-1')
    expect(push).toHaveBeenCalledWith('/dashboard')
  })

  it('account: no Enter studio when there is no studio', () => {
    render(<AccountPhoneBar user={{ ...person('owner'), locations: [] }} {...frame()} />)
    expect(labels()).toEqual(['Overview', 'More'])
  })

  it('platform: Tenants, Exit to app and More', () => {
    render(<PlatformPhoneBar {...frame()} />)
    expect(labels()).toEqual(['Tenants', 'Exit to app', 'More'])
  })
})
