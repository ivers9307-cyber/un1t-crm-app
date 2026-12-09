// MIARESULT.1 at the door: a whole turn reads this conversation's pending
// requests once and sends them in the prompt's uncached block; a turn with
// none, or whose read failed, sends the prompt it always sent.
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
vi.mock('./account-tools', () => ({
  ACCOUNT_TOOLS: [{ name: 'get_account', description: 'x', input_schema: { type: 'object' } }],
  ACCOUNT_TOOL_NAMES: new Set(['get_account']),
  executeAccountTool: vi.fn(),
}))
vi.mock('./booking-tools', () => ({ BOOKING_TOOLS: [], executeBookingTool: vi.fn() }))
vi.mock('./event-tools', () => ({ EVENT_TOOLS: [], EVENT_TOOL_NAMES: new Set(), executeEventTool: vi.fn() }))
vi.mock('./card-tools', () => ({ CARD_TOOLS: [], CARD_TOOL_NAMES: new Set(), executeCardTool: vi.fn() }))

const { runChannelAgent } = await import('./auto-reply')
const { OPEN_REQUESTS_RULE } = await import('./open-requests')

// Saturday 13 June 2026, 10:00 in Dublin.
const NOW = '2026-06-13T09:00:00Z'
const PENDING = {
  id: 'req-1', kind: 'class_booking', created_at: '2026-06-13T08:55:00Z',
  details: { class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 07:00', starts_at: '2026-06-15T06:00:00Z' },
}

// Every query answered. `requests` is what the pending-requests read returns
// (an array, or an error object); `reads` records that read's filters.
function turnDb({ requests = [], reads = [] } = {}) {
  const mk = (table) => {
    const state = { cols: '', opts: null, op: 'select', filters: [] }
    const finish = () => {
      if (state.op === 'update') return { data: [{ id: 'conv-1' }], error: null }
      if (table === 'agent_membership_requests' && state.op === 'select') {
        reads.push(state.filters)
        return Array.isArray(requests) ? { data: requests, error: null } : { data: null, error: requests }
      }
      if (table === 'locations') return { data: { name: 'Studio', membership_source: 'glofox', settings: { customer_agent: { enabled: true } }, timezone: 'Europe/Dublin' }, error: null }
      if (table === 'whatsapp_conversations') return { data: { agent_active: true, contact_id: null, agent_last_reply_at: null }, error: null }
      if (state.opts?.head) return { count: 0, error: null }
      if (table === 'whatsapp_messages' && String(state.cols).includes('direction')) {
        return { data: [{ direction: 'inbound', body: 'so am I booked in or not?', message_type: 'text', created_at: '2026-06-13T08:59:00Z' }], error: null }
      }
      return { data: [], error: null }
    }
    const b = {
      select: (cols, opts) => { state.cols = cols || ''; if (opts) state.opts = opts; return b },
      update: () => { state.op = 'update'; return b },
      insert: () => Promise.resolve({ data: { id: 'row-1' }, error: null }),
      eq: (col, val) => { state.filters.push([col, val]); return b },
      or: () => b, gte: () => b, gt: () => b, is: () => b, in: () => b, order: () => b, limit: () => b,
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
  contactId: null, messageType: 'text', body: 'so am I booked in or not?', connection: null,
}
const reply = (t) => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] }) })
const systemBlocks = (call = 0) => JSON.parse(global.fetch.mock.calls[call][1].body).system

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

async function turn(opts) {
  vi.stubGlobal('fetch', vi.fn(async () => reply('It is with the team, you will hear back shortly.')))
  const adapter = makeAdapter()
  await runChannelAgent(turnDb(opts), adapter, ctx)
  return { adapter, blocks: systemBlocks() }
}

describe('MIARESULT.1: a turn shows what is still with the team', () => {
  it('a pending request in this chat is in the uncached block, read by conversation and status', async () => {
    const reads = []
    const { blocks, adapter } = await turn({ requests: [PENDING], reads })

    const uncached = blocks.at(-1)
    expect(uncached.cache_control).toBeUndefined()
    expect(uncached.text).toContain('## Asked for in this chat, still with the team\n- A class booking: STRENGTH, Mon 15 Jun, 07:00. Asked Sat 13 Jun, 09:55.')
    expect(uncached.text.endsWith(OPEN_REQUESTS_RULE)).toBe(true)
    // This double reports a newer message on every pass, so the turn reruns;
    // each pass reads the list afresh, always by this conversation and status.
    expect(reads.length).toBeGreaterThanOrEqual(1)
    for (const filters of reads) expect(filters).toEqual([['conversation_id', 'conv-1'], ['status', 'pending']])
    expect(adapter.send).toHaveBeenCalled()
  })

  it('nothing pending: no list, and the cached block is the same bytes either way', async () => {
    const withList = await turn({ requests: [PENDING] })
    const without = await turn({ requests: [] })

    expect(without.blocks.map((b) => b.text).join('\n')).not.toContain('still with the team')
    expect(without.blocks[0]).toEqual(withList.blocks[0])
    expect(withList.blocks.at(-1).text.startsWith(without.blocks.at(-1).text)).toBe(true)
  })

  it('a failed read costs the list, never the reply', async () => {
    const { blocks, adapter } = await turn({ requests: { message: 'pg down' } })

    expect(blocks.map((b) => b.text).join('\n')).not.toContain('still with the team')
    expect(adapter.send).toHaveBeenCalled()
    expect(adapter.send.mock.calls[0][1]).toContain('with the team')
  })
})
