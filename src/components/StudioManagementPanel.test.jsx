// @vitest-environment jsdom
//
// What the studio controls send, and after how many presses: two for a door,
// one for the air conditioning on, one and a yes for off.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'
import StudioManagementPanel from './StudioManagementPanel.jsx'

const AC = { id: 'ac-1', label: 'Main floor', provider: 'sensibo', device_group: null, default_mode: 'cool', default_temp_c: 18, default_fan: 'high', session_minutes: 90 }
const LIST = '/api/studio-management/ac/devices'
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
const fail = (error, status = 500, extra) => ({ ok: false, status, json: async () => ({ success: false, error, ...extra }) })
let answers
const posts = () => fetch.mock.calls.filter(([, init]) => init?.method === 'POST')
const running = { state: { on: true, mode: 'cool', target_temp_c: 18, fan: 'high' }, state_as_of: null, active_session: { auto_off_at: new Date(Date.now() + 40 * 60000).toISOString(), started_at: new Date().toISOString(), profiles: { full_name: 'Isolde Byrne' } } }

// The yes to a question, whether the page or the browser asks it.
const yes = async (name) => { const b = await screen.findByRole('button', { name }).catch(() => null); if (b) fireEvent.click(b) }

beforeEach(() => {
  vi.stubGlobal('confirm', () => true)
  answers = {
    'GET /api/studio-management/doors': ok([{ id: 'd1', name: 'Front door' }]),
    [`GET ${LIST}`]: ok([AC]),
    [`GET ${LIST}/ac-1`]: ok({ state: { on: false }, active_session: null, external_start: null }),
  }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const a = answers[`${init?.method || 'GET'} ${url}`]
    if (a instanceof Error) throw a
    return a || ok(null)
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('doors', () => {
  it('the first press sends nothing, the second unlocks that door once', async () => {
    render(<StudioManagementPanel />)
    const door = (await screen.findByText('Front door')).closest('button')
    fireEvent.click(door)
    expect(posts()).toHaveLength(0)
    expect(screen.getByText('Tap again to confirm')).toBeTruthy()
    fireEvent.click(door)
    expect(await screen.findByText('Unlocked')).toBeTruthy()
    expect(posts()).toHaveLength(1)
    expect(posts()[0][0]).toBe('/api/studio-management/unlock')
    expect(JSON.parse(posts()[0][1].body)).toEqual({ door_id: 'd1', door_name: 'Front door' })
    fireEvent.click(door)
    expect(posts()).toHaveLength(1)
  })

  it('forgets the first press after three seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<StudioManagementPanel />)
    const door = (await screen.findByText('Front door')).closest('button')
    fireEvent.click(door)
    await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
    fireEvent.click(door)
    expect(posts()).toHaveLength(0)
  })
})

describe('air conditioning', () => {
  it('turns on with one press and no body', async () => {
    render(<StudioManagementPanel />)
    fireEvent.click(await screen.findByRole('button', { name: /^Turn on/ }))
    await waitFor(() => expect(posts()).toEqual([[`${LIST}/ac-1/turn-on`, { method: 'POST' }]]))
  })

  it('gives more time with one press', async () => {
    answers[`GET ${LIST}/ac-1`] = ok(running)
    render(<StudioManagementPanel />)
    fireEvent.click(await screen.findByRole('button', { name: /90 min/ }))
    await waitFor(() => expect(posts()).toEqual([[`${LIST}/ac-1/extend`, { method: 'POST' }]]))
  })

  it('turns off only after a yes, with no body', async () => {
    answers[`GET ${LIST}/ac-1`] = ok(running)
    render(<StudioManagementPanel />)
    fireEvent.click(await screen.findByRole('button', { name: /^Turn off/ }))
    await yes('Turn it off')
    await waitFor(() => expect(posts()).toEqual([[`${LIST}/ac-1/turn-off`, { method: 'POST' }]]))
  })

  it('Cancel leaves it running', async () => {
    answers[`GET ${LIST}/ac-1`] = ok(running)
    render(<StudioManagementPanel />)
    fireEvent.click(await screen.findByRole('button', { name: /^Turn off/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(posts()).toEqual([])
  })

  it('says the unit is already running rather than failing', async () => {
    answers[`POST ${LIST}/ac-1/turn-on`] = fail('Already on until 18:30', 409, { code: 'already_running' })
    render(<StudioManagementPanel />)
    fireEvent.click(await screen.findByRole('button', { name: /^Turn on/ }))
    expect(await screen.findByText('Already on until 18:30')).toBeTruthy()
  })

  it('a unit that cannot be read says so and can still be switched', async () => {
    answers[`GET ${LIST}/ac-1`] = fail('Sensibo did not answer')
    render(<StudioManagementPanel />)
    expect(await screen.findByText(/Sensibo did not answer/)).toBeTruthy()
    expect(screen.getByText('Not known')).toBeTruthy()
    expect(screen.queryByText('Off')).toBeNull()
    expect(screen.getByRole('button', { name: /^Turn on/ })).toBeTruthy()
  })
})
