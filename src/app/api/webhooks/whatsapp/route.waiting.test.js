// WAITFLAG.1 — which customer messages put a thread in "Needs reply".
// A typed message does. A reaction, an opened chat, a booking Flow that was
// taken and acknowledged, and an applied STOP do not: the thread keeps its
// direction, preview, wait and resolved state, and only its time moves.
// The harness is route.unsaved.test.js's. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/whatsapp', () => ({
  refreshWindow: vi.fn(),
  parseConsentKeyword: vi.fn(() => null),
  pickInboundContact: vi.fn(() => null),
  markUndeliverableIfPermanent: vi.fn(),
}))
vi.mock('@/lib/whatsapp-consent', () => ({ applyWhatsappConsentKeyword: vi.fn(async () => ({ applied: true })), applyMetaUserPreference: vi.fn() }))
vi.mock('@/lib/whatsapp-flow/completion.js', () => ({ handleFlowCompletion: vi.fn(), publishFlowClassBooking: vi.fn() }))
vi.mock('@/lib/whatsapp-flow/booking-notice', async (importOriginal) => ({
  ...(await importOriginal()),
  sendFlowSubmissionReply: vi.fn(async () => ({ sent: true })),
}))
vi.mock('@/lib/whatsapp-config', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveWhatsAppNumberByPhoneNumberId: vi.fn(),
}))
vi.mock('@/lib/webhook-auth', () => ({ verifyMetaSignature: vi.fn(() => ({ ok: true })), safeEqual: vi.fn(() => true) }))
vi.mock('@/lib/push', () => ({ sendPush: vi.fn(), sendPushToRolesAtLocation: vi.fn() }))
vi.mock('@/lib/schemas', () => ({ MANAGER_ROLES: ['owner', 'manager', 'head_coach'] }))
vi.mock('@/lib/webhook-events', () => ({
  recordWebhookEvent: vi.fn(async () => ({ seen: false })),
  WEBHOOK_PROVIDERS: { WHATSAPP: 'whatsapp' },
}))
vi.mock('@/lib/agent/auto-reply', () => ({
  maybeAutoReply: vi.fn(async () => ({ handled: false })),
  markVoiceNoteForStaff: vi.fn(),
  markLateMessageForStaff: vi.fn(async () => {}),
}))
vi.mock('@/lib/whatsapp-inbound-keep', async (importOriginal) => ({
  ...(await importOriginal()),
  keepUnsavedInbound: vi.fn(async () => true),
}))
vi.mock('@/lib/agent/welcome-greeting', () => ({ maybeSendWelcomeGreeting: vi.fn() }))
vi.mock('@/lib/wa-studio-pick/resolve', () => ({
  resolveNewSenderStudio: vi.fn(async (_db, ctx) => ({ action: 'skip', locationId: ctx.threadLocationId, conversationId: ctx.conversationId })),
}))
vi.mock('@/lib/whatsapp-template-events', () => ({ applyTemplateEvent: vi.fn(async () => ({ template: null, notify: null })) }))
vi.mock('@/lib/whatsapp-number-events', () => ({ NUMBER_EVENT_FIELDS: new Set(), applyNumberEvent: vi.fn() }))
vi.mock('@/lib/whatsapp-flow-events', () => ({ FLOW_EVENT_FIELDS: new Set(), applyFlowEvent: vi.fn() }))
vi.mock('@/lib/meta-capi', () => ({ recordCtwaTouch: vi.fn() }))
vi.mock('@/lib/whatsapp-pricing', () => ({ pricingColumnsFromStatus: vi.fn(() => null) }))
vi.mock('@/lib/whatsapp-media-server', () => ({ ensureMediaRehosted: vi.fn() }))
vi.mock('@/lib/whatsapp-bsuid', () => ({ captureInboundBsuid: vi.fn(), extractInboundBsuid: vi.fn(() => null) }))
vi.mock('@/lib/whatsapp-coexistence', () => ({
  parseEchoMessages: vi.fn(() => []),
  parseSyncContacts: vi.fn(() => []),
  parseHistoryMessages: vi.fn(() => []),
  nextHistorySyncState: vi.fn(),
}))
vi.mock('@/lib/whatsapp-coexistence-ingest', () => ({ syncContactMatchOnly: vi.fn(), ingestCoexistenceMessage: vi.fn() }))
// ORGCONTACTS.1 — an inbound message is activity at the routed studio (touchContactStudio).
// ORGCONTACTS.3 — the phone matches' relationship rows feed pickInboundContact and the router.
// The real pickStudioByActivity stays (the router's step 4 is under test).
vi.mock('@/lib/contact-studios', async (importOriginal) => ({
  ...(await importOriginal()),
  touchContactStudio: vi.fn(async () => ({ ok: true, touched: true })),
  studiosOfContacts: vi.fn(async () => ({ ok: true, byContact: new Map() })),
}))

import * as route from './route'
import { createServerClient } from '@/lib/supabase'
import { resolveWhatsAppNumberByPhoneNumberId } from '@/lib/whatsapp-config'
import { pickInboundContact, parseConsentKeyword, refreshWindow } from '@/lib/whatsapp'
import { maybeAutoReply } from '@/lib/agent/auto-reply'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'
import { keepUnsavedInbound } from '@/lib/whatsapp-inbound-keep'
import { applyWhatsappConsentKeyword } from '@/lib/whatsapp-consent'
import { handleFlowCompletion } from '@/lib/whatsapp-flow/completion.js'
import { sendFlowSubmissionReply } from '@/lib/whatsapp-flow/booking-notice'
import { fakeWhatsAppDb, link } from '@/lib/whatsapp-numbers-fake-db.test-helpers.js'

const { POST } = route

const ORG = 'd0000000-0000-4000-8000-000000000001'
const STILL = 'loc-still'
const NUM = 'wn-1'
const PNI = '1230000000000001'
const PHONE = '353870000001'

const OWNER = { source: 'db', id: NUM, locationId: STILL, homeLocationId: STILL, organizationId: ORG, phoneNumberId: PNI, token: 'tok' }
const LINKS = [link(STILL, NUM, { is_default: true })]
const CONTACTS = [{ wa_id: PHONE, profile: { name: 'Test Member' } }]

// The phoneless test's fake, plus `state.fail[table]`: an insert into that
// table answers with an error and stores nothing.
function makeDb(state) {
  const reader = fakeWhatsAppDb(state)
  let seq = 0
  const from = (table) => {
    const ops = []
    let write = null
    const run = async () => {
      if (write?.op === 'insert') {
        if (state.fail[table]) return { data: null, error: { message: state.fail[table] } }
        const row = { id: `${table === 'whatsapp_conversations' ? 'conv' : 'row'}-new-${++seq}`, ...write.payload }
        const key = table === 'whatsapp_conversations' ? 'conversations' : table
        state[key] = [...(state[key] || []), row]
        return { data: { id: row.id }, error: null }
      }
      if (write?.op === 'update') {
        state.updates.push({ table, payload: write.payload, ops })
        if (table === 'whatsapp_conversations') {
          const id = ops.find(([m, c]) => m === 'eq' && c === 'id')?.[2]
          for (const r of state.conversations.filter((c) => c.id === id)) Object.assign(r, write.payload)
        }
        return { data: null, error: null }
      }
      let q = reader.from(table)
      for (const [m, ...args] of ops) if (m !== 'or' && m !== 'is') q = q[m](...args)
      return q
    }
    const b = {}
    for (const m of ['select', 'eq', 'neq', 'in', 'gte', 'lte', 'or', 'is', 'order', 'limit']) {
      b[m] = (...args) => { ops.push([m, ...args]); return b }
    }
    b.insert = (payload) => { write = { op: 'insert', payload }; return b }
    b.update = (payload) => { write = { op: 'update', payload }; return b }
    b.single = async () => { const r = await run(); return Array.isArray(r.data) ? { data: r.data[0] ?? null, error: r.error } : r }
    b.maybeSingle = async () => { if (write) return run(); const q = await run(); return Array.isArray(q.data) ? { data: q.data[0] ?? null, error: null } : q }
    b.then = (res, rej) => run().then((q) => q).then(res, rej)
    return b
  }
  return { from, rpc: vi.fn(async () => ({ data: null, error: null })) }
}

function makeState({ conversations = [], messages = [], fail = {} } = {}) {
  return {
    locations: [{ id: STILL, organization_id: ORG }],
    numbers: [{ id: NUM, location_id: STILL, organization_id: ORG, is_active: true }],
    links: LINKS,
    conversations,
    whatsapp_messages: messages,
    ad_entities: [],
    contacts: [],
    updates: [],
    fail,
  }
}

const thread = (id, extra = {}) => ({
  id, location_id: STILL, contact_id: null, ctwa_clid: null, studio_resolution: null,
  wa_phone: PHONE, wa_bsuid: null, whatsapp_number_id: null, ...extra,
})

let n = 0
const text = (extra = {}) => ({
  id: `wamid.in.${++n}`, from: PHONE, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'hi' }, ...extra,
})
const sentAgo = (ms) => String(Math.floor((Date.now() - ms) / 1000))

function reqFor(messages) {
  const body = { entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PNI }, contacts: CONTACTS, messages } }] }] }
  return { text: async () => JSON.stringify(body), headers: { get: () => 'sha256=sig' } }
}

let state
let db
const inboundRows = () => state.whatsapp_messages.filter((m) => m.direction === 'inbound')

function withState(s) {
  state = s
  db = makeDb(state)
  createServerClient.mockReturnValue(db)
}
function post(s, messages) {
  withState(s)
  return POST(reqFor(messages))
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.WHATSAPP_APP_SECRET = 'secret'
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(OWNER)
  pickInboundContact.mockReset().mockReturnValue(null)
  parseConsentKeyword.mockReset().mockReturnValue(null)
  refreshWindow.mockReset().mockResolvedValue(undefined)
  keepUnsavedInbound.mockReset().mockResolvedValue(true)
  maybeAutoReply.mockReset().mockResolvedValue({ handled: false })
  applyWhatsappConsentKeyword.mockReset().mockResolvedValue({ applied: true })
  handleFlowCompletion.mockReset()
  sendFlowSubmissionReply.mockReset().mockResolvedValue({ sent: true })
})
afterEach(() => { vi.restoreAllMocks() })

const EARLIER = '2026-12-01T09:00:00.000Z'
const answered = (extra = {}) => thread('conv-1', {
  last_message_at: EARLIER, last_message_direction: 'outbound', last_message_preview: 'See you at six',
  customer_waiting_since: null, staff_waiting_since: EARLIER, resolved_at: null, ...extra,
})
const waitingOnQuestion = () => thread('conv-1', {
  last_message_at: EARLIER, last_message_direction: 'inbound', last_message_preview: 'Can I bring a friend?',
  customer_waiting_since: EARLIER, staff_waiting_since: null, resolved_at: null,
})
const reaction = () => text({ type: 'reaction', text: undefined, reaction: { emoji: 'ok', message_id: 'wamid.out.1' } })
const openedChat = () => text({ type: 'request_welcome', text: undefined })
const flow = () => text({ type: 'interactive', text: undefined, interactive: { type: 'nfm_reply', nfm_reply: { response_json: '{}' } } })
const row = () => state.conversations[0]
const isoOf = (message) => new Date(Number(message.timestamp) * 1000).toISOString()

describe('POST /api/webhooks/whatsapp — what puts a thread in Needs reply (WAITFLAG.1)', () => {
  it('a typed message does, from its own time, and reopens a resolved thread', async () => {
    const message = text()
    await post(makeState({ conversations: [answered({ resolved_at: EARLIER })] }), [message])

    expect(row()).toMatchObject({
      last_message_direction: 'inbound', last_message_preview: 'hi', last_message_at: isoOf(message),
      customer_waiting_since: isoOf(message), staff_waiting_since: null, resolved_at: null,
    })
  })

  it('a reaction to our last message does not: the thread stays as it was, and only its time moves', async () => {
    const message = reaction()
    await post(makeState({ conversations: [answered()] }), [message])

    expect(inboundRows()).toHaveLength(1)
    expect(row()).toMatchObject({
      last_message_direction: 'outbound', last_message_preview: 'See you at six', last_message_at: isoOf(message),
      customer_waiting_since: null, staff_waiting_since: EARLIER, agent_followup_stage: 0,
    })
  })

  it('a reaction does not reopen a resolved thread', async () => {
    await post(makeState({ conversations: [answered({ resolved_at: EARLIER })] }), [reaction()])
    expect(row().resolved_at).toBe(EARLIER)
  })

  it('a reaction after an unanswered question leaves the customer waiting, from the question', async () => {
    await post(makeState({ conversations: [waitingOnQuestion()] }), [reaction()])

    expect(row()).toMatchObject({
      last_message_direction: 'inbound', last_message_preview: 'Can I bring a friend?', customer_waiting_since: EARLIER,
    })
  })

  it('an opened chat does not', async () => {
    await post(makeState({ conversations: [answered()] }), [openedChat()])
    expect(row()).toMatchObject({ last_message_direction: 'outbound', customer_waiting_since: null })
  })

  it('a booking Flow that was taken and acknowledged does not', async () => {
    handleFlowCompletion.mockResolvedValue({ handled: true, requestId: null })
    await post(makeState({ conversations: [answered()] }), [flow()])

    expect(sendFlowSubmissionReply).toHaveBeenCalledTimes(1)
    expect(row()).toMatchObject({ last_message_direction: 'outbound', last_message_preview: 'See you at six', customer_waiting_since: null })
  })

  it('a booking Flow whose acknowledgement did not go out does: the customer has heard nothing', async () => {
    handleFlowCompletion.mockResolvedValue({ handled: true, requestId: null })
    sendFlowSubmissionReply.mockResolvedValue({ sent: false, reason: 'window_closed' })
    await post(makeState({ conversations: [answered()] }), [flow()])

    expect(row().last_message_direction).toBe('inbound')
    expect(row().customer_waiting_since).toEqual(expect.any(String))
  })

  it('a booking Flow that could not be taken does', async () => {
    handleFlowCompletion.mockResolvedValue({ handled: false })
    await post(makeState({ conversations: [answered()] }), [flow()])
    expect(row().last_message_direction).toBe('inbound')
  })

  it('a STOP that was applied does not', async () => {
    pickInboundContact.mockReturnValue({ id: 'c-1', location_id: STILL })
    parseConsentKeyword.mockReturnValue('stop')
    await post(makeState({ conversations: [answered()] }), [text({ text: { body: 'STOP' } })])

    expect(applyWhatsappConsentKeyword).toHaveBeenCalledTimes(1)
    expect(row()).toMatchObject({ last_message_direction: 'outbound', last_message_preview: 'See you at six', customer_waiting_since: null })
  })

  it('a STOP that could NOT be applied does after all: a person has to see it', async () => {
    pickInboundContact.mockReturnValue({ id: 'c-1', location_id: STILL })
    parseConsentKeyword.mockReturnValue('stop')
    applyWhatsappConsentKeyword.mockResolvedValue({ applied: false, reason: 'no_suppression_signal_landed' })
    const message = text({ text: { body: 'STOP' } })
    await post(makeState({ conversations: [answered()] }), [message])

    expect(row()).toMatchObject({
      last_message_direction: 'inbound', last_message_preview: 'STOP', customer_waiting_since: isoOf(message), resolved_at: null,
    })
  })

  it('a STOP from a sender with no contact is an ordinary message', async () => {
    parseConsentKeyword.mockReturnValue('stop')
    await post(makeState({ conversations: [answered()] }), [text({ text: { body: 'STOP' } })])

    expect(applyWhatsappConsentKeyword).not.toHaveBeenCalled()
    expect(row().last_message_direction).toBe('inbound')
  })

  it('a stamp left on a thread whose last message was ours is not inherited', async () => {
    const message = text()
    await post(makeState({ conversations: [answered({ customer_waiting_since: EARLIER })] }), [message])
    expect(row().customer_waiting_since).toBe(isoOf(message))
  })

  it('a second unanswered message keeps the first one\'s time', async () => {
    await post(makeState({ conversations: [waitingOnQuestion()] }), [text()])
    expect(row().customer_waiting_since).toBe(EARLIER)
  })

  it.each([['a reaction', reaction], ['an opened chat', openedChat]])('%s still raises the unread count', async (_label, make) => {
    await post(makeState({ conversations: [answered()] }), [make()])
    expect(db.rpc).toHaveBeenCalledWith('increment_whatsapp_conversation_unread', { p_conversation_id: 'conv-1' })
  })
})
