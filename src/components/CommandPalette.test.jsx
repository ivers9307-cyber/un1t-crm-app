// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/permissions', () => ({ hasPermission: (user, key) => user.can.includes(key) }))

import CommandPalette from './CommandPalette'

const USER = { id: 'u1', role: 'manager', can: ['contacts', 'orders', 'races'], activeLocation: { id: 'l1', name: 'North Studio' } }
const FOUND = [
  { type: 'contact', key: 'contact:1', label: 'Orla Finch', sublabel: 'orla@example.test', href: '/contacts/1' },
  { type: 'staff', key: 'staff:2', label: 'Rory Marsh', sublabel: 'rory@example.test', href: '/settings/staff/2' },
  { type: 'event', key: 'event:3', label: 'Morning run', sublabel: '24 Jan', href: '/events/3/teams' },
]
let answer
beforeEach(() => {
  vi.useFakeTimers()
  push.mockClear()
  localStorage.clear()
  answer = async () => ({ ok: true, json: async () => ({ success: true, results: FOUND }) })
  global.fetch = vi.fn(() => answer())
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300) })
const openWith = async (event) => {
  render(<CommandPalette user={USER} />)
  act(() => { window.dispatchEvent(event) })
  await settle()
}
const type = async (value) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value } })
  await settle()
}

describe('CommandPalette', () => {
  it.each([
    ['the phone bar', () => new CustomEvent('un1t:open-search')],
    ['the sidebar', () => new Event('open-command-palette')],
    ['Cmd K', () => new KeyboardEvent('keydown', { key: 'k', metaKey: true })],
    ['Ctrl K', () => new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })],
  ])('opens from %s with the field focused', async (_, event) => {
    await openWith(event())
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search' }))
  })

  it('says which studio it covers, and groups what it finds', async () => {
    await openWith(new CustomEvent('un1t:open-search'))
    expect(screen.getByText('People and events at North Studio')).toBeTruthy()
    await type('or')
    expect(global.fetch).toHaveBeenCalledWith('/api/launcher/search?q=or')
    expect(within(screen.getByRole('region', { name: 'People' })).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Orla Finchorla@example.testContact', 'Rory Marshrory@example.testTeam'])
    expect(within(screen.getByRole('region', { name: 'Events' })).getAllByRole('button')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Pages' })).getByRole('button', { name: /Orders/ })).toBeTruthy()
  })

  it('offers only pages the person may open', async () => {
    await openWith(new CustomEvent('un1t:open-search'))
    expect(screen.getByRole('button', { name: /^Contacts/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Invoices/ })).toBeNull()
  })

  it('Enter opens a matching page before people arrive or after, and arrows go on to people', async () => {
    await openWith(new CustomEvent('un1t:open-search'))
    await type('orders')
    const field = screen.getByRole('textbox', { name: 'Search' })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(push).toHaveBeenLastCalledWith('/orders')
    act(() => { window.dispatchEvent(new CustomEvent('un1t:open-search')) })
    await settle()
    expect(within(screen.getByRole('region', { name: 'Recent' })).getByRole('button').textContent).toBe('OrdersPage')
    await type('zzzz')
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), { key: 'Enter' })
    expect(push).toHaveBeenLastCalledWith('/contacts/1')
  })

  it('closes on Escape from anywhere inside, on the backdrop and on Close', async () => {
    await openWith(new CustomEvent('un1t:open-search'))
    const reopen = async () => { act(() => { window.dispatchEvent(new CustomEvent('un1t:open-search')) }); await settle() }
    fireEvent.keyDown(screen.getByRole('button', { name: /^Contacts/ }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await reopen()
    fireEvent.click(screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await reopen()
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says when nothing matches, and separately when the search did not work', async () => {
    answer = async () => ({ ok: true, json: async () => ({ success: true, results: [] }) })
    await openWith(new CustomEvent('un1t:open-search'))
    await type('zzzz')
    expect(screen.getByText('Nothing matches “zzzz”')).toBeTruthy()
    answer = async () => ({ ok: false, json: async () => ({ success: false }) })
    await type('zzzzz')
    expect(screen.getByRole('alert').textContent).toMatch(/could not be searched/)
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
  })
})
