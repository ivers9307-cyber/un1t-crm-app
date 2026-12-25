// @vitest-environment jsdom
//
// COLDMOVE.1 — the Cold item answers the press. Marking a lead Cold at a
// un1t.online studio takes two to five seconds (the whole board is placed
// again), and for all of it the menu had closed and nothing on the card had
// changed: the audit log shows the same lead pressed twice, seconds apart.
// The trigger is now busy from the press until the board has been asked to
// redraw, and the host is told the press was saved (the contact panel closes).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'

const router = { refresh: vi.fn(), push: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('./SequencePicker', () => ({ default: () => null }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

import PersonActionBar from './PersonActionBar'

const C1 = 'c1000000-0000-4000-8000-000000000001'
const BOARD = 'b0000000-0000-4000-8000-00000000000b'
const SAVED = { ok: true, status: 200, json: async () => ({ success: true, data: { cold: true } }) }

let calls
let answer
beforeEach(() => {
  calls = []
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn((url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(init.body) : null })
    return new Promise((resolve) => { answer = resolve })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const trigger = () => screen.getByTitle('Actions')
const press = (label) => {
  fireEvent.click(trigger())
  fireEvent.click(screen.getByRole('menuitem', { name: label }))
}
const bar = (props) => (
  <PersonActionBar contactId={C1} locationId={BOARD} boardLocationId={BOARD} actions={['task', 'cold']} {...props} />
)

describe('PersonActionBar — the Cold item', () => {
  it('is busy from the press until the server has answered', async () => {
    render(bar())
    expect(trigger().disabled).toBe(false)

    press('Mark as Cold')

    expect(trigger().disabled).toBe(true)
    expect(trigger().getAttribute('aria-busy')).toBe('true')
    expect(calls).toEqual([{ url: `/api/contacts/${C1}/pipeline-status`, method: 'POST', body: { cold: true, location_id: BOARD } }])

    await act(async () => { answer(SAVED) })

    await waitFor(() => expect(trigger().disabled).toBe(false))
    expect(trigger().getAttribute('aria-busy')).toBeNull()
    expect(router.refresh).toHaveBeenCalledTimes(1)
  })

  it('tells its host the lead was marked Cold once the press is saved', async () => {
    const onColdToggled = vi.fn()
    render(bar({ onColdToggled }))
    press('Mark as Cold')
    expect(onColdToggled).not.toHaveBeenCalled()

    await act(async () => { answer(SAVED) })

    expect(onColdToggled).toHaveBeenCalledTimes(1)
    expect(onColdToggled).toHaveBeenCalledWith(true)
  })

  it('tells its host the lead was returned to the pipeline', async () => {
    const onColdToggled = vi.fn()
    render(bar({ onColdToggled, isCold: true }))
    press('Return to pipeline')
    expect(calls[0].body).toEqual({ cold: false, location_id: BOARD })

    await act(async () => { answer(SAVED) })

    expect(onColdToggled).toHaveBeenCalledWith(false)
  })

  // The order is for the real router. Next's queue (app-router-instance.js,
  // dispatchAction, read in the installed 16.4.6) DISCARDS a refresh that is
  // still out when a navigation starts, and runs a refresh that starts behind a
  // navigation once it has finished. The contact panel closes by navigating.
  // Tried in a browser on 10 Dec 2026: with the redraw asked for first the
  // board was still redrawn, but only because the navigation fetched a fresh
  // page itself (staleTimes.dynamic = 0). Host first does not lean on that.
  it('tells its host before asking for the redraw, so a host that navigates does not cancel it', async () => {
    const order = []
    router.refresh.mockImplementationOnce(() => { order.push('redraw') })
    render(bar({ onColdToggled: () => { order.push('host') } }))
    press('Mark as Cold')

    await act(async () => { answer(SAVED) })

    expect(order).toEqual(['host', 'redraw'])
  })

  it('a refused press says why, asks for no redraw and tells the host nothing', async () => {
    const onColdToggled = vi.fn()
    render(bar({ onColdToggled }))
    press('Mark as Cold')

    await act(async () => { answer({ ok: false, status: 403, json: async () => ({ success: false, error: 'No Pipeline permission at this location' }) }) })

    // A dialog that stays until it is closed, where a browser alert used to be.
    expect(screen.getByRole('dialog', { name: 'Pipeline not changed' }).textContent).toContain('No Pipeline permission at this location')
    expect(router.refresh).not.toHaveBeenCalled()
    expect(onColdToggled).not.toHaveBeenCalled()
    expect(trigger().disabled).toBe(false)

    const footer = screen.getAllByRole('button', { name: 'Close' }).at(-1)
    fireEvent.click(footer)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('a press that never reached the server says so too', async () => {
    fetch.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    render(bar())
    press('Mark as Cold')
    await act(async () => {})
    expect(screen.getByRole('dialog').textContent).toContain('Could not update pipeline status')
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it('the large trigger offers the same menu', () => {
    render(bar({ large: true }))
    expect(trigger().textContent).toBe('Actions')
    fireEvent.click(trigger())
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent.trim())).toEqual(['Task', 'Mark as Cold'])
  })
})
