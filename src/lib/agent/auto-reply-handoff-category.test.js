// MIAGAPS.1 — every handoff is recorded with one of nine fixed categories
// (handoff-category.js), in agent_decisions.meta.handoff_category. The model
// names its own in front of the reason; a handoff the turn makes itself gets
// the category of its code word. The reason stays the note staff read.
// Harness mirrors auto-reply-no-reply.test.js. Fictional ids only.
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

async function run(text, rows, over = {}, settings = { enabled: true }) {
  vi.stubGlobal('fetch', modelSays(text))
  const calls = []
  const adapter = makeAdapter()
  const db = agentDb({ conv: CONV, history: rows, calls, settings })
  const result = await runChannelAgent(db, adapter, { ...ctx, ...over })
  return { result, calls, adapter }
}

import { sendPushToRolesAtLocation } from '@/lib/push'
import { CUSTOMER_AGENT_BASE_PROMPT, HANDOFF_PREFIX } from './prompt'
import { MODEL_HANDOFF_CATEGORIES } from './handoff-category'
import { defaultAttachmentHoldingMessage, defaultHoldingMessage } from './default-copy'

const decisionRow = (calls) => calls.find((c) => c.op === 'insert' && c.table === 'agent_decisions')?.row

describe('runChannelAgent — a handoff carries a fixed category', () => {
  it('the model\'s category is recorded; the reason is the note without the category word', async () => {
    const { result, calls } = await run('[[HANDOFF]] knowledge_gap: is there parking at the studio', history('Is there parking?'))
    expect(result).toMatchObject({ handled: true, action: 'handoff', reason: 'is there parking at the studio', category: 'knowledge_gap' })
    const row = decisionRow(calls)
    expect(row.decision).toBe('silent')
    expect(row.reason).toBe('is there parking at the studio')
    expect(row.meta.handoff_category).toBe('knowledge_gap')
  })

  it('staff are told the reason as the model wrote it, without the category word', async () => {
    await run('[[HANDOFF]] account: wants to cancel membership', history('I want to cancel'))
    const push = sendPushToRolesAtLocation.mock.calls.find(([, , p]) => p?.data?.type === 'whatsapp_agent_handoff')
    expect(push[2].body).toBe('Agent handed off: wants to cancel membership')
  })

  it('a handoff with no category is recorded as other, the reason kept whole', async () => {
    const { result, calls } = await run('[[HANDOFF]] wants to cancel membership', history('I want to cancel'))
    expect(result).toMatchObject({ action: 'handoff', reason: 'wants to cancel membership', category: 'other' })
    expect(decisionRow(calls).meta.handoff_category).toBe('other')
  })

  it('a category outside the list is other; nothing the model wrote is lost', async () => {
    const { calls } = await run('[[HANDOFF]] refund: charged twice for one class', history('You charged me twice'))
    const row = decisionRow(calls)
    expect(row.reason).toBe('refund: charged twice for one class')
    expect(row.meta.handoff_category).toBe('other')
  })

  it('a handoff the turn makes itself gets its code word\'s category (a picture)', async () => {
    const { result, calls } = await run('never called', history({ body: null, message_type: 'image' }), { messageType: 'image', body: null })
    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'unsupported_type' })
    expect(decisionRow(calls).meta.handoff_category).toBe('cannot_read')
  })

  it('a reply carries no category', async () => {
    const { calls } = await run('It starts at 7:30pm.', history('What time does it start?'))
    const row = decisionRow(calls)
    expect(row.decision).toBe('reply')
    expect(row.meta?.handoff_category).toBeUndefined()
  })

  it('a chosen silence carries no category', async () => {
    const { calls } = await run('[[NO_REPLY]]', history('Thanks'))
    expect(decisionRow(calls).meta?.handoff_category).toBeUndefined()
  })
})

describe('the prompt asks for the category', () => {
  it('gives the format and every category the model may name', () => {
    expect(CUSTOMER_AGENT_BASE_PROMPT).toContain(`${HANDOFF_PREFIX} <category>: <a short internal reason for the team>`)
    for (const c of MODEL_HANDOFF_CATEGORIES) expect(CUSTOMER_AGENT_BASE_PROMPT, c).toContain(`\n- ${c}: `)
  })

  it('never offers the two categories that are the code\'s', () => {
    expect(CUSTOMER_AGENT_BASE_PROMPT).not.toContain('\n- system: ')
    expect(CUSTOMER_AGENT_BASE_PROMPT).not.toContain('\n- cannot_read: ')
  })

  it('asks for a knowledge gap as the question, with no personal detail', () => {
    expect(CUSTOMER_AGENT_BASE_PROMPT).toMatch(/- knowledge_gap: [^\n]*no name and no personal detail/)
  })
})

// MIACARE.1 — a picture, file or other message she cannot open gets its own
// sentence: it says she could not open it and that a person has it. The
// general hand-off message ("the team will get back to you") reads as if the
// picture had been seen.
describe('MIACARE.1: what the customer is told when they send something she cannot open', () => {
  const picture = (settings) => run('never called', history({ body: null, message_type: 'image' }), { messageType: 'image', body: null }, settings)
  const sent = (adapter) => adapter.send.mock.calls.map((c) => c[1])

  it('the default says she cannot open it and that the team has it', async () => {
    const { adapter, result } = await picture({ enabled: true })
    expect(result).toMatchObject({ action: 'soft_handoff', reason: 'unsupported_type', holdingSent: true })
    expect(sent(adapter)).toEqual([defaultAttachmentHoldingMessage(undefined)])
    expect(sent(adapter)[0]).not.toBe(defaultHoldingMessage(undefined))
  })

  it("the studio's own text for it wins", async () => {
    const { adapter } = await picture({ enabled: true, attachment_holding_message: '  We cannot open pictures here. Someone will look shortly.  ' })
    expect(sent(adapter)).toEqual(['We cannot open pictures here. Someone will look shortly.'])
  })

  it("a studio with only a general hand-off message still gets the picture's own sentence", async () => {
    const { adapter } = await picture({ enabled: true, holding_message: 'One of us will be with you soon.' })
    expect(sent(adapter)).toEqual([defaultAttachmentHoldingMessage(undefined)])
  })

  it('the message recorded on the thread is the one that was sent', async () => {
    const { calls } = await picture({ enabled: true, attachment_holding_message: 'A person will look at that.' })
    const row = calls.find((c) => c.op === 'insert' && c.table === 'whatsapp_messages')?.row
    expect(row).toMatchObject({ direction: 'outbound', body: 'A person will look at that.' })
  })

  it('staff are still told, in the same words as before', async () => {
    await picture({ enabled: true, attachment_holding_message: 'A person will look at that.' })
    const push = sendPushToRolesAtLocation.mock.calls.find(([, , p]) => p?.data?.type === 'whatsapp_agent_handoff')
    expect(push[2]).toMatchObject({ title: 'WhatsApp · non-text message' })
  })
})
