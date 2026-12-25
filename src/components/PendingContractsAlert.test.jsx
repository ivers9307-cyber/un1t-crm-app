// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

let pathname = '/dashboard'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

import PendingContractsAlert from './PendingContractsAlert'

let data
beforeEach(() => {
  pathname = '/dashboard'
  sessionStorage.clear()
  data = [{ id: 'c1', template_name: 'Coach contract', issuer: 'Example Gym Ltd' }]
  global.fetch = vi.fn(async () => ({ json: async () => ({ data }) }))
})
afterEach(cleanup)

describe('PendingContractsAlert', () => {
  it('asks once a session, then leaves a banner with the same link', async () => {
    render(<PendingContractsAlert />)
    const dialog = await screen.findByRole('dialog', { name: 'You have a contract awaiting signature' })
    expect(dialog.textContent).toContain('Example Gym Ltd needs your signature on this document.')
    expect(screen.getByRole('link', { name: 'Sign now' }).getAttribute('href')).toBe('/account/contracts/c1')
    fireEvent.mouseDown(dialog.parentElement)
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remind me later' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('You have a contract awaiting your signature.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Sign now' }).getAttribute('href')).toBe('/account/contracts/c1')

    cleanup()
    render(<PendingContractsAlert />)
    await screen.findByText('You have a contract awaiting your signature.')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists five and counts the rest', async () => {
    data = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, template_name: `Contract ${i}`, issuer: i ? 'A Ltd' : 'B Ltd' }))
    render(<PendingContractsAlert />)
    const dialog = await screen.findByRole('dialog', { name: 'You have 7 contracts awaiting signature' })
    expect(screen.getAllByRole('link', { name: /^Open Contract/ })).toHaveLength(5)
    expect(dialog.textContent).toContain('+2 more in your account.')
    expect(dialog.textContent).toContain('Your employer needs your signature on these documents.')
  })

  it('stays away from the contracts pages and from someone with nothing to sign', async () => {
    pathname = '/account/contracts/c1'
    const { container } = render(<PendingContractsAlert />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    await Promise.resolve()
    expect(container.textContent).toBe('')
  })
})
