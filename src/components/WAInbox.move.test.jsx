// @vitest-environment jsdom
//
// WAHOMESTUDIO.1 (R7) — "Move to <studio>" from the inbox overflow menu.
//
// WAInbox clears its OWN selection after a move, but in the unified inbox the
// parent (UnifiedInbox) owns the queue and the selected thread, so WAInbox
// reports the move through `onMoved(conversationId)` and UnifiedInbox drops
// its selection (thread pane, command centre, mobile back bar) and reloads
// the queue. Pinned at both levels. No layout is involved: the checks are the
// callback, and which pane UnifiedInbox renders.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    channel: () => {
      const ch = { on: () => ch, subscribe: () => ch }
      return ch
    },
    removeChannel: () => {},
  }),
}))
vi.mock('@/components/CommandCentre', () => ({
  default: ({ conversationId }) => <div data-testid="command-centre">{conversationId}</div>,
}))
vi.mock('@/components/IGInbox', () => ({ default: () => <div>ig</div> }))

import WAInbox from './WAInbox.jsx'
import UnifiedInbox from './UnifiedInbox.jsx'
import { ToastProvider } from '@/components/ui'

// UnifiedInbox brings the toast area; WAInbox on its own needs one.
const renderInToasts = (ui) => render(<ToastProvider>{ui}</ToastProvider>)

const CONV = {
  id: 'conv1',
  location_id: 'loc1',
  wa_phone: '353870000001',
  wa_profile_name: 'Sam Example',
  contact_id: 'ct1',
  contacts: { id: 'ct1', name: 'Sam Example', first_name: 'Sam' },
  unread_count: 0,
  last_message_at: '2026-10-15T10:00:00.000Z',
  last_message_direction: 'inbound',
  last_message_preview: 'hello',
  resolved_at: null,
}

let moveResponse
let moveTargets
let listCalls
let listBody

function json(body) { return { ok: true, status: 200, json: async () => body } }

function routeFetch(url, init) {
  const u = String(url)
  if (/\/conversations\/conv1\/move$/.test(u)) {
    if (init?.method === 'POST') return json(moveResponse)
    return json({ success: true, data: { targets: moveTargets } })
  }
  if (/\/api\/whatsapp\/conversations\/conv1$/.test(u)) {
    return json({ success: true, conversation: CONV, messages: [] })
  }
  if (/\/api\/whatsapp\/conversations(\?|$)/.test(u)) {
    listCalls += 1
    return json({ success: true, conversations: listBody })
  }
  if (/\/api\/instagram\/conversations(\?|$)/.test(u)) return json({ success: true, conversations: [] })
  return json({ success: true, approvals: [], templates: [] })
}

beforeEach(() => {
  moveResponse = { success: true, data: { conversation_id: 'conv1', merged: false } }
  moveTargets = [{ id: 'loc2', name: 'Hatch Street', whatsapp: true }]
  listCalls = 0
  listBody = [CONV]
  vi.stubGlobal('fetch', vi.fn(async (url, init) => routeFetch(url, init)))
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const movePosts = () => fetch.mock.calls.filter(([url, init]) => init?.method === 'POST' && /\/move$/.test(String(url)))

async function askToMove() {
  fireEvent.click(await screen.findByTitle('More actions'))
  fireEvent.click(await screen.findByRole('menuitem', { name: /move to hatch street/i }))
  return screen.findByRole('dialog')
}
async function moveFromMenu() {
  const dialog = await askToMove()
  expect(movePosts()).toHaveLength(0) // nothing is sent until the answer
  fireEvent.click(within(dialog).getByRole('button', { name: 'Move conversation' }))
}

describe('WAInbox — Move to studio', () => {
  it('calls onMoved with the conversation id after a successful move', async () => {
    const onMoved = vi.fn()
    renderInToasts(<WAInbox locationId="loc1" initialConversationId="conv1" embedded onMoved={onMoved} />)
    await moveFromMenu()
    await waitFor(() => expect(onMoved).toHaveBeenCalledWith('conv1'))
    expect(movePosts()).toHaveLength(1)
    expect(JSON.parse(movePosts()[0][1].body)).toEqual({ location_id: 'loc2' })
  })

  it('asks first: it names the studio, says the thread leaves, and Cancel sends nothing', async () => {
    const onMoved = vi.fn()
    renderInToasts(<WAInbox locationId="loc1" initialConversationId="conv1" embedded onMoved={onMoved} />)
    const dialog = await askToMove()
    expect(dialog.textContent).toContain('Move this conversation to Hatch Street?')
    expect(dialog.textContent).toContain('It will leave this inbox.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(movePosts()).toHaveLength(0)
    expect(onMoved).not.toHaveBeenCalled()
  })

  it('does not call onMoved when the move is refused', async () => {
    moveResponse = { success: false, error: 'nope' }
    const onMoved = vi.fn()
    renderInToasts(<WAInbox locationId="loc1" initialConversationId="conv1" embedded onMoved={onMoved} />)
    await moveFromMenu()
    expect(await screen.findByText('nope')).toBeTruthy()
    expect(onMoved).not.toHaveBeenCalled()
  })

  // WAMOVENUMBER.1 — a studio with no WhatsApp number switched on is shown,
  // disabled and saying why, instead of a move the server would refuse.
  it('a target with no WhatsApp number switched on is disabled and says why; clicking it does nothing', async () => {
    moveTargets = [{ id: 'loc2', name: 'Hatch Street', whatsapp: false }]
    const onMoved = vi.fn()
    renderInToasts(<WAInbox locationId="loc1" initialConversationId="conv1" embedded onMoved={onMoved} />)
    fireEvent.click(await screen.findByTitle('More actions'))
    const item = await screen.findByRole('menuitem', { name: /move to hatch street/i })
    expect(item.disabled).toBe(true)
    expect(item.textContent).toMatch(/no WhatsApp number/i)
    fireEvent.click(item)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetch.mock.calls.some(([url, init]) => init?.method === 'POST' && /\/move$/.test(String(url)))).toBe(false)
    expect(onMoved).not.toHaveBeenCalled()
  })

  it('works standalone (no onMoved prop)', async () => {
    renderInToasts(<WAInbox locationId="loc1" initialConversationId="conv1" embedded />)
    await moveFromMenu()
    await waitFor(() => expect(screen.queryByTitle('More actions')).toBeNull())
  })
})

describe('UnifiedInbox — a moved thread is dropped from the selection', () => {
  it('clears the selection (thread pane + command centre) and reloads the queue', async () => {
    render(<UnifiedInbox locationId="loc1" userId="u1" initialConversationId="conv1" initialChannel="wa" />)
    // Selected: the embedded thread and the command centre show conv1.
    expect(await screen.findByTestId('command-centre')).toBeTruthy()
    const before = listCalls
    listBody = [] // the server no longer lists it at this studio

    await moveFromMenu()

    await waitFor(() => expect(screen.queryByTestId('command-centre')).toBeNull())
    expect(screen.getByText('Select a conversation')).toBeTruthy()
    await waitFor(() => expect(listCalls).toBeGreaterThan(before))
  })
})

// The block question used to be a browser pop-up; the decision is the same.
describe('WAInbox — Block sender', () => {
  const blocks = () => fetch.mock.calls.filter(([url, init]) => init?.method === 'POST' && /\/block$/.test(String(url)))
  async function askToBlock() {
    renderInToasts(<WAInbox locationId="loc1" initialConversationId="conv1" embedded />)
    fireEvent.click(await screen.findByTitle('More actions'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Block' }))
    return screen.findByRole('dialog')
  }

  it('Cancel blocks nobody', async () => {
    const dialog = await askToBlock()
    expect(dialog.textContent).toContain('Block this sender?')
    expect(dialog.textContent).toContain('at every studio that uses it.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(blocks()).toHaveLength(0)
  })

  it('yes sends one block', async () => {
    const dialog = await askToBlock()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Block sender' }))
    await waitFor(() => expect(blocks()).toHaveLength(1))
    expect(JSON.parse(blocks()[0][1].body)).toEqual({ action: 'block' })
  })
})
