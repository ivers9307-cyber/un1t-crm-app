// MIAKEEP.1 — an inbound message the handler could not save is kept, not lost.
// Before this the webhook claimed the message's dedupe key, failed to save it,
// logged the failure and answered Meta 200: nothing resent it. Now the claim is
// released and the message is parked for replay (keepUnsavedInbound); if it
// cannot even be parked, Meta is asked to send the delivery again. The replay
// re-enters this module's own handler, saves a message once, and hands a
// message that is by then too old to a person instead of Mia.
// Same state-backed fake database as route.phoneless.test.js, with switches to
// fail a write. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/whatsapp', () => ({
  refreshWindow: vi.fn(),
  parseConsentKeyword: vi.fn(() => null),
  pickInboundContact: vi.fn(() => null),
  markUndeliverableIfPermanent: vi.fn(),
}))
vi.mock('@/lib/whatsapp-consent', () => ({ applyWhatsappConsentKeyword: vi.fn(async () => ({ applied: true })), applyMetaUserPreference: vi.fn() }))
vi.mock('@/lib/whatsapp-flow/completion.js', () => ({ handleFlowCompletion: vi.fn() }))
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
import { maybeAutoReply, markLateMessageForStaff } from '@/lib/agent/auto-reply'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'
import { keepUnsavedInbound, REPLAY_AGENT_MAX_AGE_MS } from '@/lib/whatsapp-inbound-keep'
import { fakeWhatsAppDb, link } from '@/lib/whatsapp-numbers-fake-db.test-helpers.js'

const { POST, replayWhatsappInbound } = route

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
})
afterEach(() => { vi.restoreAllMocks() })

describe('POST /api/webhooks/whatsapp — a message that could not be saved is kept (MIAKEEP.1)', () => {
  it('a saved message is not parked', async () => {
    const res = await post(makeState(), [text()])
    expect(res.status).toBe(200)
    expect(inboundRows()).toHaveLength(1)
    expect(keepUnsavedInbound).not.toHaveBeenCalled()
  })

  it('a handler that throws before saving parks the whole message, with its sender and studio', async () => {
    refreshWindow.mockRejectedValueOnce(new Error('boom'))
    const message = text()
    const res = await post(makeState(), [message])

    expect(res.status).toBe(200)
    expect(inboundRows()).toHaveLength(0)
    expect(keepUnsavedInbound).toHaveBeenCalledTimes(1)
    expect(keepUnsavedInbound).toHaveBeenCalledWith(db, {
      message, contacts: CONTACTS, locationId: STILL, numberId: NUM, reason: expect.stringContaining('boom'),
    })
  })

  it('a thread that could not be made parks the message', async () => {
    const message = text()
    const res = await post(makeState({ fail: { whatsapp_conversations: 'no thread' } }), [message])

    expect(res.status).toBe(200)
    expect(inboundRows()).toHaveLength(0)
    expect(keepUnsavedInbound).toHaveBeenCalledWith(db, expect.objectContaining({ message, reason: 'no_conversation' }))
  })

  it('a message row that could not be written parks the message, and Mia does not answer what was not saved', async () => {
    const message = text()
    const res = await post(makeState({ conversations: [thread('conv-1')], fail: { whatsapp_messages: 'disk full' } }), [message])

    expect(res.status).toBe(200)
    expect(inboundRows()).toHaveLength(0)
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(keepUnsavedInbound).toHaveBeenCalledWith(db, expect.objectContaining({
      message, locationId: STILL, reason: expect.stringMatching(/^insert_failed/),
    }))
  })

  it('asks Meta to send the delivery again when the message could not even be parked', async () => {
    keepUnsavedInbound.mockResolvedValue(false)
    refreshWindow.mockRejectedValueOnce(new Error('boom'))
    const res = await post(makeState(), [text({ text: { body: 'first' } }), text({ text: { body: 'second' } })])

    expect(res.status).toBe(500)
    // The rest of the delivery is still handled: a resend skips what was saved.
    expect(inboundRows()).toEqual([expect.objectContaining({ body: 'second' })])
  })

  it('a parking step that throws is treated as not parked', async () => {
    keepUnsavedInbound.mockRejectedValue(new Error('park broke'))
    refreshWindow.mockRejectedValueOnce(new Error('boom'))
    const res = await post(makeState(), [text()])
    expect(res.status).toBe(500)
  })

  it('gives the webhook a set time limit', () => {
    expect(route.maxDuration).toBe(300)
  })
})

describe('replayWhatsappInbound — a parked message is tried again (MIAKEEP.1)', () => {
  const payloadFor = (message) => ({ message, contacts: CONTACTS, locationId: STILL, numberId: NUM })

  it('saves the message and lets Mia answer while it is still fresh', async () => {
    withState(makeState())
    const out = await replayWhatsappInbound(db, payloadFor(text({ text: { body: 'parked' } })))

    expect(out).toEqual({ recorded: true })
    expect(inboundRows()).toEqual([expect.objectContaining({ body: 'parked', location_id: STILL })])
    expect(maybeAutoReply).toHaveBeenCalledTimes(1)
    expect(markLateMessageForStaff).not.toHaveBeenCalled()
  })

  it('a message already saved is not saved or answered a second time', async () => {
    const message = text()
    withState(makeState({
      conversations: [thread('conv-1')],
      messages: [{ id: 'm-1', conversation_id: 'conv-1', location_id: STILL, direction: 'inbound', wa_message_id: message.id, body: 'hi' }],
    }))
    const out = await replayWhatsappInbound(db, payloadFor(message))

    expect(out).toEqual({ recorded: true, result: 'already_saved' })
    expect(inboundRows()).toHaveLength(1)
    expect(maybeAutoReply).not.toHaveBeenCalled()
  })

  it('a message that is too old by now is saved and goes to a person, not to Mia', async () => {
    withState(makeState({ conversations: [thread('conv-1')] }))
    const out = await replayWhatsappInbound(db, payloadFor(text({ timestamp: sentAgo(REPLAY_AGENT_MAX_AGE_MS + 60_000) })))

    expect(out).toEqual({ recorded: true })
    expect(inboundRows()).toHaveLength(1)
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(markLateMessageForStaff).toHaveBeenCalledWith(db, { conversationId: 'conv-1', locationId: STILL })
    // One alert, not two: the hand-off alert stands in for the ordinary one.
    expect(sendPush).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
  })

  it('an old message arriving the ordinary way is still answered by Mia: the limit is for replays', async () => {
    await post(makeState({ conversations: [thread('conv-1')] }), [text({ timestamp: sentAgo(REPLAY_AGENT_MAX_AGE_MS + 60_000) })])
    expect(maybeAutoReply).toHaveBeenCalledTimes(1)
    expect(markLateMessageForStaff).not.toHaveBeenCalled()
  })

  it('throws when the message still cannot be saved, so the attempt is counted', async () => {
    withState(makeState({ conversations: [thread('conv-1')], fail: { whatsapp_messages: 'disk full' } }))
    await expect(replayWhatsappInbound(db, payloadFor(text()))).rejects.toThrow(/insert_failed/)
  })

  it('throws on a payload that names no message or no studio', async () => {
    withState(makeState())
    await expect(replayWhatsappInbound(db, { contacts: CONTACTS, locationId: STILL })).rejects.toThrow()
    await expect(replayWhatsappInbound(db, { message: text() })).rejects.toThrow()
  })
})
