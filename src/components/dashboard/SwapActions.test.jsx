// @vitest-environment jsdom
// Swaps on Today: the two lists, what each button sends, and the people on today.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import SwapActions from './SwapActions'
import OnWithYouToday from './OnWithYouToday'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const swap = (id, over = {}) => ({ id, status: 'pending', requester: { full_name: 'Harper Lund' }, requester_shift: { shift_date: '2026-12-28', shift_templates: { name: 'Morning' } }, ...over })
let forMe, openPool, put
beforeEach(() => {
  forMe = [swap('a'), swap('b', { status: 'awaiting_approval' })]
  openPool = [swap('c')]
  put = { ok: true, body: { success: true } }
  global.fetch = vi.fn(async (url, opts) => {
    if (opts?.method === 'PUT') return { ok: put.ok, status: put.ok ? 200 : 409, json: async () => put.body }
    const data = url.includes('for_me') ? forMe : url.includes('open=1') ? openPool : [
      { profile_id: 'me', profiles: { full_name: 'Me' }, start_time: '06:00:00', end_time: '10:00:00' },
      { profile_id: 'p2', profiles: { full_name: 'Sasha Birch' }, shift_templates: { start_time: '06:00:00', end_time: '10:00:00' } },
    ]
    return { ok: true, status: 200, json: async () => ({ success: true, data }) }
  })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })
const puts = () => global.fetch.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([url, o]) => [url, JSON.parse(o.body).status])

describe('SwapActions', () => {
  it.each([
    ['Accept', '/api/schedule/swaps/a', 'awaiting_approval'],
    ['Decline', '/api/schedule/swaps/a', 'rejected'],
    ['Withdraw', '/api/schedule/swaps/b', 'pending'],
    ['Claim', '/api/schedule/swaps/c', 'awaiting_approval'],
  ])('%s sends one change and refreshes the page', async (label, url, status) => {
    render(<SwapActions locationId="loc-1" />)
    fireEvent.click(await screen.findByRole('button', { name: label }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(puts()).toEqual([[url, status]])
  })

  it('writes the day in words and marks a swap that waits for the manager', async () => {
    render(<SwapActions locationId="loc-1" />)
    expect((await screen.findAllByText(/Monday,? 28 December/)).length).toBe(3)
    expect(screen.getByText('Awaiting manager')).toBeTruthy()
  })

  it('a refused change says why and refreshes nothing', async () => {
    put = { ok: false, body: { error: 'Already claimed' } }
    render(<SwapActions locationId="loc-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Claim' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Already claimed')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('a heads-up is still shown when the last swap has gone', async () => {
    forMe = []
    put.body.warnings = ['You have leave that day.']
    render(<SwapActions locationId="loc-1" />)
    const claim = await screen.findByRole('button', { name: 'Claim' })
    openPool = []
    fireEvent.click(claim)
    expect((await screen.findByRole('status')).textContent).toMatch(/You have leave that day/)
  })
})

describe('OnWithYouToday', () => {
  it('lists the others, never the viewer', async () => {
    render(<OnWithYouToday locationId="loc-1" todayIso="2026-12-24" currentProfileId="me" />)
    expect(await screen.findByText('Sasha Birch')).toBeTruthy()
    expect(screen.queryByText('Me')).toBeNull()
    expect(global.fetch.mock.calls[0][0]).toBe('/api/schedule/shifts?location_id=loc-1&start_date=2026-12-24&end_date=2026-12-24')
  })
})
