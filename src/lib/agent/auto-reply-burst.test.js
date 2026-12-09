// MIABURST.1 at the door: a customer who writes again while a reply is being
// written gets one answer to everything, not an answer to each message.
// These read what is sent to the model and to the customer, and the decision
// row, across whole turns.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/whatsapp', () => ({
  sendTextMessage: vi.fn(),
  sendInteractiveOptions: vi.fn(),
  sendTypingIndicator: vi.fn(),
  sendCtaUrlMessage: vi.fn(),
  splitTrailingUrl: () => null,
}))
vi.mock('@/lib/push', () => ({
  sendPushToRolesAtLocation: vi.fn().mockResolvedValue(undefined),
  sendPushToInboxStaffAtLocation: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn().mockResolvedValue({ companyName: 'UN1T' }),
}))
vi.mock('@/lib/error-events', () => ({
  recordErrorEvent: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/person-links', () => ({
  personGroupResolver: vi.fn().mockResolvedValue({ groupOf: () => null, primaryOf: () => null }),
}))
// One tool that only reads and one that files a request.
vi.mock('./account-tools', () => ({
  ACCOUNT_TOOLS: [
    { name: 'get_my_membership', description: 'x', input_schema: { type: 'object' } },
    { name: 'request_pause', description: 'x', input_schema: { type: 'object' } },
  ],
  ACCOUNT_TOOL_NAMES: new Set(['get_my_membership', 'request_pause']),
  executeAccountTool: vi.fn(),
}))
vi.mock('./booking-tools', () => ({ BOOKING_TOOLS: [], executeBookingTool: vi.fn() }))
vi.mock('./event-tools', () => ({ EVENT_TOOLS: [], EVENT_TOOL_NAMES: new Set(), executeEventTool: vi.fn() }))
vi.mock('./card-tools', () => ({ CARD_TOOLS: [], CARD_TOOL_NAMES: new Set(), executeCardTool: vi.fn() }))

import { runChannelAgent } from './auto-reply'
import { executeAccountTool } from './account-tools'

// `historyReads`: one newest-first snapshot per history read, in order.
// `lateReads`: one answer per "anything newer?" read (the `.gt(created_at)`
// read), in order; the last repeats. 'ERR' is a read that failed.
function burstDb({ historyReads, lateReads = [[]], calls = [] }) {
  let historyIdx = 0
  let lateIdx = 0
  const mk = (table) => {
    const state = { op: 'select', cols: '', selectOpts: null, sawGt: false }
    const finish = () => {
      if (state.op === 'update') return { data: [{ id: 'conv-1' }], error: null }
      if (table === 'locations') return { data: { name: 'Studio', membership_source: 'glofox', settings: { customer_agent: { enabled: true } } }, error: null }
      if (table === 'whatsapp_conversations') return { data: { agent_active: true, contact_id: null, agent_last_reply_at: null }, error: null }
      if (table === 'whatsapp_messages') {
        if (state.selectOpts?.head) return { count: 0, error: null }
        if (state.sawGt) {
          const rows = lateReads[Math.min(lateIdx, lateReads.length - 1)]
          lateIdx++
          calls.push({ op: 'late-read' })
          return rows === 'ERR' ? { data: null, error: { message: 'pg down' } } : { data: rows || [], error: null }
        }
        if (String(state.cols).includes('direction')) {
          const rows = historyReads[Math.min(historyIdx, historyReads.length - 1)]
          historyIdx++
          return { data: rows, error: null }
        }
        // The takeover check's last-outbound read: no human sender.
        return { data: [{ source: 'agent', sent_by: null, created_at: '2026-06-13T08:00:00+00:00' }], error: null }
      }
      if (table === 'agent_decisions' && state.selectOpts?.head) return { count: 0, error: null }
      return { data: [], error: null }
    }
    const b = {
      select: (cols, opts) => { state.cols = cols || ''; if (opts) state.selectOpts = opts; return b },
      update: () => { state.op = 'update'; return b },
      insert: (row) => { calls.push({ table, op: 'insert', row }); return Promise.resolve({ data: { id: 'row-1' }, error: null }) },
      eq: () => b, or: () => b, gte: () => b,
      gt: () => { state.sawGt = true; return b },
      is: () => b, in: () => b, order: () => b, limit: () => b,
      single: () => b, maybeSingle: () => b,
      then: (resolve, reject) => Promise.resolve(finish()).then(resolve, reject),
    }
    return b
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
    humanOutboundColumns: 'source, sent_by',
    isHumanOutbound: (m) => m.source !== 'agent' && m.sent_by != null,
    send: vi.fn().mockResolvedValue({ messageId: 'wamid.out' }),
    outboundRow: ({ conversationId, locationId, contactId, messageId, text, now }) => ({
      conversation_id: conversationId, location_id: locationId, contact_id: contactId || null,
      wa_message_id: messageId, direction: 'outbound', message_type: 'text',
      body: text, status: 'sent', source: 'agent', sent_at: now,
    }),
  }
}

const ctx = {
  conversationId: 'conv-1', locationId: 'loc-1', recipient: '353870000000',
  contactId: null, messageType: 'text', body: 'can I book tomorrow at 7', connection: null,
}

// Saturday 13 June 2026. A, then B four seconds later, while A is being answered.
const NOW = '2026-06-13T09:00:10Z'
const A = { direction: 'inbound', body: 'can I book tomorrow at 7', message_type: 'text', created_at: '2026-06-13T09:00:00.000+00:00' }
const B = { direction: 'inbound', body: 'sorry I mean Thursday', message_type: 'text', created_at: '2026-06-13T09:00:04.000+00:00' }
const R_A = { direction: 'outbound', body: 'Tomorrow at 7 has space.', message_type: 'text', source: 'agent', created_at: '2026-06-13T09:00:08.000+00:00' }
const NEWER = [{ id: 'm-b', message_type: 'text', body: B.body }]

const text = (t) => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] }) })
const toolUse = (name) => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name, input: {} }] }) })
// One scripted answer per model call, in order; the last repeats.
const model = (...answers) => { let i = 0; return vi.fn(async () => answers[Math.min(i++, answers.length - 1)]) }
const requests = () => global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body))
const sentTexts = (adapter) => adapter.send.mock.calls.map((c) => c[1])
const flat = (messages) => messages.map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`).join('\n')
const measureOf = (calls) => calls.find((c) => c.table === 'agent_decisions' && c.op === 'insert')?.row?.meta?.measure

let errSpy, warnSpy
beforeEach(() => {
  vi.clearAllMocks()
  process.env.ANTHROPIC_API_KEY = 'test-key'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  errSpy.mockRestore()
  warnSpy.mockRestore()
  vi.unstubAllGlobals()
})

describe('MIABURST.1: one answer to a burst', () => {
  it('a second message while the first is being answered: the first reply is not sent, and one reply answers both', async () => {
    vi.stubGlobal('fetch', model(text('Tomorrow at 7 has space.'), text('Thursday at 7 has space. Will I book you in?')))
    const adapter = makeAdapter()
    const calls = []
    const result = await runChannelAgent(burstDb({ historyReads: [[A], [B, A]], lateReads: [NEWER, []], calls }), adapter, ctx)

    expect(sentTexts(adapter)).toEqual(['Thursday at 7 has space. Will I book you in?'])
    const [first, second] = requests()
    expect(requests()).toHaveLength(2)
    expect(flat(first.messages)).not.toContain(B.body)
    // The second request holds both messages and no reply of hers between them.
    expect(flat(second.messages)).toContain(A.body)
    expect(second.messages.at(-1).role).toBe('user')
    expect(flat([second.messages.at(-1)])).toContain(B.body)
    expect(flat(second.messages)).not.toContain('Tomorrow at 7 has space.')
    expect(result).toMatchObject({ handled: true, action: 'reply', lastInboundSeenIso: B.created_at })
    expect(measureOf(calls)).toMatchObject({ calls: 2, reruns: 1, drafts_dropped: 1, answered_through: new Date(B.created_at).toISOString() })
  })

  it('nothing newer: one call, one reply, nothing dropped', async () => {
    vi.stubGlobal('fetch', model(text('Tomorrow at 7 has space.')))
    const adapter = makeAdapter()
    const calls = []
    await runChannelAgent(burstDb({ historyReads: [[A]], lateReads: [[]], calls }), adapter, ctx)

    expect(sentTexts(adapter)).toEqual(['Tomorrow at 7 has space.'])
    expect(requests()).toHaveLength(1)
    const measure = measureOf(calls)
    expect(measure.drafts_dropped).toBeUndefined()
    expect(measure.reruns).toBeUndefined()
  })

  it('a pass that only read is redone the same way', async () => {
    executeAccountTool.mockResolvedValue({ membership: 'Foundation' })
    vi.stubGlobal('fetch', model(toolUse('get_my_membership'), text('You are on Foundation.'), text('You are on Foundation, and Thursday at 7 has space.')))
    const adapter = makeAdapter()
    await runChannelAgent(burstDb({ historyReads: [[A], [B, A]], lateReads: [NEWER, []] }), adapter, ctx)

    expect(sentTexts(adapter)).toEqual(['You are on Foundation, and Thursday at 7 has space.'])
  })

  it('a pass that filed a request sends its reply: what was done is never left unsaid', async () => {
    executeAccountTool.mockResolvedValue({ requested: true, kind: 'pause' })
    vi.stubGlobal('fetch', model(toolUse('request_pause'), text('I have passed your pause to the team.'), text('Thursday at 7 has space.')))
    const adapter = makeAdapter()
    const calls = []
    await runChannelAgent(burstDb({ historyReads: [[A], [R_A, B, A]], lateReads: [NEWER, []], calls }), adapter, ctx)

    // Sent, and the newer message is then answered by the sweep, as before.
    expect(sentTexts(adapter)).toEqual(['I have passed your pause to the team.', 'Thursday at 7 has space.'])
    expect(executeAccountTool).toHaveBeenCalledTimes(1)
    expect(measureOf(calls).drafts_dropped).toBeUndefined()
    // No look before the send; one look after it.
    expect(calls.filter((c) => c.op === 'late-read')).toHaveLength(2)
  })

  it('MIAREVIEW.1: the decision row keeps how an action ended, and nothing for a read', async () => {
    executeAccountTool.mockImplementation(async (name) => (name === 'request_pause' ? { requested: true, kind: 'pause' } : { membership: 'Foundation' }))
    vi.stubGlobal('fetch', model(toolUse('get_my_membership'), toolUse('request_pause'), text('I have passed your pause to the team.')))
    const adapter = makeAdapter()
    const calls = []
    await runChannelAgent(burstDb({ historyReads: [[A]], lateReads: [[]], calls }), adapter, ctx)

    const tools = calls.find((c) => c.table === 'agent_decisions' && c.op === 'insert').row.meta.tools
    expect(tools.map((t) => [t.name, t.outcome])).toEqual([['get_my_membership', undefined], ['request_pause', 'queued']])
    expect(tools[0]).not.toHaveProperty('outcome')
  })

  it('a customer who keeps typing is answered after one wait: the second draft is sent whatever arrives', async () => {
    vi.stubGlobal('fetch', model(text('Tomorrow at 7 has space.'), text('Thursday at 7 has space.')))
    const adapter = makeAdapter()
    const calls = []
    // Every look finds something newer.
    await runChannelAgent(burstDb({ historyReads: [[A], [B, A], [R_A, B, A]], lateReads: [NEWER], calls }), adapter, ctx)

    expect(sentTexts(adapter)[0]).toBe('Thursday at 7 has space.')
    expect(adapter.send.mock.calls.length).toBeGreaterThanOrEqual(1)
    // Three passes at most: the dropped one counts as one of the turn's two reruns.
    expect(requests().length).toBeLessThanOrEqual(3)
    expect(measureOf(calls)).toMatchObject({ drafts_dropped: 1 })
    expect(measureOf(calls).reruns).toBeLessThanOrEqual(2)
  })

  it('the look for a newer message fails: the reply in hand is sent', async () => {
    vi.stubGlobal('fetch', model(text('Tomorrow at 7 has space.')))
    const adapter = makeAdapter()
    const calls = []
    await runChannelAgent(burstDb({ historyReads: [[A]], lateReads: ['ERR'], calls }), adapter, ctx)

    expect(sentTexts(adapter)).toEqual(['Tomorrow at 7 has space.'])
    expect(measureOf(calls).drafts_dropped).toBeUndefined()
  })

  it('too little of the turn left: the reply in hand is sent and no other pass starts', async () => {
    // The model takes two minutes of the turn's 150 seconds.
    vi.stubGlobal('fetch', vi.fn(async () => {
      vi.setSystemTime(Date.now() + 120_000)
      return text('Tomorrow at 7 has space.')
    }))
    const adapter = makeAdapter()
    const calls = []
    await runChannelAgent(burstDb({ historyReads: [[A], [B, A]], lateReads: [NEWER], calls }), adapter, ctx)

    expect(sentTexts(adapter)).toEqual(['Tomorrow at 7 has space.'])
    expect(requests()).toHaveLength(1)
    expect(measureOf(calls).drafts_dropped).toBeUndefined()
  })

  it('a handoff is not a draft: the holding message goes out although a newer message arrived', async () => {
    vi.stubGlobal('fetch', model(text('[[HANDOFF]] asked_for_person: wants to talk to a coach')))
    const adapter = makeAdapter()
    const calls = []
    const result = await runChannelAgent(burstDb({ historyReads: [[A]], lateReads: [NEWER], calls }), adapter, ctx)

    expect(result).toMatchObject({ handled: true, action: 'handoff' })
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(requests()).toHaveLength(1)
    expect(calls.filter((c) => c.op === 'late-read')).toHaveLength(0)
  })
})
