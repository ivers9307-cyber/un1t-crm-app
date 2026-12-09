// MIAFIRST.1 — the five-minute check for a customer message nobody dealt with.
//
// WHAT IT MUST DO:
//   - refuse without CRON_SECRET (nothing read, nothing stamped);
//   - on a quiet run, make one read and stamp;
//   - try a message again ONCE, having first written the mark that counts the
//     try, and with the stored message's own facts;
//   - tell staff when the second try left no record, or when the message is
//     too old for Mia, and record that it did so it tells them once;
//   - leave alone a thread whose turn may still be alive;
//   - never give Mia what the webhook kept from her: a thread still waiting on
//     the studio question, a booking Flow that was taken;
//   - answer 500 and not stamp when a read fails; count, not fail the run,
//     when one message cannot be marked.
// Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(async () => {}) }))
vi.mock('@/lib/whatsapp-inbound-answer', () => ({ answerSavedInbound: vi.fn(async () => {}) }))
vi.mock('@/lib/agent/auto-reply', () => ({ markUnansweredForStaff: vi.fn(async () => {}), STALE_CLAIM_MS: 90_000 }))

import { createServerClient } from '@/lib/supabase'
import { stampHeartbeat } from '@/lib/cron-heartbeat'
import { answerSavedInbound } from '@/lib/whatsapp-inbound-answer'
import { markUnansweredForStaff } from '@/lib/agent/auto-reply'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'
import { GET, MAX_RETRIES_PER_RUN } from './route.js'
import { FLOW_SUBMISSION_BODY } from '@/lib/whatsapp-flow/booking-notice'

const NOW = Date.parse('2026-12-08T10:00:00Z')
const MIN = 60_000
const ago = (minutes) => new Date(NOW - minutes * MIN).toISOString()
const LOC = 'a0000000-0000-4000-8000-000000000001'
const conv = (n) => `c0000000-0000-4000-8000-00000000000${n}`

const req = (secret = 'shh') => new Request('https://x.test/api/cron/mia-unanswered', { headers: { authorization: `Bearer ${secret}` } })

const thread = (n, over = {}) => ({
  id: conv(n), location_id: LOC, contact_id: null, wa_phone: `35387000000${n}`, wa_bsuid: null,
  agent_processing_at: null, created_at: ago(600), ...over,
})
const inbound = (n, minutes, over = {}) => ({
  id: `d0000000-0000-4000-8000-0000000000${n}${String(minutes).padStart(2, '0').replace('.', '')}`,
  conversation_id: conv(n), location_id: LOC, direction: 'inbound', message_type: 'text', body: 'Is there a class tonight?',
  wa_message_id: `wamid.in.${n}.${minutes}`, created_at: ago(minutes), sent_at: ago(minutes), ...over,
})
const outbound = (n, minutes, over = {}) => ({
  id: `e0000000-0000-4000-8000-0000000000${n}${String(minutes).padStart(2, '0').replace('.', '')}`,
  conversation_id: conv(n), location_id: LOC, direction: 'outbound', message_type: 'text', body: 'x', source: 'agent',
  created_at: ago(minutes), ...over,
})
const decision = (n, minutes, over = {}) => ({
  id: `f0000000-0000-4000-8000-0000000000${n}${String(minutes).padStart(2, '0').replace('.', '')}`,
  conversation_id: conv(n), location_id: LOC, channel: 'whatsapp', decision: 'silent', reason: 'ok', meta: null,
  created_at: ago(minutes), ...over,
})

let db
function setup({ threads = [thread(1)], messages = [], decisions = [], errors } = {}) {
  db = createFakeDb({
    tables: { whatsapp_conversations: threads, whatsapp_messages: messages, agent_decisions: decisions },
    errors,
  })
  createServerClient.mockImplementation(() => db)
}
const run = async () => {
  const res = await GET(req())
  return { status: res.status, body: await res.json() }
}
const sweepRows = () => db.tables.agent_decisions.filter((d) => String(d.reason).startsWith('unanswered_'))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  process.env.CRON_SECRET = 'shh'
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('GET /api/cron/mia-unanswered', () => {
  it('refuses without the secret, reading nothing and stamping nothing', async () => {
    setup({ messages: [inbound(1, 6)] })
    const res = await GET(req('wrong'))
    expect(res.status).toBe(401)
    expect(db.calls).toEqual([])
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a quiet run is one read, and stamps', async () => {
    setup({ messages: [inbound(1, 2), outbound(1, 1)] })
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body).toEqual({ success: true, data: { checked: 1, retried: 0, alerted: 0, held: 0, failed: 0 } })
    expect(db.calls).toHaveLength(1)
    expect(db.calls[0]).toMatchObject({ table: 'whatsapp_messages', op: 'select' })
    expect(stampHeartbeat).toHaveBeenCalledWith('mia-unanswered', { checked: 1, retried: 0, alerted: 0, held: 0, failed: 0 })
  })

  it('reads the last half hour and nothing older', async () => {
    setup({ messages: [inbound(1, 45)] })
    const { body } = await run()
    expect(body.data.checked).toBe(0)
    expect(answerSavedInbound).not.toHaveBeenCalled()
  })

  it('a message with a finished turn behind it is left alone', async () => {
    setup({ messages: [inbound(1, 6), outbound(1, 5.5)], decisions: [decision(1, 5.5, { decision: 'reply' })] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 0, alerted: 0 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(sweepRows()).toEqual([])
  })

  it('tries an unanswered message again with its own stored facts, the mark written first', async () => {
    setup({ threads: [thread(1, { contact_id: 'b0000000-0000-4000-8000-000000000001' })], messages: [inbound(1, 6)] })
    let marksWhenTried = null
    answerSavedInbound.mockImplementationOnce(async () => { marksWhenTried = sweepRows().length })

    const { status, body } = await run()

    expect(status).toBe(200)
    expect(body.data).toMatchObject({ checked: 1, retried: 1, alerted: 0, held: 0, failed: 0 })
    expect(marksWhenTried).toBe(1)
    expect(sweepRows()).toEqual([expect.objectContaining({
      conversation_id: conv(1), location_id: LOC, contact_id: 'b0000000-0000-4000-8000-000000000001',
      channel: 'whatsapp', decision: 'silent', reason: 'unanswered_retry', meta: { message_id: 'wamid.in.1.6' },
    })])
    expect(answerSavedInbound).toHaveBeenCalledTimes(1)
    expect(answerSavedInbound).toHaveBeenCalledWith(db, {
      conversationId: conv(1), locationId: LOC, replyTo: '353870000001',
      contactId: 'b0000000-0000-4000-8000-000000000001',
      messageType: 'text', body: 'Is there a class tonight?', waMessageId: 'wamid.in.1.6', voiceNote: null,
    })
    expect(markUnansweredForStaff).not.toHaveBeenCalled()
  })

  it('answers at the studio the thread is in now, and to a hidden number by its user id', async () => {
    const moved = 'a0000000-0000-4000-8000-000000000002'
    setup({ threads: [thread(1, { location_id: moved, wa_phone: null, wa_bsuid: 'IE.1234' })], messages: [inbound(1, 6)] })
    await run()
    expect(answerSavedInbound).toHaveBeenCalledWith(db, expect.objectContaining({ locationId: moved, replyTo: 'IE.1234' }))
  })

  it('hands a voice note over with its transcript as stored', async () => {
    setup({ messages: [inbound(1, 6, { message_type: 'audio', body: null, transcript: 'Can I move my class?', transcript_status: 'ok' })] })
    await run()
    expect(answerSavedInbound).toHaveBeenCalledWith(db, expect.objectContaining({
      messageType: 'audio', voiceNote: { status: 'ok', transcript: 'Can I move my class?' },
    }))
  })

  it('does not try twice: while the second try is inside its time it waits', async () => {
    setup({ messages: [inbound(1, 9)], decisions: [decision(1, 3, { reason: 'unanswered_retry' })] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 0, alerted: 0, held: 0 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(markUnansweredForStaff).not.toHaveBeenCalled()
  })

  it('tells staff, once, when the second try left no record', async () => {
    setup({ messages: [inbound(1, 11)], decisions: [decision(1, 5, { reason: 'unanswered_retry' })] })

    const first = await run()
    expect(first.body.data).toMatchObject({ retried: 0, alerted: 1 })
    expect(markUnansweredForStaff).toHaveBeenCalledTimes(1)
    expect(markUnansweredForStaff).toHaveBeenCalledWith(db, { conversationId: conv(1), locationId: LOC })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(sweepRows().map((d) => d.reason).sort()).toEqual(['unanswered_alert', 'unanswered_retry'])

    const second = await run()
    expect(second.body.data).toMatchObject({ retried: 0, alerted: 0 })
    expect(markUnansweredForStaff).toHaveBeenCalledTimes(1)
  })

  it('a message too old for Mia goes to staff without a try', async () => {
    setup({ messages: [inbound(1, 20)] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 0, alerted: 1 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(sweepRows().map((d) => d.reason)).toEqual(['unanswered_alert'])
  })

  // MIAGAPS.1 — the alert is a handoff the code made, so it carries a fixed
  // category like every other; the retry mark is not a handoff and has none.
  it('the alert record carries the handoff category; the retry mark does not', async () => {
    setup({ messages: [inbound(1, 20)] })
    await run()
    const alert = sweepRows().find((d) => d.reason === 'unanswered_alert')
    expect(alert.meta).toMatchObject({ handoff_category: 'system' })

    setup({ messages: [inbound(1, 6)] })
    await run()
    const retry = sweepRows().find((d) => d.reason === 'unanswered_retry')
    expect(retry.meta).toEqual({ message_id: 'wamid.in.1.6' })
  })

  it('leaves a thread alone while a turn may still hold it', async () => {
    setup({ threads: [thread(1, { agent_processing_at: ago(1) })], messages: [inbound(1, 6)] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 0, alerted: 0, held: 1 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(sweepRows()).toEqual([])
  })

  // WASTUDIOPICK.1 — while a new sender has not answered "which studio?", the
  // webhook keeps Mia quiet and the thread may be at the wrong studio. The
  // check must not undo that: no try, and no alert for a question that is
  // still open (the picker ends it itself after a second non-answer).
  it.each([[6], [20]])('leaves a thread alone while the studio question is still open (message %i minutes old)', async (minutes) => {
    setup({ threads: [thread(1, { studio_resolution: { status: 'asked', at: ago(minutes) } })], messages: [inbound(1, minutes)] })
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body.data).toMatchObject({ retried: 0, alerted: 0, failed: 0 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(markUnansweredForStaff).not.toHaveBeenCalled()
    expect(sweepRows()).toEqual([])
  })

  it('a thread whose studio was decided is checked as usual', async () => {
    setup({ threads: [thread(1, { studio_resolution: { status: 'resolved', via: 'picker', at: ago(30) } })], messages: [inbound(1, 6)] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 1 })
  })

  it('never hands Mia a booking Flow the webhook kept from her', async () => {
    setup({ messages: [inbound(1, 6, { message_type: 'interactive', body: FLOW_SUBMISSION_BODY })] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 0, alerted: 0 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
  })

  it('a claim left behind by a dead turn does not hold the thread', async () => {
    setup({ threads: [thread(1, { agent_processing_at: ago(5) })], messages: [inbound(1, 6)] })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 1 })
  })

  it('starts a bounded number of tries in one run and holds the rest', async () => {
    const many = MAX_RETRIES_PER_RUN + 2
    setup({
      threads: Array.from({ length: many }, (_, i) => thread(i + 1)),
      messages: Array.from({ length: many }, (_, i) => inbound(i + 1, 6)),
    })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: MAX_RETRIES_PER_RUN, held: 2 })
    expect(answerSavedInbound).toHaveBeenCalledTimes(MAX_RETRIES_PER_RUN)
    expect(sweepRows()).toHaveLength(MAX_RETRIES_PER_RUN)
  })

  it('starts no new try once the run is two minutes old', async () => {
    setup({ threads: [thread(1), thread(2)], messages: [inbound(1, 7), inbound(2, 6)] })
    answerSavedInbound.mockImplementationOnce(async () => { vi.setSystemTime(NOW + 130_000) })
    const { body } = await run()
    expect(body.data).toMatchObject({ retried: 1, held: 1 })
  })

  it('a try that throws is not a failed run; the next run finds no record and tells staff', async () => {
    setup({ messages: [inbound(1, 6)] })
    answerSavedInbound.mockRejectedValueOnce(new Error('boom'))
    const first = await run()
    expect(first.status).toBe(200)
    expect(first.body.data).toMatchObject({ retried: 1 })

    vi.setSystemTime(NOW + 5 * MIN)
    const second = await run()
    expect(second.body.data).toMatchObject({ retried: 0, alerted: 1 })
  })

  it('makes no try when the mark cannot be written, and still stamps', async () => {
    setup({ messages: [inbound(1, 6)], errors: { agent_decisions: { insert: { message: 'boom' } } } })
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body.data).toMatchObject({ retried: 0, failed: 1 })
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('tells staff again next run when the record of the alert was not written', async () => {
    setup({ messages: [inbound(1, 20)], errors: { agent_decisions: { insert: { message: 'boom' } } } })
    const { body } = await run()
    expect(markUnansweredForStaff).toHaveBeenCalledTimes(1)
    expect(body.data).toMatchObject({ alerted: 0, failed: 1 })
  })

  it.each([
    ['the inbound read', { whatsapp_messages: { select: ({ filters }) => (filters.some((f) => f.column === 'direction' && f.value === 'inbound') ? { message: 'secret detail' } : null) } }],
    ['the outbound read', { whatsapp_messages: { select: ({ filters }) => (filters.some((f) => f.column === 'direction' && f.value === 'outbound') ? { message: 'secret detail' } : null) } }],
    ['the decision read', { agent_decisions: { select: { message: 'secret detail' } } }],
    ['the conversation read', { whatsapp_conversations: { select: { message: 'secret detail' } } }],
  ])('%s failing answers 500 with a fixed line and does not stamp', async (_what, errors) => {
    setup({ messages: [inbound(1, 6)], errors })
    const { status, body } = await run()
    expect(status).toBe(500)
    expect(body.success).toBe(false)
    expect(JSON.stringify(body)).not.toContain('secret detail')
    expect(answerSavedInbound).not.toHaveBeenCalled()
    expect(markUnansweredForStaff).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a message with no conversation row is counted, not thrown', async () => {
    setup({ threads: [], messages: [inbound(1, 6)] })
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body.data).toMatchObject({ retried: 0, failed: 1 })
  })
})
