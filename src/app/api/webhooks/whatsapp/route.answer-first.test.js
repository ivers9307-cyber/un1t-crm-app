// MIAFIRST.1 — Meta is answered before the message is.
// The webhook used to run Mia's whole turn inside the request: Meta waited on
// a model for up to minutes and resent deliveries it took for dropped. Now the
// handler saves each message, the route answers 200, and the answering (Mia's
// turn, the staff push) runs from after(). A message whose row was not written
// is still answered inline, and so is a replay.
// The harness is route.unsaved.test.js's, with after() captured. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
// The deferral itself is under test: after() is captured, and run by hand.
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal()), after: vi.fn() }))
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
import { after } from 'next/server'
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
  after.mockReset()
})
afterEach(() => { vi.restoreAllMocks() })

const runDeferred = async () => {
  for (const [task] of after.mock.calls) await task()
}

describe('POST /api/webhooks/whatsapp — Meta is answered before the message is (MIAFIRST.1)', () => {
  it('answers 200 with the message saved and nothing yet answered', async () => {
    const res = await post(makeState(), [text()])

    expect(res.status).toBe(200)
    expect(inboundRows()).toHaveLength(1)
    expect(after).toHaveBeenCalledTimes(1)
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(sendPushToRolesAtLocation).not.toHaveBeenCalled()
    expect(sendPush).not.toHaveBeenCalled()
  })

  it('the deferred work hands the saved message to Mia with its own facts', async () => {
    await post(makeState(), [text({ id: 'wamid.in.first', text: { body: 'Is there a class tonight?' } })])
    await runDeferred()

    expect(maybeAutoReply).toHaveBeenCalledTimes(1)
    expect(maybeAutoReply).toHaveBeenCalledWith(db, expect.objectContaining({
      conversationId: state.conversations[0].id,
      locationId: STILL,
      senderPhone: PHONE,
      messageType: 'text',
      body: 'Is there a class tonight?',
      waMessageId: 'wamid.in.first',
    }))
  })

  it('two messages in one delivery are both saved first, then answered in the order they arrived', async () => {
    const res = await post(makeState(), [text({ id: 'wamid.in.one' }), text({ id: 'wamid.in.two' })])

    expect(res.status).toBe(200)
    expect(inboundRows()).toHaveLength(2)
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(after).toHaveBeenCalledTimes(1)

    await runDeferred()
    expect(maybeAutoReply.mock.calls.map(([, ctx]) => ctx.waMessageId)).toEqual(['wamid.in.one', 'wamid.in.two'])
  })

  it('one answer that throws does not stop the next', async () => {
    maybeAutoReply.mockReset()
      .mockImplementationOnce(() => { throw new Error('boom') })
      .mockResolvedValue({ handled: false })
    await post(makeState(), [text({ id: 'wamid.in.one' }), text({ id: 'wamid.in.two' })])
    await runDeferred()

    expect(maybeAutoReply).toHaveBeenCalledTimes(2)
  })

  it('a message whose row was not written is not deferred: it is parked, and Mia is not run on it', async () => {
    const res = await post(makeState({ conversations: [thread('conv-1')], fail: { whatsapp_messages: 'insert refused' } }), [text()])

    expect(res.status).toBe(200)
    expect(keepUnsavedInbound).toHaveBeenCalledTimes(1)
    expect(after).not.toHaveBeenCalled()
    expect(maybeAutoReply).not.toHaveBeenCalled()
  })

  it('a delivery that saved nothing defers nothing', async () => {
    refreshWindow.mockRejectedValueOnce(new Error('boom'))
    await post(makeState(), [text()])

    expect(keepUnsavedInbound).toHaveBeenCalledTimes(1)
    expect(after).not.toHaveBeenCalled()
  })

  it('outside a request scope the answer runs before the route returns', async () => {
    after.mockImplementation(() => { throw new Error('`after` was called outside a request scope') })
    const res = await post(makeState(), [text()])

    expect(res.status).toBe(200)
    expect(maybeAutoReply).toHaveBeenCalledTimes(1)
  })

  it('a replay answers inline, with nothing deferred', async () => {
    withState(makeState())
    await replayWhatsappInbound(db, { message: text(), contacts: CONTACTS, locationId: STILL, numberId: NUM })

    expect(inboundRows()).toHaveLength(1)
    expect(maybeAutoReply).toHaveBeenCalledTimes(1)
    expect(after).not.toHaveBeenCalled()
  })
})
