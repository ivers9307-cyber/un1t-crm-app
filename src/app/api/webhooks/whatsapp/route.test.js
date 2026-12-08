// SAAS-2 — inbound tenant-routing contract for the WhatsApp webhook.
//
// Every 'messages' change (inbound messages AND status updates) must
// resolve its metadata phone_number_id to an active whatsapp_numbers row
// before ANY write: unroutable traffic (unknown id, missing id, env-only
// match, resolver failure) is DROPPED with a structured console.error and
// the webhook still 200s (Meta auto-disables hooks on non-2xx). The
// pre-SAAS-2 first-location fallback routed foreign traffic — and the
// contact + Mia reply it spawned — into an arbitrary tenant.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/whatsapp', () => ({
  refreshWindow: vi.fn(),
  parseConsentKeyword: vi.fn(() => null),
  pickInboundContact: vi.fn(() => null),
  markUndeliverableIfPermanent: vi.fn(),
}))
vi.mock('@/lib/whatsapp-consent', () => ({ applyWhatsappConsentKeyword: vi.fn(), applyMetaUserPreference: vi.fn() }))
vi.mock('@/lib/whatsapp-flow/completion.js', () => ({ handleFlowCompletion: vi.fn() }))
// Keep the REAL classifyInboundOwner — the route + classifier pair is the
// contract under test. Only the DB lookup is mocked.
vi.mock('@/lib/whatsapp-config', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveWhatsAppNumberByPhoneNumberId: vi.fn(),
  // WANUMBERLESS.1 — the contact's own studio's number; null = no number there.
  getLocationWhatsAppNumberConfig: vi.fn(async () => null),
}))
vi.mock('@/lib/webhook-auth', () => ({ verifyMetaSignature: vi.fn(() => ({ ok: true })), safeEqual: vi.fn(() => true) }))
vi.mock('@/lib/push', () => ({ sendPush: vi.fn(), sendPushToRolesAtLocation: vi.fn() }))
vi.mock('@/lib/schemas', () => ({ MANAGER_ROLES: ['owner', 'manager', 'head_coach'] }))
vi.mock('@/lib/webhook-events', () => ({
  recordWebhookEvent: vi.fn(async () => ({ seen: false })),
  WEBHOOK_PROVIDERS: { WHATSAPP: 'whatsapp' },
}))
vi.mock('@/lib/agent/auto-reply', () => ({ maybeAutoReply: vi.fn(async () => ({ handled: false })) }))
// MIAKEEP.1 — a message that could not be saved is parked for replay (its own
// test: route.unsaved.test.js). Parked successfully here, so Meta still gets 200.
vi.mock('@/lib/whatsapp-inbound-keep', async (importOriginal) => ({
  ...(await importOriginal()),
  keepUnsavedInbound: vi.fn(async () => true),
}))
vi.mock('@/lib/agent/welcome-greeting', () => ({ maybeSendWelcomeGreeting: vi.fn() }))
vi.mock('@/lib/whatsapp-template-events', () => ({ applyTemplateEvent: vi.fn(async () => ({ template: null, notify: null })) }))
// NOTE (WA-COEX.7): this EMPTY set is why the unreachable account_update branch went
// unnoticed — with the real set the field is claimed by the number-event branch. Tests
// that need the real dispatch use vi.importActual (route.account-update.test.js).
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

import { POST } from './route'
import { createServerClient } from '@/lib/supabase'
import { resolveWhatsAppNumberByPhoneNumberId } from '@/lib/whatsapp-config'
import { maybeAutoReply } from '@/lib/agent/auto-reply'
import { keepUnsavedInbound } from '@/lib/whatsapp-inbound-keep'
import { parseConsentKeyword, pickInboundContact } from '@/lib/whatsapp'
import { applyWhatsappConsentKeyword } from '@/lib/whatsapp-consent'
import { ingestCoexistenceMessage, syncContactMatchOnly } from '@/lib/whatsapp-coexistence-ingest'
import { parseSyncContacts } from '@/lib/whatsapp-coexistence'

// Recording fake supabase client: chainable builder, thenable (matches
// supabase-js), with per-table response handlers. Every terminal call is
// recorded so tests can assert "zero writes" for dropped traffic.
function makeDb(handlers = {}) {
  const calls = []
  const from = vi.fn((table) => {
    const ops = []
    const finish = (terminal) => {
      calls.push({ table, ops, terminal })
      const h = handlers[table]
      return (typeof h === 'function' ? h(ops, terminal) : h) || { data: null, error: null }
    }
    const b = {}
    for (const m of ['select', 'eq', 'neq', 'or', 'is', 'in', 'order', 'limit', 'insert', 'update', 'upsert', 'delete']) {
      b[m] = (...args) => { ops.push([m, ...args]); return b }
    }
    b.single = async () => finish('single')
    b.maybeSingle = async () => finish('maybeSingle')
    b.then = (onFulfilled, onRejected) => Promise.resolve(finish('await')).then(onFulfilled, onRejected)
    return b
  })
  const db = { from, rpc: vi.fn(async () => ({ data: null, error: null })), calls }
  db.writes = () => calls.filter((c) => c.ops.some(([m]) => ['insert', 'update', 'upsert', 'delete'].includes(m)))
  return db
}

const REGISTERED_PNI = '1233588839827698'
// The resolver's config shape for an active whatsapp_numbers row.
// WAORGNUMBER.1 — the resolver's config names the number's home studio (classifyInboundOwner routes on it).
const STILLORGAN = { source: 'db', id: 'wn-1', locationId: 'loc-still', homeLocationId: 'loc-still', phoneNumberId: REGISTERED_PNI, token: 'tok' }

function reqFor(body) {
  return { text: async () => JSON.stringify(body), headers: { get: () => 'sha256=sig' } }
}

function envelope(value, field = 'messages') {
  return { entry: [{ changes: [{ field, value }] }] }
}

function inboundText(pniOrNull) {
  return envelope({
    metadata: pniOrNull ? { phone_number_id: pniOrNull } : {},
    contacts: [{ wa_id: '353871234567', profile: { name: 'Test Sender' } }],
    messages: [{ id: 'wamid.test1', from: '353871234567', timestamp: '1770000000', type: 'text', text: { body: 'hi' } }],
  })
}

function inboundTextBody(text) {
  return envelope({
    metadata: { phone_number_id: REGISTERED_PNI },
    contacts: [{ wa_id: '353871234567', profile: { name: 'Test Sender' } }],
    messages: [{ id: 'wamid.kw1', from: '353871234567', timestamp: '1770000000', type: 'text', text: { body: text } }],
  })
}

function inboundMessageBody(message) {
  return envelope({
    metadata: { phone_number_id: REGISTERED_PNI },
    contacts: [{ wa_id: '353871234567', profile: { name: 'Test Sender' } }],
    messages: [{ id: 'wamid.kw2', from: '353871234567', timestamp: '1770000000', ...message }],
  })
}

function statusUpdate(pniOrNull) {
  return envelope({
    metadata: pniOrNull ? { phone_number_id: pniOrNull } : {},
    statuses: [{ id: 'wamid.out1', status: 'delivered', timestamp: '1770000000' }],
  })
}

let errSpy
let db

beforeEach(() => {
  vi.clearAllMocks()
  process.env.WHATSAPP_APP_SECRET = 'secret'
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  db = makeDb({
    contacts: { data: [], error: null },
    whatsapp_conversations: (ops, terminal) => {
      if (ops.some(([m]) => m === 'insert')) return { data: { id: 'conv-1' }, error: null }
      if (terminal === 'single') return { data: null, error: null }
      return { data: null, error: null }
    },
    whatsapp_messages: (ops) => {
      if (ops.some(([m]) => m === 'insert')) return { data: { id: 'msg-row-1' }, error: null }
      return { data: null, error: null }
    },
  })
  createServerClient.mockReturnValue(db)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('W0.2 — the sender phone matches contacts inside the receiving organisation only', () => {
  it('the contacts lookup is fenced to [receiving, sibling] alongside the phone match', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    // The real siblingLocationIds runs against the fake: the receiving row,
    // then its organisation's other locations.
    db = makeDb({
      locations: (ops, terminal) => terminal === 'maybeSingle'
        ? { data: { id: 'loc-still', organization_id: 'org-un1t' }, error: null }
        : { data: [{ id: 'loc-hatch' }], error: null },
      contacts: { data: [], error: null },
      whatsapp_conversations: (ops, terminal) => {
        if (ops.some(([m]) => m === 'insert')) return { data: { id: 'conv-1' }, error: null }
        return { data: null, error: null }
      },
      whatsapp_messages: (ops) => ops.some(([m]) => m === 'insert') ? { data: { id: 'msg-row-1' }, error: null } : { data: null, error: null },
    })
    createServerClient.mockReturnValue(db)

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    const lookup = db.calls.find((c) => c.table === 'contacts' && c.ops.some(([m]) => m === 'or'))
    expect(lookup).toBeTruthy()
    expect(lookup.ops).toContainEqual(['in', 'location_id', ['loc-still', 'loc-hatch']])
  })

  it('a contact-sync event passes the receiving location to the match-only sync', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    parseSyncContacts.mockReturnValueOnce([{ phone: '353871234567' }])
    const res = await POST(reqFor(envelope({ metadata: { phone_number_id: REGISTERED_PNI }, contacts: [{ wa_id: '353871234567' }] }, 'smb_app_state_sync')))
    expect(res.status).toBe(200)
    expect(syncContactMatchOnly).toHaveBeenCalledWith(db, expect.objectContaining({ locationId: 'loc-still' }))
  })
})

describe('POST /api/webhooks/whatsapp — inbound message routing', () => {
  it('routes a message for a registered number to the owning location (unchanged live path)', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    const convInsert = db.calls.find((c) => c.table === 'whatsapp_conversations' && c.ops.some(([m]) => m === 'insert'))
    expect(convInsert).toBeTruthy()
    expect(convInsert.ops.find(([m]) => m === 'insert')[1]).toMatchObject({ location_id: 'loc-still' })

    const msgInsert = db.calls.find((c) => c.table === 'whatsapp_messages' && c.ops.some(([m]) => m === 'insert'))
    expect(msgInsert).toBeTruthy()
    expect(msgInsert.ops.find(([m]) => m === 'insert')[1]).toMatchObject({ location_id: 'loc-still', direction: 'inbound' })

    expect(maybeAutoReply).toHaveBeenCalled()
  })

  it('drops a message for an unknown phone_number_id: 200, structured log, zero writes, no agent', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(null)

    const res = await POST(reqFor(inboundText('9999_UNKNOWN')))
    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)

    expect(db.writes()).toEqual([])
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('9999_UNKNOWN'))
  })

  it('drops a message with NO phone_number_id in metadata (no first-location fallback)', async () => {
    const res = await POST(reqFor(inboundText(null)))
    expect(res.status).toBe(200)

    expect(resolveWhatsAppNumberByPhoneNumberId).not.toHaveBeenCalled()
    expect(db.writes()).toEqual([])
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('(missing)'))
  })

  it('drops the message when the resolver fails (no first-location fallback), still 200', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockRejectedValue(new Error('whatsapp_numbers lookup failed: boom'))

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    expect(db.writes()).toEqual([])
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining(REGISTERED_PNI))
  })

  it('drops an env-only match — an env config carries no tenant to route into', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue({ source: 'env', phoneNumberId: 'env-pni', token: 't' })

    const res = await POST(reqFor(inboundText('env-pni')))
    expect(res.status).toBe(200)

    expect(db.writes()).toEqual([])
    expect(maybeAutoReply).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('env-pni'))
  })
})

// MIA-REVIEW.2 — the inbound-message insert is the agent's only source of
// truth for what it is answering. Both a duplicate delivery and a rejected
// insert must stop the turn (the webhook still 200s either way).
describe('POST /api/webhooks/whatsapp — inbound persistence guards', () => {
  it('skips a wamid already stored inbound (second dedup layer behind webhook_events)', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    const dupDb = makeDb({
      contacts: { data: [], error: null },
      whatsapp_conversations: (ops, terminal) => {
        if (ops.some(([m]) => m === 'insert')) return { data: { id: 'conv-1' }, error: null }
        if (terminal === 'single') return { data: null, error: null }
        return { data: null, error: null }
      },
      // The pre-insert lookup finds the message from Meta's first delivery.
      whatsapp_messages: (ops) => {
        if (ops.some(([m]) => m === 'insert')) return { data: { id: 'msg-row-1' }, error: null }
        return { data: { id: 'msg-row-1' }, error: null }
      },
    })
    createServerClient.mockReturnValue(dupDb)

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    expect(dupDb.calls.find((c) => c.table === 'whatsapp_messages' && c.ops.some(([m]) => m === 'insert'))).toBeFalsy()
    expect(maybeAutoReply).not.toHaveBeenCalled()
  })

  it('does not run the agent when the inbound insert failed (no answering history it cannot see)', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    const failDb = makeDb({
      contacts: { data: [], error: null },
      whatsapp_conversations: (ops, terminal) => {
        if (ops.some(([m]) => m === 'insert')) return { data: { id: 'conv-1' }, error: null }
        if (terminal === 'single') return { data: null, error: null }
        return { data: null, error: null }
      },
      whatsapp_messages: (ops) => {
        if (ops.some(([m]) => m === 'insert')) return { data: null, error: { message: 'violates check constraint' } }
        return { data: null, error: null }
      },
    })
    createServerClient.mockReturnValue(failDb)

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    expect(maybeAutoReply).not.toHaveBeenCalled()
    // MIAKEEP.1 — and the message is parked, with the database's reason.
    expect(keepUnsavedInbound).toHaveBeenCalledWith(failDb, expect.objectContaining({
      reason: 'insert_failed: violates check constraint',
    }))
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('inbound message insert failed'),
      expect.anything(), expect.anything(),
    )
  })
})

// WABUTTONTAP.1 — a quick-reply tap on a TEMPLATE arrives as type 'button'
// ({ button: { text, payload } }). It fell to default as "[button message]",
// so the Meta-ad welcome's "consultation vs first class" tap reached Mia as an
// unreadable type and got the holding message instead of a booking.
function inboundMessage(message) {
  return envelope({
    metadata: { phone_number_id: REGISTERED_PNI },
    contacts: [{ wa_id: '353871234567', profile: { name: 'Test Sender' } }],
    messages: [{ id: 'wamid.tap1', from: '353871234567', timestamp: '1770000000', ...message }],
  })
}

function insertedMessage() {
  const call = db.calls.find((c) => c.table === 'whatsapp_messages' && c.ops.some(([m]) => m === 'insert'))
  return call?.ops.find(([m]) => m === 'insert')[1]
}

describe('POST /api/webhooks/whatsapp — button taps', () => {
  beforeEach(() => resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN))

  it('stores a template quick-reply tap as what was tapped and hands it to Mia as a button reply', async () => {
    const res = await POST(reqFor(inboundMessage({
      type: 'button',
      context: { from: '353000000000', id: 'wamid.template1' },
      button: { text: 'Book a consultation', payload: 'Book a consultation' },
    })))
    expect(res.status).toBe(200)

    expect(insertedMessage()).toMatchObject({ message_type: 'button', body: 'Book a consultation', direction: 'inbound' })
    expect(maybeAutoReply).toHaveBeenCalledWith(db, expect.objectContaining({ messageType: 'button', body: 'Book a consultation' }))
    const stamp = db.calls.find((c) => c.table === 'whatsapp_conversations' && c.ops.some(([m, u]) => m === 'update' && u?.last_message_preview))
    expect(stamp.ops.find(([m]) => m === 'update')[1].last_message_preview).toBe('Book a consultation')
  })

  it('keeps a custom template payload in the body (no column holds it)', async () => {
    await POST(reqFor(inboundMessage({ type: 'button', button: { text: 'First class', payload: 'WELCOME_FIRST_CLASS' } })))
    expect(insertedMessage()).toMatchObject({ message_type: 'button', body: 'First class (button payload: WELCOME_FIRST_CLASS)' })
  })

  it('never stores the "[button message]" placeholder', async () => {
    await POST(reqFor(inboundMessage({ type: 'button', button: { payload: 'WELCOME_CONSULT' } })))
    expect(insertedMessage().body).toBe('WELCOME_CONSULT')
  })

  it("keeps an interactive reply's id when it is not one of Mia's opt_<n>", async () => {
    await POST(reqFor(inboundMessage({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'slot_42', title: 'Sat 9am' } } })))
    expect(insertedMessage()).toMatchObject({ message_type: 'interactive', body: 'Sat 9am (option id: slot_42)' })
  })

  it("an interactive tap on Mia's own options still stores just the title", async () => {
    await POST(reqFor(inboundMessage({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'opt_1', title: '8am' } } })))
    expect(insertedMessage()).toMatchObject({ message_type: 'interactive', body: '8am' })
    expect(maybeAutoReply).toHaveBeenCalledWith(db, expect.objectContaining({ messageType: 'interactive', body: '8am' }))
  })
})

describe('POST /api/webhooks/whatsapp — status updates', () => {
  it('still applies a status update for a registered number (unchanged live path)', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)

    const res = await POST(reqFor(statusUpdate(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    const msgUpdate = db.calls.find((c) => c.table === 'whatsapp_messages' && c.ops.some(([m]) => m === 'update'))
    expect(msgUpdate).toBeTruthy()
    expect(msgUpdate.ops.find(([m]) => m === 'update')[1]).toMatchObject({ status: 'delivered' })
  })

  it('ignores + logs a status update for an unknown phone_number_id, still 200', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(null)

    const res = await POST(reqFor(statusUpdate('9999_UNKNOWN')))
    expect(res.status).toBe(200)

    expect(db.writes()).toEqual([])
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('9999_UNKNOWN'))
  })
})

describe('POST /api/webhooks/whatsapp — coexistence events', () => {
  it('drops a coexistence event for an unknown phone_number_id', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(null)

    const res = await POST(reqFor(envelope({ metadata: { phone_number_id: '9999_UNKNOWN' } }, 'smb_message_echoes')))
    expect(res.status).toBe(200)

    expect(db.writes()).toEqual([])
    expect(ingestCoexistenceMessage).not.toHaveBeenCalled()
    expect(syncContactMatchOnly).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('9999_UNKNOWN'))
  })
})

// STOPWORDS.1 — only UNSUBSCRIBE / STOP (/STOP ALL / STOPALL) opt a member out.
// An exact "cancel" is usually about a booking or a membership: it must write
// no consent change and flow on to the normal inbound path (Mia or staff).
// Uses the REAL parser so the route + keyword list pair is what is tested.
describe('POST /api/webhooks/whatsapp — consent keywords', () => {
  const CONSENT_TABLES = ['contact_preferences', 'contact_location_preferences', 'consent_log']

  beforeEach(async () => {
    const actual = await vi.importActual('@/lib/whatsapp')
    parseConsentKeyword.mockImplementation(actual.parseConsentKeyword)
    pickInboundContact.mockReturnValue({ id: 'contact-1', location_id: 'loc-still' })
    applyWhatsappConsentKeyword.mockResolvedValue({ applied: true })
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
  })

  afterEach(() => {
    // clearAllMocks keeps implementations; put the module defaults back.
    parseConsentKeyword.mockImplementation(() => null)
    pickInboundContact.mockImplementation(() => null)
  })

  it.each(['cancel', ' CANCEL ', 'end', 'quit'])('an exact %j is NOT an opt-out and reaches the normal inbound path', async (text) => {
    const res = await POST(reqFor(inboundTextBody(text)))
    expect(res.status).toBe(200)

    expect(applyWhatsappConsentKeyword).not.toHaveBeenCalled()
    expect(db.writes().filter((c) => CONSENT_TABLES.includes(c.table))).toEqual([])
    // The wa_phone backfill and the undeliverable→active reset on contacts are
    // normal inbound handling; an opt-out flip is what must not happen.
    const consentFlips = db.writes().filter((c) => c.table === 'contacts' && c.ops.some(([m, v]) =>
      m === 'update' && v && (v.wa_status === 'opted_out' || 'whatsapp_marketing' in v)))
    expect(consentFlips).toEqual([])
    expect(maybeAutoReply).toHaveBeenCalledWith(db, expect.objectContaining({ body: text, contactId: 'contact-1', messageType: 'text' }))
  })

  // WASTOP.1 — edge punctuation and emoji no longer hide the keyword.
  it.each(['Stop.', 'STOP!', 'stop 🙏', '  Unsubscribe? '])('%j opts the member out', async (text) => {
    await POST(reqFor(inboundTextBody(text)))
    expect(applyWhatsappConsentKeyword).toHaveBeenCalledWith(expect.objectContaining({ keyword: 'stop' }))
  })

  it.each(['stop please', 'stop the classes'])('%j is more than the keyword and is not an opt-out', async (text) => {
    await POST(reqFor(inboundTextBody(text)))
    expect(applyWhatsappConsentKeyword).not.toHaveBeenCalled()
  })

  // WASTOP.1 — a TAPPED Stop is an opt-out too. It used to be read only off
  // type 'text', so a quick-reply or list tap reached Mia and nobody was
  // unsubscribed (audit 2026-11-15, item 7).
  it.each([
    ['a template quick-reply button', { type: 'button', button: { text: 'Stop', payload: 'STOP_MARKETING' } }],
    ['a button with only a payload', { type: 'button', button: { payload: 'stop' } }],
    ['a session button reply', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'opt_2', title: 'Unsubscribe' } } }],
    ['a list reply', { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x', title: 'STOP' } } }],
  ])('%s saying stop opts the member out', async (_label, message) => {
    const res = await POST(reqFor(inboundMessageBody(message)))
    expect(res.status).toBe(200)
    expect(applyWhatsappConsentKeyword).toHaveBeenCalledWith(expect.objectContaining({ keyword: 'stop', contact: expect.objectContaining({ id: 'contact-1' }) }))
  })

  it('a button tap that is not a keyword is not an opt-out', async () => {
    await POST(reqFor(inboundMessageBody({ type: 'button', button: { text: 'Book a consultation', payload: 'consult' } })))
    expect(applyWhatsappConsentKeyword).not.toHaveBeenCalled()
  })

  it.each(['unsubscribe', 'STOP'])('an exact %j still opts the member out', async (text) => {
    const res = await POST(reqFor(inboundTextBody(text)))
    expect(res.status).toBe(200)

    expect(applyWhatsappConsentKeyword).toHaveBeenCalledWith(expect.objectContaining({ keyword: 'stop', contact: expect.objectContaining({ id: 'contact-1' }) }))
  })
})

// INBOXFOLLOW.1 — an inbound message stamps the follow-up queue columns.
describe('POST /api/webhooks/whatsapp — inbox follow-up stamps', () => {
  const THREAD_WAITING = '2026-11-24T09:00:00.000Z'

  function stampDb(readResult) {
    return makeDb({
      contacts: { data: [], error: null },
      whatsapp_conversations: (ops, terminal) => {
        if (ops.some(([m]) => m === 'insert')) return { data: { id: 'conv-1' }, error: null }
        // WAITFLAG.1 — the read also takes last_message_direction.
        if (terminal === 'maybeSingle' && ops.some(([m, c]) => m === 'select' && String(c).startsWith('customer_waiting_since'))) return readResult
        return { data: null, error: null }
      },
      whatsapp_messages: (ops) => {
        if (ops.some(([m]) => m === 'insert')) return { data: { id: 'msg-row-1' }, error: null }
        return { data: null, error: null }
      },
    })
  }

  function inboundStamp(d) {
    const call = d.calls.find((c) => c.table === 'whatsapp_conversations'
      && c.ops.some(([m]) => m === 'update') && c.ops.some(([m, v]) => m === 'update' && v?.last_message_direction === 'inbound'))
    return call?.ops.find(([m]) => m === 'update')[1]
  }

  it('a snoozed thread that receives an inbound message is un-snoozed, staff wait cleared, customer wait set, resolved_at null', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    // The thread is snoozed as the message lands: the stamp must clear it.
    const d = stampDb({
      data: { customer_waiting_since: null, snoozed_until: '2099-01-01T09:00:00.000Z', snoozed_by: 'user-1', snooze_note: 'ring back Friday' },
      error: null,
    })
    createServerClient.mockReturnValue(d)

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)

    const stamp = inboundStamp(d)
    expect(stamp).toMatchObject({
      resolved_at: null,
      snoozed_until: null, snoozed_by: null, snooze_note: null,
      staff_waiting_since: null, staff_nudged_at: null, staff_nudge_outcome: null,
    })
    // the wait starts at the message's own time (timestamp 1770000000), not at webhook time
    expect(stamp.customer_waiting_since).toBe(new Date(1770000000 * 1000).toISOString())
  })

  it('keeps the thread\'s existing customer_waiting_since while the customer is still waiting', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    const d = stampDb({ data: { customer_waiting_since: THREAD_WAITING, last_message_direction: 'inbound' }, error: null })
    createServerClient.mockReturnValue(d)

    await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(inboundStamp(d).customer_waiting_since).toBe(THREAD_WAITING)
  })

  it('a failed read of customer_waiting_since is logged and the rest of the stamp is still written', async () => {
    resolveWhatsAppNumberByPhoneNumberId.mockResolvedValue(STILLORGAN)
    const d = stampDb({ data: null, error: { message: 'read boom' } })
    createServerClient.mockReturnValue(d)

    const res = await POST(reqFor(inboundText(REGISTERED_PNI)))
    expect(res.status).toBe(200)
    const stamp = inboundStamp(d)
    expect(stamp.resolved_at).toBeNull()
    expect(typeof stamp.customer_waiting_since).toBe('string')
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('customer_waiting_since read failed'), 'read boom')
  })
})
