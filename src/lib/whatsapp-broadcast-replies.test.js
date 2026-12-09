// WAREPLIES.1 — how many people wrote back to a broadcast, and how many
// opted out, counted from rows the app already keeps.
//
// The results panel said how far a broadcast got (sent, delivered, read,
// failed) and nothing about what people did next. These tests pin the two
// definitions down, because both are easy to get wrong:
//
//  - A member who got an invitation on Saturday and asked about a class on
//    Monday did not reply to the invitation. A reply is counted only while the
//    broadcast is still the last thing the studio sent that person.
//  - Someone who wrote "STOP" replied, but the operator wants them under
//    "Opted out", once, not under both.

import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  WA_REPLY_WINDOW_HOURS,
  WA_REPLY_COUNT_MAX_RECIPIENTS,
  WA_OPT_OUT_SOURCES,
  countBroadcastReplies,
  loadWhatsappBroadcastReplyCounts,
} from './whatsapp-broadcast-replies.js'

const HOUR = 60 * 60 * 1000
const WINDOW = WA_REPLY_WINDOW_HOURS * HOUR
const T0 = Date.parse('2026-11-29T10:00:00.000Z')
const at = (hours) => new Date(T0 + hours * HOUR).toISOString()

const BC = 'bc000000-0000-4000-8000-000000000001'
const LOC = '10c00000-0000-4000-8000-000000000001'
const OTHER_LOC = '10c00000-0000-4000-8000-000000000002'
const conv = (n) => `c0000000-0000-4000-8000-00000000000${n}`
const person = (n) => `a0000000-0000-4000-8000-00000000000${n}`

const send = (n, hours = 0) => ({ conversation_id: conv(n), contact_id: person(n), created_at: at(hours) })
const inbound = (n, hours, message_type = 'text') => ({ conversation_id: conv(n), direction: 'inbound', message_type, broadcast_id: null, created_at: at(hours) })
const outbound = (n, hours, broadcast_id = null) => ({ conversation_id: conv(n), direction: 'outbound', message_type: 'text', broadcast_id, created_at: at(hours) })
const consent = (n, hours, action = 'opt_out', location_id = LOC, source = 'whatsapp_keyword') => ({ contact_id: person(n), action, source, location_id, created_at: at(hours) })

const count = (over) => countBroadcastReplies({
  broadcastId: BC, locationId: LOC, windowMs: WINDOW, sends: [], messages: [], consentRows: [], ...over,
})

describe('countBroadcastReplies — what a reply is', () => {
  it('counts a person who wrote back inside the window', () => {
    expect(count({ sends: [send(1), send(2)], messages: [inbound(1, 2)] }))
      .toEqual({ measured: 2, replied: 1, optedOut: 0 })
  })

  it('counts a person once, however many messages they sent', () => {
    expect(count({ sends: [send(1)], messages: [inbound(1, 1), inbound(1, 1.1), inbound(1, 5)] }).replied).toBe(1)
  })

  it('does not count a message that arrived after the window closed', () => {
    expect(count({ sends: [send(1)], messages: [inbound(1, WA_REPLY_WINDOW_HOURS + 1)] }).replied).toBe(0)
  })

  it('does not count a message from before the broadcast reached them', () => {
    expect(count({ sends: [send(1, 5)], messages: [inbound(1, 4)] }).replied).toBe(0)
  })

  it('does not count a reply to something the studio sent in between', () => {
    // Broadcast, then a class reminder, then the member answers the reminder.
    expect(count({ sends: [send(1)], messages: [outbound(1, 20), inbound(1, 21)] }).replied).toBe(0)
  })

  it('still counts the reply when the studio answered it afterwards', () => {
    expect(count({ sends: [send(1)], messages: [inbound(1, 1), outbound(1, 1.01)] }).replied).toBe(1)
  })

  it('does not count a reaction, and looks past it for a real reply', () => {
    expect(count({ sends: [send(1)], messages: [inbound(1, 1, 'reaction')] }).replied).toBe(0)
    expect(count({ sends: [send(1)], messages: [inbound(1, 1, 'reaction'), inbound(1, 2)] }).replied).toBe(1)
  })

  it("looks past the broadcast's own second row for the same person", () => {
    // A parked send that was retried leaves two rows of the same broadcast.
    expect(count({ sends: [send(1), send(1, 30)], messages: [outbound(1, 30, BC), inbound(1, 31)] }))
      .toEqual({ measured: 1, replied: 1, optedOut: 0 })
  })

  it("never counts another person's message", () => {
    expect(count({ sends: [send(1)], messages: [inbound(2, 1)] }).replied).toBe(0)
  })

  it('measures from each person\'s own send, not from the first one (a drip)', () => {
    // Person 2 got theirs two days after person 1 and replied a day later.
    expect(count({ sends: [send(1), send(2, 48)], messages: [inbound(2, 72 + 20)] }).replied).toBe(1)
  })
})

describe('countBroadcastReplies — what an opt-out is', () => {
  it('counts an opt-out inside the window, and not as a reply as well', () => {
    expect(count({ sends: [send(1), send(2)], messages: [inbound(1, 1), inbound(2, 1)], consentRows: [consent(1, 1)] }))
      .toEqual({ measured: 2, replied: 1, optedOut: 1 })
  })

  it('counts an opt-out that came with no message row at all', () => {
    expect(count({ sends: [send(1)], consentRows: [consent(1, 3)] })).toEqual({ measured: 1, replied: 0, optedOut: 1 })
  })

  it('reads the older spelling of the action too', () => {
    expect(count({ sends: [send(1)], consentRows: [consent(1, 3, 'opted_out')] }).optedOut).toBe(1)
  })

  it('does not count an opt-out from before the send or after the window', () => {
    expect(count({ sends: [send(1, 5)], consentRows: [consent(1, 4), consent(1, 5 + WA_REPLY_WINDOW_HOURS + 1)] }).optedOut).toBe(0)
  })

  it('counts the three ways of opting out inside WhatsApp, and no other route', () => {
    expect([...WA_OPT_OUT_SOURCES].sort()).toEqual(['meta_user_preferences', 'whatsapp_keyword', 'whatsapp_message'])
    for (const source of WA_OPT_OUT_SOURCES) {
      expect(count({ sends: [send(1)], consentRows: [consent(1, 1, 'opt_out', null, source)] }).optedOut).toBe(1)
    }
  })

  it.each(['event_form', 'corp_promo', 'auto_classpass', 'one_click_unsubscribe', 'admin_panel', 'duplicate_propagation'])(
    'does not count a %s row: a form left unticked that week is not an answer to the broadcast', (source) => {
      expect(count({ sends: [send(1)], consentRows: [consent(1, 1, 'opt_out', LOC, source)] }).optedOut).toBe(0)
    })

  it('is not undone by an automatic opt-in from another route', () => {
    expect(count({ sends: [send(1)], consentRows: [consent(1, 1), consent(1, 2, 'opt_in', LOC, 'glofox_sync')] }).optedOut).toBe(1)
  })

  it('goes by the last change in the window: someone who came back is not opted out', () => {
    expect(count({ sends: [send(1)], messages: [inbound(1, 1)], consentRows: [consent(1, 1), consent(1, 2, 'opt_in')] }))
      .toEqual({ measured: 1, replied: 1, optedOut: 0 })
  })

  it("counts a change at this studio or one with no studio, never another studio's", () => {
    expect(count({ sends: [send(1)], consentRows: [consent(1, 1, 'opt_out', OTHER_LOC)] }).optedOut).toBe(0)
    expect(count({ sends: [send(1)], consentRows: [consent(1, 1, 'opt_out', null)] }).optedOut).toBe(1)
  })
})

describe('countBroadcastReplies — odd rows', () => {
  it('ignores a send row with no conversation, and counts nobody for no sends', () => {
    expect(count({ sends: [{ conversation_id: null, contact_id: person(1), created_at: at(0) }] }))
      .toEqual({ measured: 0, replied: 0, optedOut: 0 })
    expect(count({})).toEqual({ measured: 0, replied: 0, optedOut: 0 })
  })

  it('does not measure a send that failed: nothing reached them to answer', () => {
    expect(count({ sends: [{ ...send(1), status: 'failed' }, { ...send(2), status: 'delivered' }], messages: [inbound(1, 1), inbound(2, 1)] }))
      .toEqual({ measured: 1, replied: 1, optedOut: 0 })
  })

  it('does not look for an opt-out for a send with no contact', () => {
    expect(count({ sends: [{ conversation_id: conv(1), contact_id: null, created_at: at(0) }], consentRows: [consent(1, 1)] }).optedOut).toBe(0)
  })
})

// ── The loader, against a database ─────────────────────────────────────────

const msg = (id, row) => ({ id, location_id: LOC, ...row })
const sentRow = (id, n, hours = 0) => msg(id, { ...send(n, hours), direction: 'outbound', message_type: 'template', broadcast_id: BC })
const NOW_LATER = new Date(T0 + 30 * 24 * HOUR)

function seeded(extra = {}) {
  return createFakeDb({
    tables: {
      whatsapp_messages: [
        sentRow('m1', 1), sentRow('m2', 2), sentRow('m3', 3),
        msg('m4', inbound(1, 2)),                       // a reply
        msg('m5', inbound(2, 1)),                       // "STOP"
        msg('m6', { ...outbound(3, 20), source: 'api' }), msg('m7', inbound(3, 21)), // answered a reminder
        // Another broadcast's recipient, in a conversation this one never touched.
        msg('m8', { ...inbound(9, 1) }),
        ...(extra.messages || []),
      ],
      consent_log: [
        { id: 'k1', channel: 'whatsapp_marketing', ...consent(2, 1) },
        // Email consent for a recipient is not a WhatsApp opt-out.
        { id: 'k2', ...consent(1, 1), channel: 'email_marketing' },
        // Nor is an event form submitted that week with the box left unticked.
        { id: 'k3', channel: 'whatsapp_marketing', ...consent(3, 2, 'opt_out', LOC, 'event_form') },
        ...(extra.consent || []),
      ],
    },
  })
}

describe('loadWhatsappBroadcastReplyCounts', () => {
  it('counts replies and opt-outs for the broadcast it is given', async () => {
    const res = await loadWhatsappBroadcastReplyCounts(seeded(), { id: BC, location_id: LOC }, { now: NOW_LATER })
    expect(res).toEqual({
      ok: true, tooLarge: false, error: null,
      counts: { measured: 3, replied: 1, optedOut: 1, windowHours: WA_REPLY_WINDOW_HOURS, stillCounting: false },
    })
  })

  it('says the window is still open while the last person can still reply', async () => {
    const res = await loadWhatsappBroadcastReplyCounts(seeded(), { id: BC, location_id: LOC }, { now: new Date(T0 + 10 * HOUR) })
    expect(res.counts.stillCounting).toBe(true)
  })

  it('answers measured 0 for a broadcast with no message rows, and reads nothing else', async () => {
    const db = createFakeDb({ tables: { whatsapp_messages: [], consent_log: [] } })
    const res = await loadWhatsappBroadcastReplyCounts(db, { id: BC, location_id: LOC }, { now: NOW_LATER })
    expect(res.ok).toBe(true)
    expect(res.counts).toMatchObject({ measured: 0, replied: 0, optedOut: 0 })
    expect(db.calls.filter((c) => c.table === 'consent_log')).toHaveLength(0)
  })

  it('never selects a message body, a name or a number', async () => {
    const db = seeded()
    const selected = []
    const from = db.from.bind(db)
    db.from = (table) => {
      const query = from(table)
      const select = query.select.bind(query)
      query.select = (columns, ...rest) => { selected.push(String(columns)); return select(columns, ...rest) }
      return query
    }
    await loadWhatsappBroadcastReplyCounts(db, { id: BC, location_id: LOC }, { now: NOW_LATER })
    expect(selected.length).toBeGreaterThanOrEqual(3)
    expect(selected.join(' ')).not.toMatch(/\bbody\b|\bname\b|phone|transcript|template_variables|\*/)
  })

  it('answers "not counted", never a zero, when a read fails', async () => {
    const db = createFakeDb({
      tables: { whatsapp_messages: [sentRow('m1', 1)], consent_log: [] },
      errors: { consent_log: { select: { message: 'boom' } } },
    })
    const res = await loadWhatsappBroadcastReplyCounts(db, { id: BC, location_id: LOC }, { now: NOW_LATER })
    expect(res).toMatchObject({ ok: false, counts: null, tooLarge: false })
  })

  it('does not count a send larger than the ceiling, and says so', async () => {
    const many = Array.from({ length: 6 }, (_, i) => sentRow(`s${i}`, i + 1))
    const db = createFakeDb({ tables: { whatsapp_messages: many, consent_log: [] } })
    const res = await loadWhatsappBroadcastReplyCounts(db, { id: BC, location_id: LOC }, { now: NOW_LATER, maxRecipients: 5 })
    expect(res).toMatchObject({ ok: false, counts: null, tooLarge: true })
    expect(WA_REPLY_COUNT_MAX_RECIPIENTS).toBeGreaterThanOrEqual(3000)
  })

  it('answers "not counted" with no broadcast id', async () => {
    expect(await loadWhatsappBroadcastReplyCounts(seeded(), null)).toMatchObject({ ok: false, counts: null })
  })
})
