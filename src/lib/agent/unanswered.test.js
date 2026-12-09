// MIAFIRST.1 — the rule that finds a saved customer message nobody dealt with.
import { describe, it, expect } from 'vitest'
import {
  planUnanswered, UNANSWERED_MIN_AGE_MS, UNANSWERED_MAX_AGE_MS,
  UNANSWERED_RETRY_REASON, UNANSWERED_ALERT_REASON,
} from './unanswered'
import { FLOW_SUBMISSION_BODY, FLOW_UNPROCESSED_BODY } from '@/lib/whatsapp-flow/booking-notice'

const NOW = Date.parse('2026-12-08T10:00:00Z')
const MIN = 60_000
const ago = (minutes) => new Date(NOW - minutes * MIN).toISOString()

const inboundAt = (minutes, over = {}) => ({
  id: `m-${minutes}`, conversation_id: 'c1', created_at: ago(minutes), sent_at: ago(minutes), message_type: 'text', ...over,
})
const outboundAt = (minutes, over = {}) => ({ conversation_id: 'c1', created_at: ago(minutes), source: 'agent', ...over })
const decisionAt = (minutes, over = {}) => ({ conversation_id: 'c1', created_at: ago(minutes), reason: 'ok', meta: null, ...over })

const plan = (args) => planUnanswered({ nowMs: NOW, ...args })

describe('planUnanswered — a message with nothing after it', () => {
  it('is tried again once it is older than a turn can run', () => {
    const message = inboundAt(6)
    expect(plan({ inbound: [message] })).toEqual([{ conversationId: 'c1', message, action: 'retry' }])
  })

  it('is left alone while its own turn may still be running', () => {
    expect(plan({ inbound: [inboundAt(3)] })).toEqual([])
    expect(UNANSWERED_MIN_AGE_MS).toBe(4 * MIN)
  })

  it('is left alone once it is older than the check looks back', () => {
    expect(plan({ inbound: [inboundAt(31)] })).toEqual([])
    expect(UNANSWERED_MAX_AGE_MS).toBe(30 * MIN)
  })

  it('goes straight to staff when it is too old for Mia to answer', () => {
    const message = inboundAt(20)
    expect(plan({ inbound: [message] })).toEqual([{ conversationId: 'c1', message, action: 'alert' }])
  })

  it('needs a clock', () => {
    expect(planUnanswered({ inbound: [inboundAt(6)] })).toEqual([])
  })
})

describe('planUnanswered — what counts as dealt with', () => {
  it('a turn that finished after the message', () => {
    expect(plan({ inbound: [inboundAt(6)], decisions: [decisionAt(5.5)] })).toEqual([])
  })

  it('a turn that chose to stay silent (Mia switched off, quiet hours)', () => {
    expect(plan({ inbound: [inboundAt(6)], decisions: [decisionAt(5.9, { reason: 'disabled' })] })).toEqual([])
    expect(plan({ inbound: [inboundAt(6)], decisions: [decisionAt(5.9, { reason: 'quiet_hours' })] })).toEqual([])
  })

  it("a person, or any send that is not stamped as the agent's, writing after it", () => {
    expect(plan({ inbound: [inboundAt(6)], outbound: [outboundAt(5, { source: 'inbox' })] })).toEqual([])
    expect(plan({ inbound: [inboundAt(6)], outbound: [outboundAt(5, { source: null })] })).toEqual([])
  })

  it("not Mia's own message with no record behind it: her reply to an earlier message proves nothing", () => {
    const message = inboundAt(6)
    expect(plan({ inbound: [message], outbound: [outboundAt(5.5)] })).toEqual([{ conversationId: 'c1', message, action: 'retry' }])
  })

  it('not a record written before the message', () => {
    const message = inboundAt(6)
    expect(plan({ inbound: [message], decisions: [decisionAt(7)] })[0]?.action).toBe('retry')
  })

  it('not a record that says another turn had the thread', () => {
    const message = inboundAt(6)
    for (const reason of ['in_flight', 'claim_lost']) {
      expect(plan({ inbound: [message], decisions: [decisionAt(5.9, { reason })] })[0]?.action).toBe('retry')
    }
  })

  it('not a turn that read no further than an earlier message', () => {
    const message = inboundAt(6)
    const sawOnlyTheEarlierOne = decisionAt(5, { meta: { measure: { answered_through: ago(8) } } })
    expect(plan({ inbound: [inboundAt(8), message], decisions: [sawOnlyTheEarlierOne] }))
      .toEqual([{ conversationId: 'c1', message, action: 'retry' }])
  })

  it('a turn that read as far as the message', () => {
    const through = decisionAt(5, { meta: { measure: { answered_through: ago(6) } } })
    expect(plan({ inbound: [inboundAt(8), inboundAt(6)], decisions: [through] })).toEqual([])
  })

  it('a turn with no measure (it never called the model) is taken at its own time', () => {
    expect(plan({ inbound: [inboundAt(6)], decisions: [decisionAt(5, { reason: 'handed_off', meta: { tools: [] } })] })).toEqual([])
  })
})

describe('planUnanswered — one try, then a person', () => {
  it('waits while the second try is inside its time', () => {
    expect(plan({ inbound: [inboundAt(9)], decisions: [decisionAt(3, { reason: UNANSWERED_RETRY_REASON })] })).toEqual([])
  })

  it('tells staff when the second try left no record either', () => {
    const message = inboundAt(11)
    expect(plan({ inbound: [message], decisions: [decisionAt(5, { reason: UNANSWERED_RETRY_REASON })] }))
      .toEqual([{ conversationId: 'c1', message, action: 'alert' }])
  })

  it('is finished once the second try left its record', () => {
    const decisions = [decisionAt(5, { reason: UNANSWERED_RETRY_REASON }), decisionAt(4.5, { reason: 'ok' })]
    expect(plan({ inbound: [inboundAt(11)], decisions })).toEqual([])
  })

  it('tells staff once: the alert is itself a record', () => {
    const decisions = [decisionAt(10, { reason: UNANSWERED_RETRY_REASON }), decisionAt(5, { reason: UNANSWERED_ALERT_REASON })]
    expect(plan({ inbound: [inboundAt(16)], decisions })).toEqual([])
  })

  it('a try made for an earlier message does not use up this one', () => {
    const message = inboundAt(6)
    const decisions = [decisionAt(12, { reason: UNANSWERED_RETRY_REASON }), decisionAt(11, { reason: 'ok' })]
    expect(plan({ inbound: [inboundAt(18), message], decisions })[0]?.action).toBe('retry')
  })
})

describe('planUnanswered — which message stands for a conversation', () => {
  it('the newest one: an older one is answered by the same turn', () => {
    const newest = inboundAt(5)
    expect(plan({ inbound: [inboundAt(9), newest, inboundAt(7)] })).toEqual([{ conversationId: 'c1', message: newest, action: 'retry' }])
  })

  it('a newer message still inside its time holds the whole conversation back', () => {
    expect(plan({ inbound: [inboundAt(9), inboundAt(1)] })).toEqual([])
  })

  it('a reaction or an opened chat is never chased, and does not hide the message before it', () => {
    expect(plan({ inbound: [inboundAt(6, { message_type: 'reaction' })] })).toEqual([])
    expect(plan({ inbound: [inboundAt(6, { message_type: 'request_welcome' })] })).toEqual([])
    const message = inboundAt(8)
    expect(plan({ inbound: [message, inboundAt(1, { message_type: 'reaction' })] })[0]?.message).toBe(message)
  })

  // The webhook keeps a handled Flow submission from Mia (FLOWACK.1): it is
  // booked or queued and acknowledged by code. A retry must not hand it to her.
  it('a booking Flow that was taken is never chased, and does not hide the message before it', () => {
    const flow = { message_type: 'interactive', body: FLOW_SUBMISSION_BODY }
    expect(plan({ inbound: [inboundAt(6, flow)] })).toEqual([])
    const typed = inboundAt(8)
    expect(plan({ inbound: [typed, inboundAt(6, flow)] })).toEqual([{ conversationId: 'c1', message: typed, action: 'retry' }])
  })

  it('a booking Flow that could NOT be taken is chased: the webhook gives that one to Mia too', () => {
    const message = inboundAt(6, { message_type: 'interactive', body: FLOW_UNPROCESSED_BODY })
    expect(plan({ inbound: [message] })).toEqual([{ conversationId: 'c1', message, action: 'retry' }])
  })

  it('a tapped button or list choice is chased like a typed message', () => {
    const message = inboundAt(6, { message_type: 'interactive', body: 'Yes please' })
    expect(plan({ inbound: [message] })).toEqual([{ conversationId: 'c1', message, action: 'retry' }])
  })

  it('a picture or a voice note is chased like a typed message', () => {
    expect(plan({ inbound: [inboundAt(6, { message_type: 'image' })] })[0]?.action).toBe('retry')
    expect(plan({ inbound: [inboundAt(6, { message_type: 'audio' })] })[0]?.action).toBe('retry')
  })

  it('keeps conversations apart and lists the oldest first', () => {
    const a = inboundAt(6)
    const b = inboundAt(12, { id: 'm-b', conversation_id: 'c2' })
    const out = plan({
      inbound: [a, b, inboundAt(7, { conversation_id: 'c3' })],
      decisions: [decisionAt(6.5, { conversation_id: 'c3' }), decisionAt(5, { conversation_id: 'c2', reason: 'in_flight' })],
      outbound: [outboundAt(5, { conversation_id: 'c9', source: 'inbox' })],
    })
    expect(out.map((p) => [p.conversationId, p.action])).toEqual([['c2', 'retry'], ['c1', 'retry']])
  })

  it('skips rows it cannot place', () => {
    expect(plan({ inbound: [{ created_at: ago(6) }, { conversation_id: 'c1', created_at: 'not a date' }, null] })).toEqual([])
  })
})
