// @vitest-environment jsdom
//
// The assistant's reply can carry a path to open (navigateTo). The server
// holds it to the app's own pages; the bubble repeats that check before it
// navigates, so a path that is not one never reaches the router.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/dashboard' }))

import AssistantBubble from './AssistantBubble'

const USER = { id: 'u1', full_name: 'Sam Tester', role: 'staff', activeLocation: { id: 'loc-a', name: 'Test Studio' }, permissions: {} }

const jsonAnswer = (body) => ({
  ok: true,
  headers: { get: () => 'application/json' },
  json: async () => body,
})

// One server-sent "done" frame, the way the streaming route ends a reply.
const streamAnswer = (navigateTo) => {
  const frames = [
    `data: ${JSON.stringify({ type: 'text', delta: 'Here you go' })}\n\n`,
    `data: ${JSON.stringify({ type: 'done', navigateTo })}\n\n`,
  ].map((f) => new TextEncoder().encode(f))
  return {
    ok: true,
    headers: { get: () => 'text/event-stream' },
    body: { getReader: () => ({ read: async () => (frames.length ? { done: false, value: frames.shift() } : { done: true, value: undefined }) }) },
  }
}

async function ask(answer) {
  vi.stubGlobal('fetch', vi.fn(async () => answer))
  render(<AssistantBubble user={USER} />)
  // Closed, the floating bubble is the only button on the page.
  fireEvent.click(screen.getByRole('button'))
  fireEvent.change(screen.getByPlaceholderText('Ask me anything...'), { target: { value: 'take me there' } })
  fireEvent.keyDown(screen.getByPlaceholderText('Ask me anything...'), { key: 'Enter' })
  await waitFor(() => expect(screen.getByText(/Here you go/)).toBeTruthy())
}

beforeEach(() => {
  push.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('AssistantBubble — where a reply may send the browser', () => {
  it('opens an own page from a buffered reply', async () => {
    await ask(jsonAnswer({ response: 'Here you go', navigateTo: '/schedule' }))
    expect(push).toHaveBeenCalledWith('/schedule')
  })

  it('opens an own page from a streamed reply', async () => {
    await ask(streamAnswer('/contacts?tab=activity'))
    expect(push).toHaveBeenCalledWith('/contacts?tab=activity')
  })

  it.each([
    ['a backslash path', '/\\attacker.invalid'],
    ['a tab-smuggled path', '/\t/attacker.invalid'],
    ['a protocol-relative path', '//attacker.invalid'],
    ['a full URL', 'https://attacker.invalid/login'],
    ['an API route', '/api/auth/me'],
  ])('never navigates to %s from a buffered reply', async (_label, navigateTo) => {
    await ask(jsonAnswer({ response: 'Here you go', navigateTo }))
    expect(push).not.toHaveBeenCalled()
  })

  it.each([
    ['a backslash path', '/\\attacker.invalid'],
    ['a tab-smuggled path', '/\t/attacker.invalid'],
    ['a full URL', 'https://attacker.invalid/login'],
  ])('never navigates to %s from a streamed reply', async (_label, navigateTo) => {
    await ask(streamAnswer(navigateTo))
    expect(push).not.toHaveBeenCalled()
  })
})
