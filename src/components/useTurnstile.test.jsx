// @vitest-environment jsdom
//
// EVENTFORM.1 — where the bot check's widget is put. By default it is a small
// box fixed to the corner of the page; a form with its own fixed bottom bar
// asks for it inline, in an element of its own, so nothing covers it.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { useTurnstile } from './useTurnstile.jsx'

let rendered
beforeEach(() => {
  rendered = []
  window.turnstile = {
    render: vi.fn((el, opts) => { rendered.push({ el, opts }); return `w${rendered.length}` }),
    remove: vi.fn(),
    reset: vi.fn(),
  }
})
afterEach(() => { cleanup(); delete window.turnstile })

function Corner() {
  useTurnstile({ siteKey: 'site-key' })
  return <form><button type="submit">Go</button></form>
}
function Inline({ show = true }) {
  const { attachSlot } = useTurnstile({ siteKey: 'site-key', inline: true })
  return show ? <form><div data-testid="slot" ref={attachSlot} /><button type="submit">Go</button></form> : <p>Loading</p>
}
const settle = () => act(async () => { await Promise.resolve() })

describe('useTurnstile', () => {
  it('by default the widget is a fixed box on the page corner', async () => {
    render(<Corner />)
    await settle()
    expect(rendered).toHaveLength(1)
    const box = rendered[0].el
    expect(box.parentElement).toBe(document.body)
    expect(box.style.position).toBe('fixed')
  })

  it('inline: the widget is rendered inside the form\'s own element, in the flow', async () => {
    const { getByTestId } = render(<Inline />)
    await settle()
    expect(rendered).toHaveLength(1)
    const box = rendered[0].el
    expect(box.parentElement).toBe(getByTestId('slot'))
    expect(box.style.position).toBe('')
    expect(document.querySelectorAll('[data-turnstile-box]')).toHaveLength(1)
    // The same widget as the corner one: shown only when a tick is asked for.
    expect(rendered[0].opts).toMatchObject({ sitekey: 'site-key', appearance: 'interaction-only' })
  })

  it('inline: nothing is rendered until the element is on the page, and it is removed with it', async () => {
    const view = render(<Inline show={false} />)
    await settle()
    expect(rendered).toHaveLength(0)
    view.rerender(<Inline show />)
    await settle()
    expect(rendered).toHaveLength(1)
    view.rerender(<Inline show={false} />)
    await settle()
    expect(window.turnstile.remove).toHaveBeenCalledWith('w1')
    expect(document.querySelectorAll('[data-turnstile-box]')).toHaveLength(0)
  })

  it('with no site key nothing loads and headers are empty, inline or not', async () => {
    const seen = { headers: null }
    function NoKey() {
      const { headers, attachSlot } = useTurnstile({ siteKey: '', inline: true })
      return <div ref={attachSlot}><button type="button" onClick={async () => { seen.headers = await headers() }}>Ask</button></div>
    }
    const { getByText } = render(<NoKey />)
    await settle()
    expect(rendered).toHaveLength(0)
    await act(async () => { getByText('Ask').click() })
    expect(seen.headers).toEqual({})
  })

  // A token is single use. Two askers in a row (a form's Apply, then its
  // Submit) each get their own: the first takes the token and resets the
  // widget, the second waits for the one that reset produces.
  it('two calls in a row each get their own token', async () => {
    const seen = []
    function Two() {
      const { headers, attachSlot } = useTurnstile({ siteKey: 'site-key', inline: true })
      return <div ref={attachSlot}><button type="button" onClick={async () => { seen.push(await headers()) }}>Ask</button></div>
    }
    const { getByText } = render(<Two />)
    await settle()
    const cb = rendered[0].opts.callback
    cb('token-one')
    await act(async () => { getByText('Ask').click() })
    expect(seen).toEqual([{ 'cf-turnstile-response': 'token-one' }])
    expect(window.turnstile.reset).toHaveBeenCalledTimes(1)
    // The second asks before the fresh token has arrived, and gets it when it does.
    await act(async () => { getByText('Ask').click() })
    expect(seen).toHaveLength(1)
    await act(async () => { cb('token-two') })
    expect(seen).toEqual([{ 'cf-turnstile-response': 'token-one' }, { 'cf-turnstile-response': 'token-two' }])
    expect(window.turnstile.reset).toHaveBeenCalledTimes(2)
  })

  // The inline box takes no room until Cloudflare asks for a tick.
  it('inline: the box has a top margin only while a challenge is showing', async () => {
    render(<Inline />)
    await settle()
    const { el, opts } = rendered[0]
    expect(el.style.marginTop).toBe('')
    opts['before-interactive-callback']()
    expect(el.style.marginTop).toBe('1rem')
    opts['after-interactive-callback']()
    expect(el.style.marginTop).toBe('')
  })
})
