// @vitest-environment jsdom
//
// The record of who read which version: what the reading page sends and when,
// and what publishing a version sends.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))

import PolicyViewTracker from './PolicyViewTracker'
import PublishPolicyVersionForm from './PublishPolicyVersionForm'

const BODY = 'HANDBOOK\n\nHello.\n\n1. Working hours\n\nBe early.\n\n2. Sick leave\n\nRing first.'
let observers
let answer
beforeEach(() => {
  refresh.mockClear()
  observers = []
  answer = { success: true, view: { id: 'view-1' } }
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb, opts) { this.cb = cb; this.opts = opts; this.seen = []; observers.push(this) }
    observe(el) { this.seen.push(el) }
    disconnect() {}
  })
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => answer })))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const sent = () => fetch.mock.calls.map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body) : null])

describe('PolicyViewTracker', () => {
  it('opens a session, watches each headed section, and sends the time per section on leaving', async () => {
    vi.useFakeTimers()
    const view = render(<PolicyViewTracker slug="staff handbook" body={BODY} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(sent()).toEqual([['POST', '/api/policies/staff%20handbook/views', null]])
    const [o] = observers
    expect(o.opts).toEqual({ threshold: [0, 0.25, 0.5, 0.75, 1], rootMargin: '0px 0px -50% 0px' })
    expect(o.seen.map((e) => e.dataset.heading)).toEqual(['HANDBOOK', '1. Working hours', '2. Sick leave'])
    const see = (i, r) => o.cb([{ target: o.seen[i], isIntersecting: r > 0, intersectionRatio: r }])
    see(1, 0.5)
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    see(1, 0); see(2, 0.75)
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    const patch = ['PATCH', '/api/policies/staff%20handbook/views', { view_id: 'view-1', total_duration_seconds: 5, section_dwell: { '1. Working hours': 3, '2. Sick leave': 2 } }]
    expect(sent().slice(1)).toEqual([patch])
    expect(fetch.mock.calls[1][1].keepalive).toBe(true)
    view.unmount() // same time already sent, so nothing more
    expect(sent()).toHaveLength(2)
  })

  it('draws the text word for word', () => {
    const { container } = render(<PolicyViewTracker slug="s" body={BODY} />)
    expect(container.querySelector('article').textContent.replace(/\n+/g, '\n')).toBe(BODY.replace(/\n+/g, '\n'))
  })

  it('a session that did not open says so, keeps the text and sends no time', async () => {
    answer = { success: false, error: 'Policy not found' }
    const view = render(<PolicyViewTracker slug="s" body={BODY} />)
    expect(await screen.findByText(/Policy not found/)).toBeTruthy()
    expect(screen.getByText(/Be early/)).toBeTruthy()
    view.unmount()
    expect(sent()).toHaveLength(1)
  })
})

describe('PublishPolicyVersionForm', () => {
  const fill = (container) => {
    fireEvent.change(container.querySelector('textarea'), { target: { value: 'NEW TEXT\n\nHello' } })
    fireEvent.change(container.querySelector('input[type=date]'), { target: { value: '2027-01-01' } })
    fireEvent.change(container.querySelector('input[type=text]'), { target: { value: ' Shorter ' } })
  }
  const publish = (answer = 'Publish v3') => {
    fireEvent.click(screen.getByRole('button', { name: 'Publish v3' }))
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: answer }))
  }

  it('asks, then sends the text, the summary trimmed and the date, and clears', async () => {
    const { container } = render(<PublishPolicyVersionForm slug="staff-handbook" nextVersionNumber={3} />)
    fill(container)
    publish()
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['POST', '/api/admin/policies/staff-handbook/versions', { body_markdown: 'NEW TEXT\n\nHello', change_summary: 'Shorter', effective_date: '2027-01-01' }]])
    await waitFor(() => expect(container.querySelector('textarea').value).toBe(''))
  })

  it('Cancel sends nothing and keeps the text', async () => {
    const { container } = render(<PublishPolicyVersionForm slug="staff-handbook" nextVersionNumber={3} />)
    fill(container)
    publish('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(fetch).not.toHaveBeenCalled()
    expect(container.querySelector('textarea').value).toBe('NEW TEXT\n\nHello')
  })

  it('an empty text is not sent', () => {
    render(<PublishPolicyVersionForm slug="staff-handbook" nextVersionNumber={3} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish v3' }))
    expect(screen.getByText('Body cannot be empty.')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a refusal is shown and the text stays', async () => {
    answer = { success: false, error: 'No answer' }
    const { container } = render(<PublishPolicyVersionForm slug="staff-handbook" nextVersionNumber={3} />)
    fill(container)
    publish()
    expect(await screen.findByText('No answer')).toBeTruthy()
    expect(container.querySelector('textarea').value).toBe('NEW TEXT\n\nHello')
    expect(refresh).not.toHaveBeenCalled()
  })
})
