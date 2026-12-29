// @vitest-environment jsdom
// MSGLIST.1 — an open chat, on both channels: who is handling it, Snooze, Done
// and More at the top; who sent what; and what stands at the bottom while
// WhatsApp still lets us type, and once it does not. Made-up people only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within, act } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    channel: () => { const ch = { on: () => ch, subscribe: () => ch }; return ch },
    removeChannel: () => {},
  }),
}))

import WAInbox from './WAInbox.jsx'
import IGInbox from './IGInbox.jsx'
import { ToastProvider } from '@/components/ui'

const H = 3600_000
const NOW = Date.parse('2026-11-25T15:00:00Z') // a Wednesday
const at = (ms) => new Date(NOW + ms).toISOString()
const msg = (id, hours, extra) => ({ id, message_type: 'text', created_at: at(-hours * H), ...extra })
const json = (body) => ({ ok: true, status: 200, json: async () => body })

let wa
let ig
let waMessages
let igMessages
let canUseWebControls
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  canUseWebControls = true
  wa = {
    id: 'c1', location_id: 'l1', wa_phone: '353870000001', wa_profile_name: 'Pat Example', contact_id: 'ct1',
    contacts: { id: 'ct1', name: 'Pat Example', first_name: 'Pat', pipeline_stage_slug: 'trial_booked' },
    last_message_at: at(-H), last_message_direction: 'inbound', resolved_at: null,
    window_expires_at: at(22 * H + 60_000), staff_owned_since: at(-H), agent_active: false, handled_by_name: 'Sam',
  }
  ig = { id: 'c1', location_id: 'l1', ig_username: 'pat.example', contact_id: null, contacts: null, agent_active: true, last_message_at: at(-H), last_message_direction: 'inbound', resolved_at: null }
  waMessages = [
    msg('m1', 26, { direction: 'inbound', body: 'hello' }),
    msg('m2', 25, { direction: 'outbound', source: 'agent', body: 'Hi, Mia here', status: 'read' }),
    msg('m3', 4, { direction: 'outbound', source: 'api', sender_name: 'Sam', body: 'Sam now', status: 'delivered' }),
    msg('m4', 3.9, { direction: 'outbound', source: 'api', sender_name: 'Sam', body: 'and again', status: 'delivered' }),
    msg('m5', 3, { direction: 'outbound', source: 'api', sender_name: 'You', body: 'my turn', status: 'failed' }),
    msg('m6', 2, { direction: 'outbound', source: 'broadcast', sender_name: null, body: 'a reminder', status: 'sent' }),
  ]
  igMessages = [msg('m1', 2, { direction: 'inbound', body: 'hello' }), msg('m2', 1, { direction: 'outbound', source: 'staff', body: 'hi there' })]
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = String(url)
    if (/whatsapp\/conversations\/c1$/.test(u)) return json({ success: true, conversation: wa, messages: waMessages, flow_available: true, canUseWebControls })
    if (/instagram\/conversations\/c1$/.test(u)) return json({ success: true, conversation: ig, messages: igMessages })
    if (/\/assign$/.test(u)) return json({ success: true, data: { assigned_to: null, viewer_id: 'me', staff: [] } })
    if (/card-sets/.test(u)) return json({ success: true, sets: [{ id: 's1', name: 'Classes', cards: [] }] })
    if (/\/move$/.test(u)) return json({ success: true, data: { targets: [] } })
    return json({ success: true, conversations: [], requests: [], templates: [], decisions: [] })
  }))
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function openWA() {
  render(<ToastProvider><WAInbox locationId="l1" userId="me" timezone="Europe/Dublin" embedded initialConversationId="c1" /></ToastProvider>)
  await screen.findByTitle('More actions')
  await act(async () => {})
}
async function openIG() {
  render(<IGInbox locationId="l1" timezone="Europe/Dublin" embedded initialConversationId="c1" />)
  await screen.findByTitle('More actions')
  await act(async () => {})
}
const line = () => screen.getByTestId('handled-line').textContent
const patches = () => fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH')

describe('the header', () => {
  it('says who is handling it, with Snooze, Done and More beside it', async () => {
    await openWA()
    expect(screen.getByRole('heading', { name: 'Pat Example' })).toBeTruthy()
    expect(line()).toBe('Sam is handling this')
    expect(screen.getByRole('button', { name: 'Snooze' })).toBeTruthy()
    expect(screen.queryByLabelText('Assigned to')).toBeNull() // inside More
  })

  it('Done resolves the chat, and the button becomes Reopen', async () => {
    await openWA()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })) })
    expect(JSON.parse(patches()[0][1].body)).toEqual({ resolved: true })
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
    expect(line()).toBe('Done')
    expect(screen.queryByRole('button', { name: 'Snooze' })).toBeNull()
  })

  it('More holds the facts, the owner, Mia\'s switch and the other actions', async () => {
    await openWA()
    fireEvent.click(screen.getByTitle('More actions'))
    expect(screen.getByText('353870000001')).toBeTruthy()
    expect(screen.getByText('Trial booked')).toBeTruthy()
    expect(await screen.findByLabelText('Assigned to')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Why Mia replied or stayed silent' })).toBeTruthy()
    expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['View contact', 'Block'])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mia' })) })
    expect(patches()[0][0]).toBe('/api/whatsapp/conversations/c1/agent')
    expect(JSON.parse(patches()[0][1].body)).toEqual({ active: true })
    // Still open, so the change can be seen; Escape puts it away.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByLabelText('Assigned to')).toBeNull()
  })

  it('leaves Mia\'s switch out for someone the route would refuse', async () => {
    canUseWebControls = false
    await openWA()
    fireEvent.click(screen.getByTitle('More actions'))
    expect(await screen.findByLabelText('Assigned to')).toBeTruthy()
    expect(screen.queryByText('Handled by')).toBeNull()
  })

  it('Instagram: Mia has it, and an unlinked person can be linked from More', async () => {
    await openIG()
    expect(line()).toBe('Mia is handling this')
    fireEvent.click(screen.getByTitle('More actions'))
    expect(screen.getByRole('menuitem', { name: 'Link to a contact' })).toBeTruthy()
    expect(screen.getByText('Handled by')).toBeTruthy()
  })
})

describe('the messages', () => {
  const by = (text) => screen.getByText(text).closest('[data-by]').getAttribute('data-by')

  it('names the sender above the first of a run and gives each its own look', async () => {
    await openWA()
    expect(screen.getAllByTestId('sender').map(s => s.textContent)).toEqual(['Mia', 'Sam', 'You', 'Studio'])
    expect(['hello', 'Hi, Mia here', 'Sam now', 'and again', 'my turn', 'a reminder'].map(by))
      .toEqual(['customer', 'mia', 'colleague', 'colleague', 'you', 'studio'])
  })

  it('has a line for each day, times on the studio\'s clock, and what became of each', async () => {
    await openWA()
    expect(screen.getAllByTestId('day-line').map(d => d.textContent)).toEqual(['Yesterday', 'Today'])
    const under = (text) => within(screen.getByText(text).closest('[data-by]'))
    expect(under('hello').getByText('13:00')).toBeTruthy()
    expect(under('Hi, Mia here').getByText('Read')).toBeTruthy()
    expect(under('Sam now').getByText('Delivered')).toBeTruthy()
    expect(under('my turn').getByText('Not sent')).toBeTruthy()
  })

  it('Instagram records no sender, so a staff reply reads Studio', async () => {
    await openIG()
    expect(screen.getAllByTestId('sender').map(s => s.textContent)).toEqual(['Studio'])
    expect(by('hi there')).toBe('studio')
  })
})

describe('the message box', () => {
  it('says how long is left, and the + menu holds the extras', async () => {
    await openWA()
    expect(screen.getByTestId('time-left').textContent).toBe('22h left to reply')
    expect(screen.getByPlaceholderText('Message Pat')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'More ways to reply' }))
    await waitFor(() => expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Template', 'Photo or PDF', 'Cards', 'Booking form']))
  })

  it('Send posts what was typed, and is off while the box is empty', async () => {
    await openWA()
    expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'see you then' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    const send = fetch.mock.calls.find(([u]) => /\/send$/.test(String(u)))
    expect(JSON.parse(send[1].body)).toMatchObject({ type: 'text', text: 'see you then' })
  })

  it('once the 24 hours are over there is no box, only a template to choose', async () => {
    wa.window_expires_at = at(-6 * 24 * H)
    waMessages = [msg('m1', 7 * 24, { direction: 'inbound', body: 'hello' })]
    await openWA()
    expect(screen.queryByLabelText('Message')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Send a template to restart this chat' })).toBeTruthy()
    expect(screen.getByText('Pat last wrote 7 days ago. When they reply, you can type freely again.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Choose a template' }))
    expect(screen.getByText(/No approved templates available/)).toBeTruthy()
  })

  it('Instagram has a box and no countdown', async () => {
    await openIG()
    expect(screen.getByLabelText('Message')).toBeTruthy()
    expect(screen.queryByTestId('time-left')).toBeNull()
  })
})
