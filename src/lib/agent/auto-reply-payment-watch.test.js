// MIACARD.1 — the turn that starts (or is refused) a payment watch.
// Harness mirrors auto-reply-no-credits.test.js.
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
vi.mock('./account-tools', async (importOriginal) => ({
  ...(await importOriginal()),
  executeAccountTool: vi.fn(),
}))

import { runChannelAgent } from './auto-reply'
import { executeAccountTool } from './account-tools'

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
  recipient: '15550100',
  contactId: 'c-1',
  messageType: 'text',
  body: "I've updated my card",
  connection: null,
}

const HISTORY = [{ direction: 'inbound', body: "I've updated my card", message_type: 'text', created_at: new Date().toISOString() }]

// One watch_my_payment call, then the model's own reply.
function watchThenReply() {
  const turns = [
    {
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 't1', name: 'watch_my_payment', input: {} }],
    },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'MODEL COMPOSED TEXT that must never reach the customer' }] },
  ]
  let i = 0
  return vi.fn().mockImplementation(async () => ({
    ok: true, status: 200, json: async () => turns[Math.min(i++, turns.length - 1)],
  }))
}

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

describe('runChannelAgent — watch_my_payment', () => {
  const conv = { agent_active: true, contact_id: 'c-1', agent_verified_contact_id: 'c-1', agent_last_reply_at: null }
  const turn = async (result) => {
    executeAccountTool.mockResolvedValue(result)
    vi.stubGlobal('fetch', watchThenReply())
    const calls = []
    const adapter = makeAdapter()
    const out = await runChannelAgent(agentDb({ conv, history: HISTORY, calls, settings: { enabled: true } }), adapter, ctx)
    return { out, adapter, calls }
  }

  it('a refused watch always ends with the team, whatever the model wrote', async () => {
    const { out, adapter, calls } = await turn({ watching: false, handoff: true, reason: 'offer_mismatch' })
    expect(out).toMatchObject({ handled: true, action: 'handoff' })
    expect(out.reason).toMatch(/offer/i)
    expect(out.category).toBe('offer')
    expect(adapter.send.mock.calls.map((c) => c[1]).join()).not.toContain('MODEL COMPOSED')
    expect(calls.find((c) => c.patch?.agent_handed_off_at)).toBeTruthy()
  })

  it('a watch that could not be checked is counted as an account handoff, not Other', async () => {
    const { out } = await turn({ watching: false, handoff: true, reason: 'overdue_unreadable' })
    expect(out).toMatchObject({ action: 'handoff', category: 'account' })
  })

  it('a started watch lets Mia answer and keeps the thread with her', async () => {
    const { out, adapter, calls } = await turn({ watching: true })
    expect(out).toMatchObject({ handled: true, action: 'reply' })
    expect(adapter.send.mock.calls[0][1]).toContain('MODEL COMPOSED')
    expect(calls.find((c) => c.patch?.agent_handed_off_at)).toBeFalsy()
  })
})
