// MIAQUIET.1 — a closing message (a thank-you after an answered question) gets
// no reply. Mia writes [[NO_REPLY]]; the turn sends nothing, hands nothing off,
// and clears the customer's wait only when the server agrees the unanswered
// messages are short and ask nothing. Otherwise the thread stays waiting, so
// the staff follow-up queue still shows it. Harness mirrors
// auto-reply-no-credits.test.js. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/whatsapp', () => ({
  sendTextMessage: vi.fn(),
  getOrCreateConversation: vi.fn(),
}))
vi.mock('@/lib/push', () => ({
  sendPushToRolesAtLocation: vi.fn(async () => {}),
  sendPushToInboxStaffAtLocation: vi.fn(async () => {}),
}))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn(async () => ({})),
}))
vi.mock('@/lib/person-links', () => ({
  // The real resolver hands back CLOSURES, not Maps (person-links.js).
  personGroupResolver: vi.fn(async () => ({ groupOf: () => null, primaryOf: () => null })),
}))
import { runChannelAgent } from './auto-reply'

function agentDb({ conv, history, calls, settings }) {
  const mk = (table) => {
    const state = { op: 'select', patch: null, selectOpts: null }
    const finish = () => {
      if (state.op === 'update') {
        calls.push({ table, op: 'update', patch: state.patch })
        return { data: [{ id: 'conv-1' }], error: null }
      }
      if (table === 'locations') {
        // MIAORG.1 Task 5 — a Glofox studio: booking tools are offered only where
        // the membership source takes bookings.
        return { data: { name: 'Stillorgan', membership_source: 'glofox', settings: { customer_agent: settings } }, error: null }
      }
      if (table === 'whatsapp_conversations') return { data: conv, error: null }
      if (table === 'whatsapp_messages') {
        if (state.selectOpts?.head) return { count: 0, error: null }
        if (state.sawGt) return { data: [], error: null }
        return { data: history, error: null }
      }
      return { data: [], error: null }
    }
    const builder = {
      select: (cols, opts) => { if (opts) state.selectOpts = opts; return builder },
      update: (patch) => { state.op = 'update'; state.patch = patch; return builder },
      insert: (row) => { calls.push({ table, op: 'insert', row }); return Promise.resolve({ error: null }) },
      eq: () => builder, or: () => builder, gte: () => builder,
      gt: () => { state.sawGt = true; return builder },
      is: () => builder, in: () => builder, order: () => builder, limit: () => builder,
      single: () => builder, maybeSingle: () => builder,
      then: (resolve, reject) => Promise.resolve(finish()).then(resolve, reject),
    }
    return builder
  }
  return { from: mk }
}

function makeAdapter() {
  return {
    name: 'whatsapp',
    label: 'WhatsApp',
    conversationsTable: 'whatsapp_conversations',
    messagesTable: 'whatsapp_messages',
    nameColumn: 'wa_profile_name',
    pushCategory: 'whatsapp',
    handoffType: 'whatsapp_agent_handoff',
    trustsSenderIdentity: false,
    send: vi.fn().mockResolvedValue({ messageId: 'wamid.x' }),
    outboundRow: ({ conversationId, locationId, contactId, messageId, text, now }) => ({
      conversation_id: conversationId, location_id: locationId, contact_id: contactId || null,
      wa_message_id: messageId, direction: 'outbound', message_type: 'text',
      body: text, status: 'sent', source: 'agent', sent_at: now,
    }),
  }
}

const ctx = {
  conversationId: 'conv-1',
  locationId: 'loc-1',
  recipient: '353870000000',
  contactId: 'c-1',
  messageType: 'text',
  body: 'Thanks so much',
  connection: null,
}

const at = (minsAgo) => new Date(Date.now() - minsAgo * 60_000).toISOString()
// Newest first, as the query returns it.
function history(...inboundBodies) {
  const rows = inboundBodies.map((b, i) => (typeof b === 'string'
    ? { direction: 'inbound', body: b, message_type: 'text', source: 'api', created_at: at(i) }
    : { direction: 'inbound', source: 'api', created_at: at(i), ...b }))
  return [
    ...rows,
    { direction: 'outbound', body: 'Sorry you will miss it. Enjoy your trip.', message_type: 'text', source: 'agent', created_at: at(10) },
    { direction: 'inbound', body: 'I am away that night', message_type: 'text', source: 'api', created_at: at(11) },
  ]
}

function modelSays(text) {
  return vi.fn().mockImplementation(async () => ({
    ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }),
  }))
}

const CONV = { agent_active: true, contact_id: 'c-1', agent_verified_contact_id: null, agent_last_reply_at: at(10) }
const waitClears = (calls) => calls.filter((c) => c.op === 'update' && c.table === 'whatsapp_conversations' && 'customer_waiting_since' in (c.patch || {}))

let errSpy, warnSpy
beforeEach(() => {
  vi.clearAllMocks()
  process.env.ANTHROPIC_API_KEY = 'test-key'
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  errSpy.mockRestore()
  warnSpy.mockRestore()
  vi.unstubAllGlobals()
})

async function run(text, rows) {
  vi.stubGlobal('fetch', modelSays(text))
  const calls = []
  const adapter = makeAdapter()
  const db = agentDb({ conv: CONV, history: rows, calls, settings: { enabled: true } })
  const result = await runChannelAgent(db, adapter, ctx)
  return { result, calls, adapter }
}

describe('runChannelAgent — a closing message gets no reply', () => {
  it('a thank-you: nothing is sent, nothing is handed off, the wait is cleared', async () => {
    const { result, calls, adapter } = await run('[[NO_REPLY]]', history('Thanks so much'))
    expect(result).toMatchObject({ handled: true, action: 'no_reply', reason: 'no_reply_needed' })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(calls.some((c) => c.op === 'insert' && c.table === 'whatsapp_messages')).toBe(false)
    expect(calls.some((c) => c.op === 'update' && c.patch?.agent_handed_off_at)).toBe(false)
    expect(waitClears(calls)).toHaveLength(1)
    expect(waitClears(calls)[0].patch).toEqual({ customer_waiting_since: null })
  })

  it('the token never reaches the customer, however it is written', async () => {
    for (const text of ['[[no_reply]]', "You're welcome! [[NO_REPLY]]", '[[ NO_REPLY ]]', '[[NO_REPLY']) {
      const { result, adapter } = await run(text, history('Thanks'))
      expect(result.action).toBe('no_reply')
      expect(adapter.send).not.toHaveBeenCalled()
    }
  })

  it('silence on a question is still silence, but the customer keeps waiting', async () => {
    const { result, calls, adapter } = await run('[[NO_REPLY]]', history('Thanks, what time does it start?'))
    expect(result).toMatchObject({ handled: true, action: 'no_reply', reason: 'no_reply_left_waiting' })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(waitClears(calls)).toHaveLength(0)
  })

  it('an earlier unanswered question keeps the wait even when the newest message is a thank-you', async () => {
    const { result, calls } = await run('[[NO_REPLY]]', history('Thanks', 'Can I bring a friend?'))
    expect(result.reason).toBe('no_reply_left_waiting')
    expect(waitClears(calls)).toHaveLength(0)
  })

  it('a handoff named beside the token wins', async () => {
    const { result } = await run('[[NO_REPLY]] [[HANDOFF]] wants a refund', history('Thanks'))
    expect(result).toMatchObject({ handled: true, action: 'handoff' })
  })

  it('an ordinary reply is still sent', async () => {
    const { result, adapter } = await run('It starts at 7:30pm.', history('What time does it start?'))
    expect(result).toMatchObject({ handled: true, action: 'reply' })
    expect(adapter.send.mock.calls[0][1]).toBe('It starts at 7:30pm.')
  })
})
