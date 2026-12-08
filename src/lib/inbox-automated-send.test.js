// WAITFLAG.1 — an automated send never answers a waiting customer.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn() }))

import { stampAutomatedSend } from './inbox-automated-send'
import { logError } from '@/lib/log'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

const LOC = 'a0000000-0000-4000-8000-000000000001'
const ID = 'c0000000-0000-4000-8000-000000000001'
const NOW = '2026-12-08T10:00:00.000Z'
const EARLIER = '2026-12-08T09:00:00.000Z'

const thread = (over = {}) => ({
  id: ID, location_id: LOC, wa_phone: '353870000001',
  last_message_at: EARLIER, last_message_direction: 'outbound', last_message_preview: 'See you at six',
  customer_waiting_since: null, ...over,
})
const dbWith = (row, errors) => createFakeDb({ tables: { whatsapp_conversations: [row] }, errors })
const rowOf = (db) => db.tables.whatsapp_conversations[0]

beforeEach(() => { vi.clearAllMocks() })

describe('stampAutomatedSend', () => {
  it('shows as the last message of a thread nobody is waiting in', async () => {
    const db = dbWith(thread())
    const out = await stampAutomatedSend(db, { conversationId: ID, text: 'You have been unsubscribed.', nowIso: NOW })

    expect(out).toEqual({ stamped: true })
    expect(rowOf(db)).toMatchObject({
      last_message_at: NOW, last_message_direction: 'outbound', last_message_preview: 'You have been unsubscribed.',
    })
  })

  it('shows on a thread nobody has written in yet', async () => {
    const db = dbWith(thread({ last_message_at: null, last_message_direction: null, last_message_preview: null }))
    const out = await stampAutomatedSend(db, { conversationId: ID, text: 'Hi, welcome.', nowIso: NOW })

    expect(out).toEqual({ stamped: true })
    expect(rowOf(db).last_message_direction).toBe('outbound')
  })

  it('leaves a waiting customer exactly where they are', async () => {
    const waiting = thread({ last_message_direction: 'inbound', last_message_preview: 'Can I bring a friend?', customer_waiting_since: EARLIER })
    const db = dbWith(waiting)
    const out = await stampAutomatedSend(db, { conversationId: ID, text: 'You are booked in.', nowIso: NOW })

    expect(out).toEqual({ stamped: false, reason: 'customer_waiting' })
    expect(rowOf(db)).toMatchObject({
      last_message_at: EARLIER, last_message_direction: 'inbound', last_message_preview: 'Can I bring a friend?',
      customer_waiting_since: EARLIER,
    })
  })

  it('never clears a wait, even on a thread it does stamp', async () => {
    const db = dbWith(thread({ customer_waiting_since: EARLIER }))
    await stampAutomatedSend(db, { conversationId: ID, text: 'x', nowIso: NOW })
    expect(rowOf(db).customer_waiting_since).toBe(EARLIER)
  })

  it('cuts the preview to 100 characters', async () => {
    const db = dbWith(thread())
    await stampAutomatedSend(db, { conversationId: ID, text: 'a'.repeat(250), nowIso: NOW })
    expect(rowOf(db).last_message_preview).toHaveLength(100)
  })

  it('a failed write is logged and reported, never thrown', async () => {
    const db = dbWith(thread(), { whatsapp_conversations: { update: { message: 'boom' } } })
    const out = await stampAutomatedSend(db, { conversationId: ID, text: 'x', nowIso: NOW })

    expect(out).toEqual({ stamped: false, reason: 'write_failed' })
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('does nothing without a conversation', async () => {
    const db = dbWith(thread())
    expect(await stampAutomatedSend(db, { text: 'x' })).toEqual({ stamped: false, reason: 'no_conversation' })
    expect(db.calls.filter((c) => c.table === 'whatsapp_conversations')).toEqual([])
  })
})
