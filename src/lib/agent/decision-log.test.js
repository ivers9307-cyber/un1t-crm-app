import { describe, it, expect, vi } from 'vitest'
import { recordAgentDecision, compactDecisionMeta } from './decision-log.js'

function mockDb() {
  const insert = vi.fn(async () => ({ error: null }))
  return { insert, db: { from: () => ({ insert }) } }
}

describe('recordAgentDecision', () => {
  it("normalises decision: only an actual 'reply' is 'reply', everything else 'silent'", async () => {
    const { db, insert } = mockDb()
    await recordAgentDecision(db, { channel: 'whatsapp', conversationId: 'c1', decision: 'reply', reason: 'ok' })
    expect(insert.mock.calls[0][0]).toMatchObject({ channel: 'whatsapp', conversation_id: 'c1', decision: 'reply', reason: 'ok' })

    const { db: db2, insert: insert2 } = mockDb()
    await recordAgentDecision(db2, { decision: 'handoff', reason: 'quiet_hours' })
    expect(insert2.mock.calls[0][0].decision).toBe('silent')
    await recordAgentDecision(db2, { decision: undefined, reason: 'disabled' })
    expect(insert2.mock.calls[1][0].decision).toBe('silent')
  })

  it('truncates a long reason and nulls a missing one', async () => {
    const { db, insert } = mockDb()
    await recordAgentDecision(db, { decision: 'silent', reason: 'x'.repeat(500) })
    expect(insert.mock.calls[0][0].reason.length).toBeLessThanOrEqual(100)
    await recordAgentDecision(db, { decision: 'silent' })
    expect(insert.mock.calls[1][0].reason).toBeNull()
  })

  it('never throws when the insert fails', async () => {
    const db = { from: () => ({ insert: vi.fn(async () => { throw new Error('db down') }) }) }
    await expect(recordAgentDecision(db, { decision: 'reply' })).resolves.toBeUndefined()
  })

  it('never throws on a malformed db', async () => {
    await expect(recordAgentDecision(null, { decision: 'reply' })).resolves.toBeUndefined()
  })

  it('writes meta when provided, null when omitted', async () => {
    const { db, insert } = mockDb()
    const meta = { tools: [{ name: 'verify_identity', input: '{}' }], stop_reason: 'end_turn' }
    await recordAgentDecision(db, { decision: 'reply', meta })
    expect(insert.mock.calls[0][0].meta).toEqual(meta)
    await recordAgentDecision(db, { decision: 'reply' })
    expect(insert.mock.calls[1][0].meta).toBeNull()
  })
})

// Mig 444 — the trace-to-meta compaction.
describe('compactDecisionMeta', () => {
  it('returns null for an empty or model-free trace', () => {
    expect(compactDecisionMeta()).toBeNull()
    expect(compactDecisionMeta({})).toBeNull()
    expect(compactDecisionMeta({ actingContactId: 'c1', tools: [], stopReason: null, iterations: 0 })).toBeNull()
  })

  it('MIAREVIEW.1: keeps how an action ended, one of the four words and nothing else', () => {
    const meta = compactDecisionMeta({ tools: [
      { name: 'book_class', input: { event_id: 'e1' }, outcome: 'queued' },
      { name: 'list_upcoming_classes', input: {} },
      { name: 'cancel_class_booking', input: {}, outcome: 'whatever the model wrote' },
      { name: 'request_pause', input: {}, outcome: 'done', intentId: 'int-1' },
    ] })
    expect(meta.tools).toEqual([
      { name: 'book_class', input: '{"event_id":"e1"}', outcome: 'queued' },
      { name: 'list_upcoming_classes', input: '{}' },
      { name: 'cancel_class_booking', input: '{}' },
      { name: 'request_pause', input: '{}', intent_id: 'int-1', outcome: 'done' },
    ])
  })

  it('stringifies tool inputs and records stop_reason + iterations', () => {
    const meta = compactDecisionMeta({
      tools: [{ name: 'book_class', input: { event_id: 'e1' } }],
      stopReason: 'end_turn',
      iterations: 2,
    })
    expect(meta).toEqual({
      tools: [{ name: 'book_class', input: '{"event_id":"e1"}' }],
      stop_reason: 'end_turn',
      iterations: 2,
    })
  })

  it('MIATRACE.1: keeps that a person\'s details were given, never the details', () => {
    const meta = compactDecisionMeta({
      tools: [
        { name: 'verify_identity', input: { email: 'ada@example.com', last_name: 'Lovelace' } },
        { name: 'request_pause', input: { start_date: '2026-12-10', reason: 'My knee is injured' } },
        { name: 'list_consultation_slots', input: { date: '2026-12-10' } },
      ],
    })
    expect(meta.tools.map((t) => t.input)).toEqual([
      '{"email":"[given]","last_name":"[given]"}',
      '{"start_date":"2026-12-10","reason":"[text, 18 chars]"}',
      '{"date":"2026-12-10"}',
    ])
    expect(JSON.stringify(meta)).not.toMatch(/ada@example|Lovelace|knee/)
  })

  it('clips oversized inputs and caps the tool list', () => {
    const big = { class_name: 'x'.repeat(1000) }
    const tools = Array.from({ length: 20 }, (_, i) => ({ name: `t${i}`, input: big }))
    const meta = compactDecisionMeta({ tools, stopReason: 'tool_use', iterations: 6 })
    expect(meta.tools).toHaveLength(12)
    expect(meta.tools[0].input.length).toBeLessThanOrEqual(201) // cap + ellipsis
    expect(meta.tools_truncated).toBe(20)
  })

  it('survives an unserialisable input', () => {
    // Under a field the trace keeps as it is (MIATRACE.1): a field it does
    // not know is replaced before it is ever serialised.
    const loop = {}
    loop.event_id = loop
    const meta = compactDecisionMeta({ tools: [{ name: 'book_class', input: loop }] })
    expect(meta.tools[0].input).toBe('{}')
  })

  // MIAHATCH.1 — which studios the turn resolved the person at.
  it('records member_studios as ids and flags only (no names, no contact or member ids)', () => {
    const meta = compactDecisionMeta({
      iterations: 1,
      memberStudios: [
        { locationId: 'loc-a', name: 'UN1T Stillorgan', providerKey: 'glofox', active: false, answerable: true, contactIds: ['c-1'], glofoxMemberId: 'gm-1' },
        { locationId: 'loc-b', name: 'UN1T Hatch Street', providerKey: 'un1t_online', active: true, answerable: false, contactIds: ['c-2'], un1tUserId: 'u-1' },
      ],
    })
    expect(meta.member_studios).toEqual([
      { location_id: 'loc-a', provider: 'glofox', active: false, answerable: true },
      { location_id: 'loc-b', provider: 'un1t_online', active: true, answerable: false },
    ])
    const raw = JSON.stringify(meta)
    for (const leak of ['Stillorgan', 'Hatch', 'c-1', 'c-2', 'gm-1', 'u-1']) expect(raw).not.toContain(leak)
  })

  it('omits member_studios when the turn did not resolve (absent or empty)', () => {
    expect(compactDecisionMeta({ iterations: 1 })).toEqual({ iterations: 1 })
    expect(compactDecisionMeta({ iterations: 1, memberStudios: [] })).toEqual({ iterations: 1 })
    expect(compactDecisionMeta({ memberStudios: null })).toBeNull()
  })

  it('caps member_studios', () => {
    const memberStudios = Array.from({ length: 20 }, (_, i) => ({ locationId: `l${i}`, providerKey: 'glofox', active: true, answerable: true }))
    expect(compactDecisionMeta({ memberStudios }).member_studios).toHaveLength(8)
  })

  // MIA-HYGIENE.4 — a model_error row used to carry meta: null, so the trace
  // said a turn failed but not how. Live example: the 2026-08-12 model_error
  // on WhatsApp, undiagnosable after the fact because the status code and
  // attempt count were only ever in a console line Vercel had since rotated.
  it('records the error kind, status and attempts', () => {
    const meta = compactDecisionMeta({
      error: { kind: 'api_error', status: 529, attempts: 3 },
      iterations: 1,
    })
    expect(meta).toEqual({
      error: { kind: 'api_error', status: 529, attempts: 3 },
      iterations: 1,
    })
  })

  it('clips a long exception message', () => {
    const meta = compactDecisionMeta({
      error: { kind: 'exception', message: 'y'.repeat(400) },
    })
    expect(meta.error.kind).toBe('exception')
    expect(meta.error.message.length).toBeLessThanOrEqual(161) // cap + ellipsis
  })

  it('omits the error key entirely when the turn did not fail', () => {
    const meta = compactDecisionMeta({ stopReason: 'end_turn', iterations: 1 })
    expect(meta).not.toHaveProperty('error')
  })

  it('records an error even when nothing else in the trace is worth keeping', () => {
    expect(compactDecisionMeta({ error: { kind: 'exception', message: 'boom' } }))
      .toEqual({ error: { kind: 'exception', message: 'boom' } })
  })
})

describe('compactDecisionMeta handoff_category (MIAGAPS.1)', () => {
  it('stores a category from the fixed list', () => {
    expect(compactDecisionMeta({ handoffCategory: 'knowledge_gap' })).toEqual({ handoff_category: 'knowledge_gap' })
  })
  it('stores nothing for a word outside the list, or none', () => {
    expect(compactDecisionMeta({ handoffCategory: 'made_up' })).toBeNull()
    expect(compactDecisionMeta({ handoffCategory: '' })).toBeNull()
    expect(compactDecisionMeta({})).toBeNull()
  })
  it('sits beside the rest of the trace', () => {
    const meta = compactDecisionMeta({ stopReason: 'end_turn', iterations: 1, handoffCategory: 'account' })
    expect(meta).toEqual({ stop_reason: 'end_turn', iterations: 1, handoff_category: 'account' })
  })
})

describe('compactDecisionMeta bookings_in_view (MIAVIEW.1)', () => {
  it('records that the list was shown, as a flag and nothing else', () => {
    expect(compactDecisionMeta({ bookingsInView: true })).toEqual({ bookings_in_view: true })
  })
  it('omits it otherwise', () => {
    expect(compactDecisionMeta({ bookingsInView: false })).toBeNull()
    expect(compactDecisionMeta({ bookingsInView: '{"bookings":[]}' })).toBeNull()
    expect(compactDecisionMeta({})).toBeNull()
  })
})

describe('compactDecisionMeta tool_block (MIAHATCH.2)', () => {
  it('records the block name the turn sent', () => {
    expect(compactDecisionMeta({ iterations: 1, toolBlock: 'un1t_read' })).toEqual({ iterations: 1, tool_block: 'un1t_read' })
    expect(compactDecisionMeta({ toolBlock: 'glofox' })).toEqual({ tool_block: 'glofox' })
  })
  it('omits it when the turn sent nothing', () => {
    expect(compactDecisionMeta({ iterations: 0 })).toBeNull()
    expect(compactDecisionMeta({ toolBlock: '' })).toBeNull()
    expect(compactDecisionMeta({ toolBlock: 7 })).toBeNull()
  })
})

describe('compactDecisionMeta intent_id (MIAHATCH.6)', () => {
  it('records a purchase tool\'s intent id on its own entry, and nothing on the others', () => {
    const meta = compactDecisionMeta({
      tools: [
        { name: 'list_purchase_options', input: {} },
        { name: 'send_purchase_link', input: { offer_id: 'o-1' }, intentId: '90000000-0000-4000-8000-000000000001' },
      ],
    })
    expect(meta.tools).toEqual([
      { name: 'list_purchase_options', input: '{}' },
      { name: 'send_purchase_link', input: '{"offer_id":"o-1"}', intent_id: '90000000-0000-4000-8000-000000000001' },
    ])
  })
  it('ignores a non-string or empty intent id', () => {
    const meta = compactDecisionMeta({ tools: [{ name: 'send_purchase_link', input: {}, intentId: 7 }, { name: 'x', input: {}, intentId: '' }] })
    expect(meta.tools.every((t) => !('intent_id' in t))).toBe(true)
  })
})
