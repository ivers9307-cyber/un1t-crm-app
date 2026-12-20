// @vitest-environment jsdom
//
// The register request can fail without an answer: a dropped connection, or a
// gateway's HTML 502. Neither may leave the buttons on "Submitting…": the
// error slot says so plainly and the customer can submit again. While a
// request is in flight a second submit sends nothing.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'
import RaceSignupWidget from './RaceSignupWidget.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const EVENT = {
  id: 'ev-1', name: 'Hatch Relay', slug: 'hatch-relay', kind: 'open_day', race_date: '2026-10-18', registration_state: 'open',
  allowed_team_sizes: [1], member_pricing_enabled: false, non_member_fee_cents: null, payment_currency: 'EUR', members_only: false,
  waves: [{ id: 'w1', start_time: '11:00:00', label: null, is_full: false }],
}
const jsonRes = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body })
const NETWORK_COPY = 'We could not reach the server. Check your connection and try again.'

// `register` is called once per POST to the register route and returns (or
// rejects with) what fetch should give back.
function serve(register) {
  const posts = []
  vi.stubGlobal('fetch', vi.fn((url, init) => {
    const u = String(url)
    if (u.endsWith('/register')) { posts.push(JSON.parse(init.body)); return register(posts.length) }
    if (u.includes('/api/public/events/')) return Promise.resolve(jsonRes({ success: true, data: EVENT }))
    return Promise.resolve(jsonRes({ success: false }))
  }))
  return posts
}

async function filledForm() {
  render(<RaceSignupWidget slug="hatch-relay" />)
  const form = await waitFor(() => { const f = document.getElementById('event-signup-form-hatch-relay'); if (!f) throw new Error('no form'); return f })
  for (const el of form.querySelectorAll('input')) {
    if (el.type === 'email') fireEvent.change(el, { target: { value: 'ann@example.test' } })
    else if (el.type === 'tel') fireEvent.change(el, { target: { value: '0870000000' } })
    else if (el.type === 'text' && !el.value) fireEvent.change(el, { target: { value: 'Ann Example' } })
  }
  return form
}
const submitButtons = () => [...document.querySelectorAll('button[type="submit"]')]

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/') })

describe('RaceSignupWidget — a register request that gets no readable answer', () => {
  it('a dropped connection clears "Submitting…" and shows a plain error that can be retried', async () => {
    const posts = serve((n) => (n === 1
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(jsonRes({ success: true, data: { registration_id: 'r1', payment: { free: true } } }))))
    const form = await filledForm()
    fireEvent.submit(form)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(NETWORK_COPY)
    expect(document.body.textContent).not.toContain('Failed to fetch')
    expect(submitButtons().length).toBeGreaterThan(0)
    for (const b of submitButtons()) {
      expect(b.disabled).toBe(false)
      expect(b.textContent).not.toMatch(/Submitting/)
    }
    // The same form submits again, and the error is cleared for the new try.
    fireEvent.submit(form)
    await waitFor(() => expect(posts).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('a non-JSON 502 is the same plain error, not a parser message', async () => {
    serve(() => Promise.resolve({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0') } }))
    const form = await filledForm()
    fireEvent.submit(form)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(NETWORK_COPY)
    expect(document.body.textContent).not.toMatch(/Unexpected token/)
    for (const b of submitButtons()) expect(b.disabled).toBe(false)
  })

  it('the error is scrolled into view (a submit from the mobile sticky bar leaves it off screen)', async () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    try {
      serve(() => Promise.reject(new TypeError('Failed to fetch')))
      const form = await filledForm()
      fireEvent.submit(form)
      await screen.findByRole('alert')
      await waitFor(() => expect(scrolled).toHaveBeenCalled())
    } finally {
      delete Element.prototype.scrollIntoView
    }
  })

  it('a server refusal still shows the server\'s own sentence', async () => {
    serve(() => Promise.resolve({ ok: false, status: 409, json: async () => ({ success: false, error: 'Team "Ann Example" is already registered for Hatch Relay.' }) }))
    const form = await filledForm()
    fireEvent.submit(form)
    expect((await screen.findByRole('alert')).textContent).toContain('is already registered for Hatch Relay.')
  })

  it('a second submit while the first is in flight sends nothing', async () => {
    let release
    const posts = serve(() => new Promise((resolve) => { release = () => resolve(jsonRes({ success: false, error: 'Sold out.' })) }))
    const form = await filledForm()
    fireEvent.submit(form)
    await waitFor(() => expect(posts).toHaveLength(1))
    fireEvent.submit(form)
    fireEvent.submit(form)
    await act(async () => { await Promise.resolve() })
    expect(posts).toHaveLength(1)
    for (const b of submitButtons()) expect(b.disabled).toBe(true)
    await act(async () => { release() })
    expect((await screen.findByRole('alert')).textContent).toContain('Sold out.')
    for (const b of submitButtons()) expect(b.disabled).toBe(false)
  })
})
