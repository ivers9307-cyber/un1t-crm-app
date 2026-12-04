// MCPINBOX.1 — the three inbox tools, through the MCP door (runTool), over the
// schema-checked fake database.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }))
vi.mock('@/lib/mcp/log', () => ({ recordToolCall: vi.fn(async () => {}) }))
vi.mock('@/lib/inbox-followup-config', () => ({
  readInboxFollowupConfig: vi.fn(async () => ({ quietHours: 48, nudgeEnabled: false })),
}))

import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import listInboxConversations from './list-inbox-conversations.js'
import getInboxConversation from './get-inbox-conversation.js'
import getInboxCatchup from './get-inbox-catchup.js'
import { BRIDGED_TOOL_NAMES } from '@/lib/assistant/tool-bridge'
import { filterByQueue, queueCounts } from '@shared/inbox-queues'
import { classifySender, maskHandle } from '@/lib/inbox-for-agents'

const id = (n) => `0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d${String(n).padStart(4, '0')}`
const DUB = id(1)
const NOINBOX = id(2)
const OTHER = id(3)
const ME = id(10)
const COACH = id(11)
const CONTACT = id(20)
const WA1 = id(31) // customer wrote today, Mia answered, handoff requested
const WA2 = id(32) // BSUID only, customer wrote today
const WA3 = id(33) // broadcast only today
const WA4 = id(34) // staff replied yesterday, waiting on customer
const WA_OTHER = id(35) // another studio's thread
const IG1 = id(41)
const PHONE = '353871234567'
const CONTACT_PHONE = '353869998888'
const BSUID = 'IE.13491208655302741918'
const HANDLE = 'aoife_lifts'
const IGSID = '17841400000000000'
// 15 Jul 2031 12:00 UTC = 13:00 in Dublin.
const NOW_MS = Date.UTC(2031, 6, 15, 12, 0, 0)
const at = (h, m = 0, day = 15) => new Date(Date.UTC(2031, 6, day, h, m, 0)).toISOString()

function auth() {
  const loc = (lid, name) => ({ id: lid, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(NOINBOX, 'No Inbox'), loc(OTHER, 'Other')]
  const mk = (perms) => ({ role: 'manager', permissions: { mcp_access: true, ...perms } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager', [NOINBOX]: 'manager', [OTHER]: 'manager' },
        assignmentsByLocation: { [DUB]: mk({ whatsapp: true }), [NOINBOX]: mk({ whatsapp: false }), [OTHER]: mk({ whatsapp: true }) },
      },
      enabledOrgIds: ['org-1'],
      mcpAccessAnywhere: true,
    },
  }
}

const waConv = (over) => ({
  location_id: DUB, contact_id: null, wa_phone: null, wa_bsuid: null, wa_profile_name: null, window_expires_at: null,
  last_message_at: at(9), last_message_direction: 'inbound', last_message_preview: 'hi', unread_count: 0,
  assigned_to: null, agent_active: true, agent_paused_at: null, resolved_at: null, is_blocked: false,
  customer_waiting_since: null, staff_owned_since: null, staff_waiting_since: null, staff_nudged_at: null,
  staff_nudge_outcome: null, handoff_requested_at: null, snoozed_until: null, snooze_note: null, ...over,
})
const waMsg = (n, conversation_id, over) => ({
  id: id(500 + n), conversation_id, location_id: DUB, direction: 'inbound', message_type: 'text', body: 'hello',
  transcript: null, template_name: null, status: 'delivered', sent_by: null, broadcast_id: null, source: 'api',
  sent_at: null, created_at: at(9), media_url: 'https://media.test/secret.jpg', ...over,
})

function seed() {
  return createFakeDb({
    tables: {
      contacts: [{ id: CONTACT, location_id: DUB, name: 'Aoife Byrne', first_name: 'Aoife', wa_phone: CONTACT_PHONE, phone: '+353869998888', email: 'aoife@example.com' }],
      profiles: [{ id: COACH, full_name: 'Sam Coach' }, { id: ME, full_name: 'Pat' }],
      whatsapp_conversations: [
        waConv({ id: WA1, contact_id: CONTACT, wa_phone: PHONE, wa_profile_name: 'Aoife', last_message_at: at(10, 5),
          last_message_direction: 'outbound', handoff_requested_at: at(10, 5), unread_count: 3, assigned_to: COACH,
          window_expires_at: at(10, 0, 16), customer_waiting_since: at(10) }),
        waConv({ id: WA2, wa_bsuid: BSUID, wa_profile_name: '087 123 4567', last_message_at: at(11), customer_waiting_since: at(11) }),
        waConv({ id: WA3, wa_phone: '353850000001', wa_profile_name: 'Brian', last_message_at: at(8, 0, 10), last_message_direction: 'outbound' }),
        waConv({ id: WA4, wa_phone: '353850000002', wa_profile_name: 'Ciara', last_message_at: at(15, 0, 14),
          last_message_direction: 'outbound', agent_active: false, staff_owned_since: at(15, 0, 14), staff_waiting_since: at(15, 0, 14) }),
        waConv({ id: WA_OTHER, location_id: OTHER, wa_phone: '353850000003', wa_profile_name: 'Elsewhere' }),
      ],
      whatsapp_messages: [
        waMsg(1, WA1, { body: 'Can I freeze my membership?', created_at: at(10) }),
        waMsg(2, WA1, { direction: 'outbound', source: 'agent', body: 'I will ask the team.', created_at: at(10, 5) }),
        waMsg(3, WA1, { direction: 'outbound', body: 'Reminder: class tomorrow', template_name: 'class_reminder', created_at: at(7) }),
        waMsg(4, WA1, { body: 'late last night', created_at: at(22, 30, 14) }), // 23:30 Dublin on the 14th
        waMsg(5, WA2, { message_type: 'audio', body: null, transcript: 'Do you have parking?', created_at: at(11) }),
        waMsg(6, WA3, { direction: 'outbound', broadcast_id: id(900), body: 'Party invite', created_at: at(9) }),
        waMsg(7, WA4, { direction: 'outbound', sent_by: COACH, body: 'See you Thursday', created_at: at(15, 0, 14), status: 'failed' }),
        waMsg(8, WA_OTHER, { location_id: OTHER, body: 'other studio secret', created_at: at(9) }),
      ],
      instagram_conversations: [{
        id: IG1, location_id: DUB, contact_id: null, ig_user_id: IGSID, ig_username: HANDLE, customer_name: 'Aoife L',
        last_message_at: at(9, 30), last_message_direction: 'outbound', last_message_preview: 'thanks', unread_count: 0,
        assigned_to: null, agent_active: false, resolved_at: null, customer_waiting_since: null, staff_owned_since: at(9, 30),
        staff_waiting_since: at(9, 30), staff_nudged_at: null, staff_nudge_outcome: null, handoff_requested_at: null,
        snoozed_until: null, snooze_note: null,
      }],
      instagram_messages: [
        { id: id(601), conversation_id: IG1, location_id: DUB, direction: 'inbound', message_type: 'text', body: 'price?', status: null, source: null, sent_at: null, created_at: at(9, 20) },
        { id: id(602), conversation_id: IG1, location_id: DUB, direction: 'outbound', message_type: 'text', body: 'thanks', status: null, source: 'instagram_app', sent_at: null, created_at: at(9, 30) },
      ],
      agent_membership_requests: [
        { id: id(701), location_id: DUB, conversation_id: WA1, kind: 'pause', status: 'pending', details: {} },
        { id: id(702), location_id: DUB, conversation_id: WA1, kind: 'cancellation', status: 'declined', details: {} },
      ],
    },
  })
}

const run = (tool, input, db) => runTool(tool, input, auth(), { db, nowMs: NOW_MS })
const SECRETS = [PHONE, CONTACT_PHONE, '+353869998888', BSUID, HANDLE, IGSID, '353850000001', '353850000002', 'media.test', 'aoife@example.com']
function expectNoSecrets(data) {
  const json = JSON.stringify(data)
  for (const s of SECRETS) expect(json.includes(s), `leaked ${s}`).toBe(false)
}
const writes = (db) => db.calls.filter((c) => c.op && c.op !== 'select')

let db
beforeEach(() => { db = seed() })

describe('inbox tools (MCPINBOX.1)', () => {
  it('are registered, read-only and not bridged to the in-app assistant', () => {
    for (const tool of [listInboxConversations, getInboxConversation, getInboxCatchup]) {
      expect(TOOLS).toContain(tool)
      expect(tool.writes).toBe(false)
      expect(BRIDGED_TOOL_NAMES).not.toContain(tool.name)
    }
  })

  it('every inbox tool is refused without the web inbox permission at the studio', async () => {
    for (const [tool, input] of [[listInboxConversations, {}], [getInboxConversation, { conversation_id: WA1 }], [getInboxCatchup, {}]]) {
      expect(await run(tool, { ...input, studio_id: NOINBOX }, db)).toMatchObject({ ok: false, code: 'forbidden' })
    }
    expect(db.calls).toEqual([])
  })

  it('lists the studio\'s conversations with the screen\'s queue counts and no address in the clear', async () => {
    const r = await run(listInboxConversations, {}, db)
    expect(r.ok).toBe(true)
    const { counts, conversations, truncated, partial } = r.data
    expect(conversations.map((c) => c.id).sort()).toEqual([WA1, WA2, WA3, WA4, IG1].sort())
    expect(truncated).toBe(false)
    expect(partial).toEqual([])
    expectNoSecrets(r.data)

    const rows = [...db.tables.whatsapp_conversations.filter((c) => c.location_id === DUB).map((c) => ({ ...c, _ch: 'wa', pending_approval: c.id === WA1 })),
      ...db.tables.instagram_conversations.map((c) => ({ ...c, _ch: 'ig', pending_approval: false }))]
    expect(counts).toEqual(queueCounts(rows, NOW_MS, { quietHours: 48, nudgeEnabled: false }))

    const wa1 = conversations.find((c) => c.id === WA1)
    expect(wa1).toMatchObject({
      channel: 'whatsapp', customer: 'Aoife Byrne', contact_id: CONTACT, address: '•••• 8888', handled_by: 'unclaimed',
      assigned_to: 'Sam Coach', mia_asked_for_help_at: at(10, 5), pending_approvals: ['pause'], unread_count: 3,
      reply_window: 'open', blocked: false, resolved: false,
    })
    expect(wa1.queues).toEqual(expect.arrayContaining(['mia_help', 'pending_approval']))
    // A BSUID-only thread whose profile name is a phone number: nothing to show.
    expect(conversations.find((c) => c.id === WA2)).toMatchObject({ address: null, number_hidden: true, customer: null, reply_window: 'closed' })
    expect(conversations.find((c) => c.id === IG1)).toMatchObject({ channel: 'instagram', address: 'ao•••', customer: 'Aoife L', handled_by: 'person', reply_window: null })
  })

  it('filters by queue and channel with the shared queue rules, longest wait first for needs_reply', async () => {
    const needs = await run(listInboxConversations, { queue: 'needs_reply' }, db)
    const rows = db.tables.whatsapp_conversations.filter((c) => c.location_id === DUB).map((c) => ({ ...c, _ch: 'wa' }))
    const expected = filterByQueue(rows, 'needs_reply', NOW_MS, { quietHours: 48, nudgeEnabled: false }).map((c) => c.id)
    expect(needs.data.conversations.map((c) => c.id).sort()).toEqual(expected.sort())
    expect(needs.data.conversations[0].waiting_since).toBeTruthy()

    const fresh = seed()
    const ig = await run(listInboxConversations, { channel: 'instagram' }, fresh)
    expect(ig.data.conversations.map((c) => c.id)).toEqual([IG1])
    expect(ig.data.counts.all).toBe(1)
    expect(fresh.calls.some((c) => c.table === 'whatsapp_conversations')).toBe(false)
  })

  it('reads one thread in time order, marks who wrote each message and changes nothing', async () => {
    const r = await run(getInboxConversation, { conversation_id: WA1 }, db)
    expect(r.ok).toBe(true)
    expect(r.data.conversation.id).toBe(WA1)
    expect(r.data.messages.map((m) => [m.from, m.text])).toEqual([
      ['customer', 'late last night'],
      ['automated', 'Reminder: class tomorrow'],
      ['customer', 'Can I freeze my membership?'],
      ['mia', 'I will ask the team.'],
    ])
    expect(r.data.messages[1].template).toBe('class_reminder')
    expect(r.data.has_older).toBe(false)
    expectNoSecrets(r.data)
    expect(db.tables.whatsapp_conversations.find((c) => c.id === WA1).unread_count).toBe(3)
    expect(writes(db)).toEqual([])
  })

  it('names the staff member, flags a failed send and shows a voice note by its transcript', async () => {
    const staff = await run(getInboxConversation, { conversation_id: WA4 }, db)
    expect(staff.data.messages[0]).toMatchObject({ from: 'staff', staff_name: 'Sam Coach', failed: true })
    const voice = await run(getInboxConversation, { conversation_id: WA2 }, db)
    expect(voice.data.messages[0]).toMatchObject({ from: 'customer', type: 'audio', text: 'Do you have parking?', transcript: true })
    expectNoSecrets(voice.data)
    const ig = await run(getInboxConversation, { conversation_id: IG1 }, db)
    expect(ig.data.messages.map((m) => m.from)).toEqual(['customer', 'staff'])
    expectNoSecrets(ig.data)
  })

  it('pages back through an older thread with before', async () => {
    for (let i = 0; i < 60; i++) {
      db.tables.whatsapp_messages.push(waMsg(100 + i, WA4, { body: `m${i}`, created_at: at(0, i, 12) }))
    }
    const first = await run(getInboxConversation, { conversation_id: WA4 }, db)
    expect(first.data.messages).toHaveLength(50)
    expect(first.data.has_older).toBe(true)
    const older = await run(getInboxConversation, { conversation_id: WA4, before: first.data.older_before }, db)
    expect(older.data.messages).toHaveLength(11)
    expect(older.data.has_older).toBe(false)
    expect(older.data.messages.at(-1).text).toBe('m10')
  })

  it("answers the same not_found for another studio's conversation and a random id", async () => {
    const a = await run(getInboxConversation, { conversation_id: WA_OTHER }, db)
    const b = await run(getInboxConversation, { conversation_id: id(9999) }, db)
    expect(a).toEqual({ ok: false, code: 'not_found', message: 'Conversation not found.' })
    expect(b).toEqual(a)
    expect(db.calls.some((c) => c.table === 'whatsapp_messages')).toBe(false)
  })

  it('catches up on today: people only, on the studio\'s calendar day', async () => {
    const r = await run(getInboxCatchup, {}, db)
    expect(r.ok).toBe(true)
    const { period, totals, conversations, truncated, queues_now: queuesNow } = r.data
    expect(period).toEqual({ start: '2031-07-15', end: '2031-07-15', zone: 'Europe/Dublin' })
    // WA3 (broadcast only) and WA4 (yesterday) are out; newest activity first.
    expect(conversations.map((c) => c.id)).toEqual([WA2, WA1, IG1])
    expect(totals).toEqual({ conversations: 3, customer_messages: 3, mia_replies: 1, staff_replies: 1, automated_messages: 1, mia_asked_for_help: 1 })
    // 23:30 the evening before, Dublin time, is not today.
    const wa1 = conversations.find((c) => c.id === WA1)
    expect(wa1.messages.map((m) => m.text)).toEqual(['Reminder: class tomorrow', 'Can I freeze my membership?', 'I will ask the team.'])
    expect(truncated).toEqual([])
    expect(queuesNow.mia_help).toBe(1)
    expect(queuesNow.pending_approval).toBe(1)
    expectNoSecrets(r.data)
    expect(JSON.stringify(r.data)).not.toContain('other studio secret')
    expect(writes(db)).toEqual([])
  })

  it('covers a named range and refuses more than 7 days or a bad date', async () => {
    const two = await run(getInboxCatchup, { start: '2031-07-14', end: '2031-07-15' }, db)
    expect(two.data.conversations.map((c) => c.id)).toContain(WA4)
    expect(two.data.conversations.find((c) => c.id === WA1).messages[0].text).toBe('late last night')
    expect(await run(getInboxCatchup, { start: '2031-07-01', end: '2031-07-15' }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(getInboxCatchup, { start: '2031-02-30' }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(getInboxCatchup, { end: '2031-07-15' }, db)).toMatchObject({ ok: false, code: 'invalid_input' })
  })

  it('caps a busy thread and long text, and says so', async () => {
    for (let i = 0; i < 40; i++) {
      db.tables.whatsapp_messages.push(waMsg(200 + i, WA2, { body: i === 39 ? 'x'.repeat(1500) : `q${i}`, created_at: at(11, i + 1) }))
    }
    const r = await run(getInboxCatchup, { channel: 'whatsapp' }, db)
    const wa2 = r.data.conversations.find((c) => c.id === WA2)
    expect(wa2.messages).toHaveLength(30)
    expect(wa2.earlier_messages_not_shown).toBe(11)
    expect(wa2.messages.at(-1)).toMatchObject({ text_cut: true })
    expect(wa2.messages.at(-1).text).toHaveLength(1001)
    expect(r.data.truncated).toContain('messages_per_conversation')
    expect(r.data.conversations.some((c) => c.channel === 'instagram')).toBe(false)
  })

  it('still answers when the Approvals read fails, and names what is missing', async () => {
    const broken = createFakeDb({ tables: db.tables, errors: { agent_membership_requests: { select: { message: 'boom' } } } })
    const r = await run(listInboxConversations, {}, broken)
    expect(r.ok).toBe(true)
    expect(r.data.partial).toContain('pending_approvals')
    expect(r.data.conversations.find((c) => c.id === WA1).pending_approvals).toEqual([])
  })

  it('fails the call, never an empty inbox, when conversations cannot be read', async () => {
    const broken = createFakeDb({ tables: db.tables, errors: { whatsapp_conversations: { select: { message: 'boom' } } } })
    expect(await run(listInboxConversations, {}, broken)).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(await run(getInboxCatchup, {}, broken)).toMatchObject({ ok: false, code: 'tool_failed' })
  })

  it('classifies senders and masks handles', () => {
    expect(classifySender('wa', { direction: 'outbound', source: 'app_echo' })).toBe('staff')
    expect(classifySender('wa', { direction: 'outbound', source: 'api', sent_by: null })).toBe('automated')
    expect(classifySender('wa', { direction: 'outbound', source: 'api', broadcast_id: 'b' })).toBe('broadcast')
    expect(classifySender('ig', { direction: 'outbound', source: 'operator' })).toBe('staff')
    expect(classifySender('ig', { direction: 'outbound', source: 'agent' })).toBe('mia')
    expect(classifySender('ig', { direction: 'outbound', source: null })).toBe('automated')
    expect(maskHandle('@aoife_lifts')).toBe('ao•••')
    expect(maskHandle('a')).toBe('•••')
    expect(maskHandle('')).toBe(null)
  })
})
