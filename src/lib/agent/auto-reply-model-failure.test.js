// COMMS-AUDIT 2026-07-10 — Mia went silent on a model outage.
//
// An Anthropic API failure (non-2xx or a thrown fetch) returned
// { handled: false, reason: 'model_error' | 'model_exception' } with only
// a log line — the customer got dead air and nobody was paged. These
// tests pin the fix: a model failure takes the existing soft-handoff
// path (holding message to the customer + manager push), including its
// 60s agent_last_reply_at debounce so webhook retries / message bursts
// during an outage never produce a string of holding messages.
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
}))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn().mockResolvedValue({ companyName: 'UN1T' }),
}))
// MIA-HYGIENE.4 — agent failures now mirror into error_events (mig 435).
vi.mock('@/lib/error-events', () => ({
  recordErrorEvent: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/person-links', () => ({
  personGroupResolver: vi.fn().mockResolvedValue({ groupOf: () => null, primaryOf: () => null }),
}))

import { runChannelAgent } from './auto-reply'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { recordErrorEvent } from '@/lib/error-events'

// Minimal chainable stub covering the query shapes runChannelAgentInner
// issues on the way to the model call. Results keyed by table.
function agentDb({ conv, history, calls, staffAlertTaken = false, arrivedMidTurn = [] }) {
  const mk = (table) => {
    const state = { op: 'select', patch: null, selectOpts: null }
    const finish = () => {
      if (state.op === 'update') {
        calls.push({ table, op: 'update', patch: state.patch })
        // MIAKEEP.1 — the staff-alert claim (a conditional stamp of
        // handoff_requested_at alone) matches no row when staff were told
        // about this thread inside the last minute.
        if (staffAlertTaken && Object.keys(state.patch).join() === 'handoff_requested_at') return { data: [], error: null }
        // claimAgentTurn chains .update().eq().or().select() and needs rows back
        return { data: [{ id: 'conv-1' }], error: null }
      }
      if (table === 'locations') {
        return { data: { name: 'Stillorgan', settings: { customer_agent: { enabled: true } } }, error: null }
      }
      if (table === 'whatsapp_conversations') return { data: conv, error: null }
      if (table === 'whatsapp_messages') {
        if (state.selectOpts?.head) return { count: 0, error: null }
        // hasInboundAfter's .gt(created_at) probe — nothing arrived mid-turn,
        // unless the test says a message did (MIAFIRST.1).
        if (state.sawGt) return { data: arrivedMidTurn, error: null }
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

function makeAdapter(overrides = {}) {
  return {
    name: 'whatsapp',
    label: 'WhatsApp',
    conversationsTable: 'whatsapp_conversations',
    messagesTable: 'whatsapp_messages',
    nameColumn: 'wa_profile_name',
    pushCategory: 'whatsapp',
    handoffType: 'whatsapp_agent_handoff',
    trustsSenderIdentity: false,
    send: vi.fn().mockResolvedValue({ messageId: 'wamid.holding' }),
    outboundRow: ({ conversationId, locationId, contactId, messageId, text, now }) => ({
      conversation_id: conversationId, location_id: locationId, contact_id: contactId || null,
      wa_message_id: messageId, direction: 'outbound', message_type: 'text',
      body: text, status: 'sent', source: 'agent', sent_at: now,
    }),
    ...overrides,
  }
}

const ctx = {
  conversationId: 'conv-1',
  locationId: 'loc-1',
  recipient: '353870000000',
  contactId: null,
  messageType: 'text',
  body: 'Can I book a class tomorrow?',
  connection: null,
}

const HISTORY = [{ direction: 'inbound', body: 'Can I book a class tomorrow?', message_type: 'text', created_at: new Date().toISOString() }]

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

describe('runChannelAgent — model failure soft handoff', () => {
  it('non-2xx from Anthropic → holding message sent once + managers paged', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 529, text: async () => 'overloaded' }))
    const calls = []
    const adapter = makeAdapter()
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'model_error' })
    // Holding message reached the customer, exactly once.
    expect(adapter.send).toHaveBeenCalledTimes(1)
    const insert = calls.find(c => c.op === 'insert' && c.table === 'whatsapp_messages')
    expect(insert?.row?.direction).toBe('outbound')
    // Managers paged.
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    const [, , payload] = sendPushToRolesAtLocation.mock.calls[0]
    expect(payload.data).toMatchObject({ type: 'whatsapp_agent_handoff', conversation_id: 'conv-1' })
  })

  // MIA-HYGIENE.4 — the 2026-08-12 model_error row in prod carried meta: null:
  // the trace knew a turn had failed but not the status, the attempt count or
  // the upstream message, and the richer detail existed only in a console line
  // Vercel had long since rotated away.
  it('non-2xx records the status + attempts in the decision trace and error_events', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 529, text: async () => 'overloaded' }))
    const calls = []
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    await runChannelAgent(db, makeAdapter(), ctx)

    const decision = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')
    expect(decision?.row?.meta?.error).toMatchObject({ kind: 'model_error', status: 529, attempts: 3 })
    expect(decision.row.meta.error.message).toContain('overloaded')

    expect(recordErrorEvent).toHaveBeenCalledTimes(1)
    expect(recordErrorEvent.mock.calls[0][0]).toMatchObject({
      route_type: 'agent',
      route_path: 'agent:whatsapp:conv-1',
      name: 'model_error',
    })
  })

  it('a thrown fetch records the exception message in the decision trace', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')))
    const calls = []
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    await runChannelAgent(db, makeAdapter(), ctx)

    const decision = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')
    expect(decision?.row?.meta?.error).toMatchObject({ kind: 'model_exception', message: 'ECONNRESET' })
    expect(recordErrorEvent).toHaveBeenCalledTimes(1)
  })

  it('a successful turn records no error in the trace', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: 'Sure, what day suits?' }], stop_reason: 'end_turn' }),
    }))
    const calls = []
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    await runChannelAgent(db, makeAdapter(), ctx)

    const decision = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')
    expect(decision?.row?.meta?.error).toBeUndefined()
    expect(recordErrorEvent).not.toHaveBeenCalled()
  })

  it('thrown fetch (network / SDK exception) → same soft handoff', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')))
    const calls = []
    const adapter = makeAdapter()
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'model_exception' })
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
  })

  // MIAKEEP.1 — the 60-second gap holds back only the customer's holding
  // message. Before, a failure inside the gap (Mia had just replied) returned
  // soft_handoff_debounced before the staff alert: no "needs a person" alert
  // and no place in the staff queue.
  it('inside the gap: no second holding message, but staff are told and the thread is queued', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'oops' }))
    const calls = []
    const adapter = makeAdapter()
    const tenSecondsAgo = new Date(Date.now() - 10_000).toISOString()
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: tenSecondsAgo }, history: HISTORY, calls })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'model_error', holdingSent: false })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(calls.some(c => c.op === 'update' && c.table === 'whatsapp_conversations' && c.patch.handoff_requested_at)).toBe(true)
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    const push = sendPushToRolesAtLocation.mock.calls[0][2]
    expect(push.data).toEqual({ type: 'whatsapp_agent_handoff', conversation_id: 'conv-1' })
    // The alert never claims a holding message that was not sent.
    expect(push.body).not.toContain('got the holding message')
    expect(push.body).toContain('needs a human')
  })

  it('inside the gap with staff told less than a minute ago: nothing more is sent (webhook retry / burst)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'oops' }))
    const calls = []
    const adapter = makeAdapter()
    const tenSecondsAgo = new Date(Date.now() - 10_000).toISOString()
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: tenSecondsAgo }, history: HISTORY, calls, staffAlertTaken: true })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(result).toMatchObject({ handled: false, reason: 'soft_handoff_debounced' })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('outside the gap the thread is queued for staff as well as alerted', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'oops' }))
    const calls = []
    const adapter = makeAdapter()
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'model_error', holdingSent: true })
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(calls.some(c => c.op === 'update' && c.patch.handoff_requested_at)).toBe(true)
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    expect(sendPushToRolesAtLocation.mock.calls[0][2].body).toContain('got the holding message')
  })

  it('a model SUCCESS still replies normally (no handoff)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'See you at 7am!' }] }),
    }))
    const calls = []
    const adapter = makeAdapter()
    const db = agentDb({ conv: { agent_active: true, contact_id: null, agent_last_reply_at: null }, history: HISTORY, calls })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(result).toMatchObject({ handled: true, action: 'reply' })
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(adapter.send.mock.calls[0][1]).toContain('See you at 7am!')
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })
})

// MIAMEASURE.1 — a decision row said whether Mia replied and why, and nothing
// about the turn itself. It now carries what the turn cost (turn-measure.js).
describe('runChannelAgent — the decision row measures the turn', () => {
  const conv = { agent_active: true, contact_id: null, agent_last_reply_at: null }
  const okAnswer = (usage) => ({
    ok: true,
    json: async () => ({ content: [{ type: 'text', text: 'Sure, what day suits?' }], stop_reason: 'end_turn', usage }),
  })

  it('a reply records its time, calls, tokens, model, and the message it answered', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okAnswer({
      input_tokens: 1200, output_tokens: 45, cache_read_input_tokens: 9000, cache_creation_input_tokens: 300,
    })))
    const calls = []
    const seenAt = new Date(Date.now() - 4000).toISOString()
    const history = [{ direction: 'inbound', body: 'Can I book a class tomorrow?', message_type: 'text', created_at: seenAt }]
    const db = agentDb({ conv, history, calls })

    const result = await runChannelAgent(db, makeAdapter(), { ...ctx, waMessageId: 'wamid.TEST-1' })

    expect(result).toMatchObject({ handled: true, action: 'reply' })
    const measure = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')?.row?.meta?.measure
    expect(measure).toMatchObject({
      calls: 1, in: 1200, out: 45, cache_read: 9000, cache_write: 300,
      message_id: 'wamid.TEST-1', answered_through: seenAt,
    })
    expect(typeof measure.model).toBe('string')
    expect(measure.model.length).toBeGreaterThan(0)
    expect(measure.ms).toBeGreaterThanOrEqual(measure.model_ms)
    // The customer's message was 4 seconds old when the turn began.
    expect(measure.wait_ms).toBeGreaterThanOrEqual(4000)
    expect(measure).not.toHaveProperty('attempts')
    expect(measure).not.toHaveProperty('reruns')
  })

  it('a turn the model failed still records its calls and attempts, with no tokens', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 529, text: async () => 'overloaded' }))
    const calls = []
    const db = agentDb({ conv, history: HISTORY, calls })

    await runChannelAgent(db, makeAdapter(), ctx)

    const meta = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')?.row?.meta
    expect(meta.error).toMatchObject({ kind: 'model_error', status: 529 })
    expect(meta.measure).toMatchObject({ calls: 1, attempts: 3, in: 0, out: 0 })
    expect(meta.measure).not.toHaveProperty('wait_ms')
  })

  it('a thrown call is counted with every attempt it made', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')))
    const calls = []
    const db = agentDb({ conv, history: HISTORY, calls })

    await runChannelAgent(db, makeAdapter(), ctx)

    const meta = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')?.row?.meta
    expect(meta.measure).toMatchObject({ calls: 1, attempts: 3, in: 0, out: 0 })
  })

  it('a turn that never reaches the model records no measure', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const calls = []
    // Mia is switched off on this thread: the turn is skipped before any call.
    const db = agentDb({ conv: { ...conv, agent_active: false }, history: HISTORY, calls })

    const result = await runChannelAgent(db, makeAdapter(), ctx)

    expect(result?.handled).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    const decision = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')
    expect(decision?.row?.meta ?? null).toBeNull()
  })

  it('the measure holds numbers and ids only, nothing the customer wrote', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okAnswer({ input_tokens: 10, output_tokens: 5 })))
    const calls = []
    const db = agentDb({ conv, history: HISTORY, calls })

    await runChannelAgent(db, makeAdapter(), { ...ctx, waMessageId: 'wamid.TEST-2' })

    const measure = calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')?.row?.meta?.measure
    expect(JSON.stringify(measure)).not.toContain('book a class')
    expect(Object.keys(measure).sort()).toEqual(
      ['answered_through', 'calls', 'effort', 'in', 'message_id', 'model', 'model_ms', 'ms', 'out', 'wait_ms'].sort(),
    )
  })
})

// MIAFIRST.1 — a turn has 150 seconds, every pass of it. Six model calls of
// three 60-second tries could run for 18 minutes; the function is stopped at
// 300 seconds with nothing recorded and nobody told. At the deadline no new
// model call starts and the turn ends in the soft hand-off a model failure
// gets. The clock is moved by the fake model, never slept through.
describe('runChannelAgent — a turn has a deadline', () => {
  const conv = { agent_active: true, contact_id: null, agent_last_reply_at: null }
  const realNow = Date.now.bind(Date)
  let skew
  beforeEach(() => {
    skew = 0
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew)
  })
  afterEach(() => { vi.restoreAllMocks() })

  const cutOff = () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'Sure, wh' }], stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 5 } }) })
  const answer = () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'Sure, what day suits?' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }) })
  const decisionOf = (calls) => calls.find(c => c.op === 'insert' && c.table === 'agent_decisions')?.row

  it('the deadline is 150 seconds', async () => {
    const { TURN_DEADLINE_MS } = await import('./auto-reply')
    expect(TURN_DEADLINE_MS).toBe(150_000)
  })

  it('no model call starts after it: the customer gets the holding message and staff are told why', async () => {
    // The first answer is cut off (the turn would ask again with more room),
    // and by then the turn is out of time.
    const fetchMock = vi.fn().mockImplementationOnce(async () => { skew = 151_000; return cutOff() }).mockImplementation(async () => answer())
    vi.stubGlobal('fetch', fetchMock)
    const calls = []
    const adapter = makeAdapter()
    const db = agentDb({ conv, history: HISTORY, calls })

    const result = await runChannelAgent(db, adapter, ctx)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'turn_deadline' })
    // The holding message, not the cut-off text.
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(adapter.send.mock.calls[0][1]).not.toContain('Sure, wh')
    expect(sendPushToRolesAtLocation).toHaveBeenCalledTimes(1)
    const [, , payload] = sendPushToRolesAtLocation.mock.calls[0]
    expect(payload.body).toContain('ran out of time')
    expect(payload.body).toContain('150 seconds')
    expect(payload.body).toContain('The customer got the holding message')
    // Recorded under its own reason, with what the turn did cost.
    const row = decisionOf(calls)
    expect(row).toMatchObject({ decision: 'silent', reason: 'turn_deadline' })
    expect(row.meta.error).toMatchObject({ kind: 'turn_deadline' })
    expect(row.meta.measure).toMatchObject({ calls: 1 })
    expect(row.meta.measure.ms).toBeGreaterThanOrEqual(150_000)
  })

  it('a failed attempt is not tried again past it', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => { skew = 151_000; return { ok: false, status: 529, headers: { get: () => null }, text: async () => 'overloaded' } })
    vi.stubGlobal('fetch', fetchMock)
    const calls = []
    const db = agentDb({ conv, history: HISTORY, calls })

    const result = await runChannelAgent(db, makeAdapter(), ctx)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ handled: true, action: 'soft_handoff', reason: 'turn_deadline' })
    expect(decisionOf(calls).meta.measure).toMatchObject({ calls: 1 })
  })

  it('a model attempt is given no longer than what is left of the turn', async () => {
    const timeouts = vi.spyOn(AbortSignal, 'timeout')
    const fetchMock = vi.fn().mockImplementationOnce(async () => { skew = 120_000; return cutOff() }).mockImplementation(async () => answer())
    vi.stubGlobal('fetch', fetchMock)
    const calls = []
    const db = agentDb({ conv, history: HISTORY, calls })

    const result = await runChannelAgent(db, makeAdapter(), ctx)

    expect(result).toMatchObject({ handled: true, action: 'reply' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const given = timeouts.mock.calls.map(([ms]) => ms)
    expect(given[0]).toBe(60_000)
    expect(given[1]).toBeGreaterThanOrEqual(1_000)
    expect(given[1]).toBeLessThanOrEqual(30_000)
  })

  it('a message that arrived mid-turn gets no extra pass from a turn that is nearly out of time, and the record says how far the turn read', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => { skew = 110_000; return answer() })
    vi.stubGlobal('fetch', fetchMock)
    const calls = []
    const seenAt = new Date(realNow() - 2000).toISOString()
    const history = [{ direction: 'inbound', body: 'Can I book a class tomorrow?', message_type: 'text', created_at: seenAt }]
    const arrivedMidTurn = [{ direction: 'inbound', body: 'Actually make it Friday', message_type: 'text', created_at: new Date(realNow()).toISOString(), source: null }]
    const db = agentDb({ conv, history, calls, arrivedMidTurn })

    const result = await runChannelAgent(db, makeAdapter(), ctx)

    expect(result).toMatchObject({ handled: true, action: 'reply' })
    // One pass only: the second message is left for a turn of its own.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const measure = decisionOf(calls).meta.measure
    expect(measure.answered_through).toBe(seenAt)
    expect(measure).not.toHaveProperty('reruns')
    expect(warnSpy.mock.calls.some(([line]) => String(line).includes('rerun not started'))).toBe(true)
  })

  it('with time in hand the same message gets its pass', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => answer())
    vi.stubGlobal('fetch', fetchMock)
    const calls = []
    const seenAt = new Date(realNow() - 2000).toISOString()
    const history = [{ direction: 'inbound', body: 'Can I book a class tomorrow?', message_type: 'text', created_at: seenAt }]
    const arrivedMidTurn = [{ direction: 'inbound', body: 'Actually make it Friday', message_type: 'text', created_at: new Date(realNow()).toISOString(), source: null }]
    const db = agentDb({ conv, history, calls, arrivedMidTurn })

    await runChannelAgent(db, makeAdapter(), ctx)

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1)
    expect(decisionOf(calls).meta.measure.reruns).toBeGreaterThanOrEqual(1)
  })
})
