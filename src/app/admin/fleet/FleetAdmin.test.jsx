// @vitest-environment jsdom
//
// What each device action sends and how many steps it takes: none for a safe
// one, a yes for a disruptive one, the typed name for one that strands the box.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
import FleetAdmin from './FleetAdmin.jsx'

const PI = { device_name: 'hatch-tv1', role: 'kiosk', label: 'Main floor TV', location: 'Studio', claimed: true, hasToken: true, lastRenderAt: new Date().toISOString(), health: { state: 'ok' }, canRestart: true, canAdmin: true }
const URL = '/api/admin/fleet/commands'
const posts = () => fetch.mock.calls.filter(([, init]) => init?.method === 'POST')
let answer
beforeEach(() => {
  answer = { ok: true, status: 200, json: async () => ({ ok: true, commands: [] }) }
  vi.stubGlobal('fetch', vi.fn(async () => answer))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const show = (props) => render(<FleetAdmin devices={[PI]} commands={[]} isMaster={false} {...props} />)
const press = (name) => fireEvent.click(screen.getAllByRole('button', { name }).at(-1))

describe('FleetAdmin', () => {
  it('a restart goes at once', async () => {
    show()
    press('Restart browser')
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0][0]).toBe(URL)
    expect(JSON.parse(posts()[0][1].body)).toEqual({ device_name: 'hatch-tv1', action: 'restart_kiosk' })
    expect(await screen.findByText(/Restart browser sent to hatch-tv1/)).toBeTruthy()
  })

  it('a reboot asks first, and Cancel sends nothing', async () => {
    show()
    press('Reboot')
    expect(posts()).toHaveLength(0)
    press('Cancel')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(posts()).toHaveLength(0)
    press('Reboot')
    press('Reboot')
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(posts()[0][1].body).action).toBe('reboot')
  })

  it('a shutdown needs the device name typed', async () => {
    show()
    press('Shut down')
    expect(screen.getAllByRole('button', { name: 'Shut down' }).at(-1).disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hatch-tv' } })
    expect(screen.getAllByRole('button', { name: 'Shut down' }).at(-1).disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hatch-tv1' } })
    press('Shut down')
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(posts()[0][1].body).action).toBe('shutdown')
  })

  it('someone who may only restart sees no power buttons, shell or token', () => {
    show({ devices: [{ ...PI, canAdmin: false }] })
    expect(screen.getByRole('button', { name: 'Restart browser' })).toBeTruthy()
    for (const name of ['Reboot', 'Shut down', 'Screenshot', /agent token/]) expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('keeps a device that was shut down in view', () => {
    show({ devices: [{ ...PI, health: { state: 'unreachable', suppressed_until: '2099-01-01', state_since: new Date().toISOString() } }] })
    expect(screen.getByText('Powered off')).toBeTruthy()
  })
})
