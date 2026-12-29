// @vitest-environment jsdom
//
// LIVECHAT.1 — a colleague's reply appears in the open chat with no refresh,
// under their name, and an older load that finishes late never hides it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, act, waitFor } from '@testing-library/react'

const live = vi.hoisted(() => ({ handlers: [] }))
vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    channel: () => {
      const ch = { on: (_kind, spec, fn) => { live.handlers.push({ spec, fn }); return ch }, subscribe: () => ch }
      return ch
    },
    removeChannel: () => {},
  }),
}))
vi.mock('@/components/CommandCentre', () => ({ default: () => <div /> }))
vi.mock('@/components/IGInbox', () => ({ default: () => <div>ig</div> }))

import WAInbox from './WAInbox.jsx'
import { ToastProvider } from '@/components/ui'

const CONV = {
  id: 'conv1', location_id: 'loc1', wa_phone: '353870000001', wa_profile_name: 'Pat Example', contact_id: 'ct1',
  contacts: { id: 'ct1', name: 'Pat Example', first_name: 'Pat' }, unread_count: 0,
  last_message_at: '2026-12-29T10:00:00.000Z', last_message_direction: 'inbound', last_message_preview: 'hello', resolved_at: null,
}
const HELLO = { id: 'm1', conversation_id: 'conv1', direction: 'inbound', message_type: 'text', body: 'hello there', created_at: '2026-12-29T10:00:00.000Z' }
const REPLY = { id: 'm2', conversation_id: 'conv1', direction: 'outbound', source: 'api', message_type: 'text', body: 'see you at six', sender_name: 'Sam', status: 'sent', created_at: '2026-12-29T10:01:00.000Z' }
const json = (body) => ({ ok: true, status: 200, json: async () => body })
let messages
let held

beforeEach(() => {
  live.handlers = []
  messages = [HELLO]
  held = null
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = String(url)
    if (/\/api\/whatsapp\/conversations\/conv1$/.test(u)) {
      const answer = json({ success: true, conversation: CONV, messages })
      if (held) { const wait = held; held = null; await wait }
      return answer
    }
    if (/\/api\/whatsapp\/conversations(\?|$)/.test(u)) return json({ success: true, conversations: [CONV] })
    return json({ success: true, requests: [], templates: [], conversations: [] })
  }))
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const announce = (row) => act(async () => {
  live.handlers.filter((x) => x.spec.table === 'whatsapp_messages' && x.spec.event === 'INSERT').forEach((x) => x.fn({ new: row }))
})
async function open() {
  render(<ToastProvider><WAInbox locationId="loc1" embedded initialConversationId="conv1" /></ToastProvider>)
  await waitFor(() => expect(screen.getByText('hello there')).toBeTruthy())
}

describe('WAInbox — a colleague replies in the open chat', () => {
  it('shows the reply and who sent it', async () => {
    await open()
    messages = [HELLO, REPLY]
    await announce(REPLY)
    await waitFor(() => expect(screen.getByText('see you at six')).toBeTruthy())
    expect(screen.getByText('Sam')).toBeTruthy()
  })

  it('catches up at once on coming back to the tab', async () => {
    await open()
    messages = [HELLO, REPLY]
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(screen.getByText('see you at six')).toBeTruthy())
  })

  it('keeps the reply when an older load finishes after it', async () => {
    await open()
    let release
    held = new Promise((resolve) => { release = resolve })
    await announce(HELLO)
    messages = [HELLO, REPLY]
    await announce(REPLY)
    await waitFor(() => expect(screen.getByText('see you at six')).toBeTruthy())
    await act(async () => { release() })
    expect(screen.getByText('see you at six')).toBeTruthy()
  })
})
