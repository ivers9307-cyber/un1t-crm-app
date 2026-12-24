// @vitest-environment jsdom
// The PIN page and the idle lock share one pad; what each sends and when it
// opens is checked here for both.
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'

const replace = vi.fn()
const router = { replace }
vi.mock('next/navigation', () => ({ useRouter: () => router }))

import StudioLogin from './StudioLogin'
import StudioLockOverlay from './StudioLockOverlay'

const TOKEN = 'made-up-device-token-1234'
let answer
beforeEach(() => {
  replace.mockClear()
  localStorage.clear()
  answer = { ok: true, status: 200, json: async () => ({ success: true, profile: { home_screen_path: '/today' } }) }
  global.fetch = vi.fn(async () => answer)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const press = (digits) => { for (const d of digits) fireEvent.click(screen.getByRole('button', { name: d })) }
const paired = () => {
  localStorage.setItem('studio_device_token', TOKEN)
  localStorage.setItem('studio_device_label', 'Reception Mac')
}
const sent = () => global.fetch.mock.calls.filter(([url]) => url === '/api/auth/pin-login').map(([, init]) => JSON.parse(init.body))
const refuse = (error) => { answer = { ok: false, status: 429, json: async () => ({ success: false, error }) } }

describe('StudioLogin', () => {
  it('sends the PIN at the fourth number, not before, and opens the home screen', async () => {
    paired()
    render(<StudioLogin brandName="Example Gym" />)
    expect(screen.getByRole('banner').textContent).toBe('Example Gym')
    expect(screen.getByText('Reception Mac')).toBeTruthy()
    press('129')
    fireEvent.click(screen.getByRole('button', { name: 'Delete last number' }))
    press('3')
    expect(sent()).toEqual([])
    press('4')
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/today'))
    expect(sent()[0]).toEqual({ device_token: TOKEN, pin: '1234' })
  })

  it('shows the refusal in the words the server used, and clears the numbers', async () => {
    paired()
    refuse('Too many wrong PINs. Try again in 15 minutes.')
    render(<StudioLogin />)
    press('1111')
    expect((await screen.findByRole('alert')).textContent).toBe('Too many wrong PINs. Try again in 15 minutes.')
    expect(screen.getByRole('img', { name: '0 of 4 numbers entered' })).toBeTruthy()
    expect(replace).not.toHaveBeenCalled()
  })

  it('sets up a device, and refuses a code that is too short', () => {
    render(<StudioLogin />)
    const code = screen.getByLabelText('Setup code')
    fireEvent.change(code, { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set up device' }))
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(localStorage.getItem('studio_device_token')).toBeNull()
    fireEvent.change(code, { target: { value: `  ${TOKEN} ` } })
    fireEvent.change(screen.getByLabelText('Name for this device'), { target: { value: 'Front desk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set up device' }))
    expect(localStorage.getItem('studio_device_token')).toBe(TOKEN)
    expect(screen.getByText('Front desk')).toBeTruthy()
  })

  it('forgets the device only on a yes', () => {
    paired()
    render(<StudioLogin />)
    fireEvent.click(screen.getByRole('button', { name: 'Stop using PINs on this device' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(localStorage.getItem('studio_device_token')).toBe(TOKEN)
    fireEvent.click(screen.getByRole('button', { name: 'Stop using PINs on this device' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop using PINs' }))
    expect(localStorage.getItem('studio_device_token')).toBeNull()
    expect(screen.getByLabelText('Setup code')).toBeTruthy()
  })
})

describe('StudioLockOverlay', () => {
  const idle = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

  it('never locks a browser that is not a studio device', async () => {
    vi.useFakeTimers()
    render(<StudioLockOverlay />)
    await idle(20 * 60_000)
    expect(screen.queryByText('Enter your PIN')).toBeNull()
  })

  it('locks after five idle minutes, not before, and covers the page with a solid colour', async () => {
    vi.useFakeTimers()
    paired()
    const { container } = render(<StudioLockOverlay />)
    await idle(4 * 60_000 + 50_000)
    expect(screen.queryByText('Enter your PIN')).toBeNull()
    await idle(30_000)
    expect(screen.getByText('Enter your PIN')).toBeTruthy()
    const classes = container.firstChild.className.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['fixed', 'inset-0', 'z-[9999]', 'bg-un1t-menu']))
    expect(container.firstChild.className).not.toMatch(/bg-\S+\/\d|opacity/)
  })

  it('stays locked on a wrong PIN and opens on the right one', async () => {
    vi.useFakeTimers()
    paired()
    render(<StudioLockOverlay />)
    await idle(5 * 60_000 + 15_000)
    refuse('PIN not recognised')
    press('0000')
    await idle(0)
    expect(screen.getByRole('alert').textContent).toBe('PIN not recognised')
    expect(screen.getByText('Enter your PIN')).toBeTruthy()
    answer = { ok: true, status: 200, json: async () => ({ success: true }) }
    press('1234')
    await idle(0)
    expect(screen.queryByText('Enter your PIN')).toBeNull()
    expect(sent()).toEqual([{ device_token: TOKEN, pin: '0000' }, { device_token: TOKEN, pin: '1234' }])
  })
})
