import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db'
import {
  readCategorisedHandoffs, summariseHandoffs, handoffReadSince, countKnowledgeGapsByStudio, weeklyDigestBody,
  COULD_NOT_ANSWER_DAYS, COULD_NOT_ANSWER_MAX,
} from './could-not-answer'
import { HANDOFF_CATEGORIES } from './handoff-category'

// Made-up ids and reasons only.
const LOC_A = 'a0000000-0000-4000-8000-00000000000a'
const LOC_B = 'b0000000-0000-4000-8000-00000000000b'
const NOW = Date.parse('2026-12-14T09:00:00Z')
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString()

let n = 0
const row = (over = {}) => ({
  id: `d0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  location_id: LOC_A,
  channel: 'whatsapp',
  conversation_id: 'c0000000-0000-4000-8000-000000000001',
  decision: 'silent',
  reason: 'is there parking',
  created_at: daysAgo(1),
  meta: { handoff_category: 'knowledge_gap' },
  ...over,
})

describe('readCategorisedHandoffs', () => {
  it('returns one studio\'s categorised handoffs, newest first', async () => {
    const db = createFakeDb({ tables: { agent_decisions: [
      row({ reason: 'older', created_at: daysAgo(3) }),
      row({ reason: 'newer', created_at: daysAgo(1), meta: { handoff_category: 'account' } }),
      row({ reason: 'other studio', location_id: LOC_B }),
    ] } })
    const out = await readCategorisedHandoffs(db, { locationId: LOC_A, sinceIso: daysAgo(30) })
    expect(out.map((r) => r.reason)).toEqual(['newer', 'older'])
    expect(out[0]).toEqual({ category: 'account', reason: 'newer', channel: 'whatsapp', conversation_id: 'c0000000-0000-4000-8000-000000000001', created_at: daysAgo(1) })
  })

  it('leaves out rows with no category, an unknown one, a reply, and anything before the start', async () => {
    const db = createFakeDb({ tables: { agent_decisions: [
      row({ reason: 'kept' }),
      row({ reason: 'no meta', meta: null }),
      row({ reason: 'meta without a category', meta: { stop_reason: 'end_turn' } }),
      row({ reason: 'made up', meta: { handoff_category: 'made_up' } }),
      row({ reason: 'a reply', decision: 'reply' }),
      row({ reason: 'too old', created_at: daysAgo(40) }),
    ] } })
    const out = await readCategorisedHandoffs(db, { locationId: LOC_A, sinceIso: daysAgo(30) })
    expect(out.map((r) => r.reason)).toEqual(['kept'])
  })

  it('reads past the 1,000-row cap', async () => {
    const rows = Array.from({ length: 1205 }, (_, i) => row({ reason: `q${i}`, created_at: new Date(NOW - (i + 1) * 60_000).toISOString() }))
    const db = createFakeDb({ tables: { agent_decisions: rows } })
    const out = await readCategorisedHandoffs(db, { locationId: LOC_A, sinceIso: daysAgo(30) })
    expect(out).toHaveLength(1205)
  })

  it('throws on a failed read: the caller never gets an empty list it did not read', async () => {
    const db = createFakeDb({ tables: { agent_decisions: [row()] }, errors: { agent_decisions: { select: { message: 'boom' } } } })
    await expect(readCategorisedHandoffs(db, { locationId: LOC_A, sinceIso: daysAgo(30) })).rejects.toThrow('boom')
  })
})

describe('summariseHandoffs', () => {
  const h = (category, days, reason = 'r') => ({ category, reason, channel: 'whatsapp', conversation_id: 'c1', created_at: daysAgo(days) })

  it('counts every category inside the window, in the fixed order', () => {
    const out = summariseHandoffs([h('knowledge_gap', 2), h('knowledge_gap', 20), h('system', 5), h('account', 45)], { nowMs: NOW, windowSinceIso: daysAgo(30) })
    expect(out.handoff_categories.map((c) => c.category)).toEqual(HANDOFF_CATEGORIES)
    const count = (c) => out.handoff_categories.find((x) => x.category === c).count
    expect(count('knowledge_gap')).toBe(2)
    expect(count('system')).toBe(1)
    expect(count('account')).toBe(0) // 45 days ago: outside a 30-day window
  })

  it('the could-not-answer list is the knowledge gaps of the last seven days only', () => {
    const out = summariseHandoffs([
      h('knowledge_gap', 1, 'is there parking'),
      h('knowledge_gap', 6, 'do you have showers'),
      h('knowledge_gap', 8, 'last week'),
      h('account', 1, 'wants to cancel'),
    ], { nowMs: NOW, windowSinceIso: daysAgo(30) })
    expect(out.could_not_answer.days).toBe(COULD_NOT_ANSWER_DAYS)
    expect(out.could_not_answer.count).toBe(2)
    expect(out.could_not_answer.items.map((i) => i.reason)).toEqual(['is there parking', 'do you have showers'])
    expect(out.could_not_answer.items[0]).toEqual({ reason: 'is there parking', channel: 'whatsapp', conversation_id: 'c1', created_at: daysAgo(1) })
  })

  it('a one-day window still lists the whole week', () => {
    const out = summariseHandoffs([h('knowledge_gap', 5)], { nowMs: NOW, windowSinceIso: daysAgo(1) })
    expect(out.could_not_answer.count).toBe(1)
    expect(out.handoff_categories.find((c) => c.category === 'knowledge_gap').count).toBe(0)
  })

  it('the list is capped; the count is not', () => {
    const many = Array.from({ length: COULD_NOT_ANSWER_MAX + 7 }, () => h('knowledge_gap', 1))
    const out = summariseHandoffs(many, { nowMs: NOW, windowSinceIso: daysAgo(30) })
    expect(out.could_not_answer.count).toBe(COULD_NOT_ANSWER_MAX + 7)
    expect(out.could_not_answer.items).toHaveLength(COULD_NOT_ANSWER_MAX)
  })

  it('nothing read is zeros and an empty list', () => {
    const out = summariseHandoffs([], { nowMs: NOW, windowSinceIso: daysAgo(30) })
    expect(out.could_not_answer).toEqual({ days: COULD_NOT_ANSWER_DAYS, count: 0, items: [] })
    expect(out.handoff_categories.every((c) => c.count === 0)).toBe(true)
  })
})

describe('handoffReadSince', () => {
  it('goes back to the window when it is longer than a week', () => {
    expect(handoffReadSince({ nowMs: NOW, windowSinceIso: daysAgo(30) })).toBe(daysAgo(30))
  })
  it('goes back a week when the window is shorter', () => {
    expect(handoffReadSince({ nowMs: NOW, windowSinceIso: daysAgo(1) })).toBe(daysAgo(7))
  })
})

describe('countKnowledgeGapsByStudio', () => {
  it('counts knowledge gaps per studio and nothing else', async () => {
    const db = createFakeDb({ tables: { agent_decisions: [
      row(), row(), row({ location_id: LOC_B }),
      row({ meta: { handoff_category: 'account' } }),
      row({ meta: null }),
      row({ created_at: daysAgo(9) }),
      row({ location_id: null }),
    ] } })
    const out = await countKnowledgeGapsByStudio(db, { sinceIso: daysAgo(7) })
    expect(Object.fromEntries(out)).toEqual({ [LOC_A]: 2, [LOC_B]: 1 })
  })

  it('throws on a failed read', async () => {
    const db = createFakeDb({ tables: { agent_decisions: [] }, errors: { agent_decisions: { select: { message: 'boom' } } } })
    await expect(countKnowledgeGapsByStudio(db, { sinceIso: daysAgo(7) })).rejects.toThrow('boom')
  })
})

describe('weeklyDigestBody', () => {
  it('flagged conversations only: the sentence as it was', () => {
    expect(weeklyDigestBody({ flagged: 3, total: 20 }))
      .toBe('3 of 20 agent conversations were flagged this week. The list is on the agent analytics page.')
  })
  it('knowledge gaps only', () => {
    expect(weeklyDigestBody({ gaps: 4 })).toBe('Mia could not answer 4 questions from her knowledge. The list is on the agent analytics page.')
    expect(weeklyDigestBody({ gaps: 1 })).toBe('Mia could not answer 1 question from her knowledge. The list is on the agent analytics page.')
  })
  it('both', () => {
    expect(weeklyDigestBody({ flagged: 3, total: 20, gaps: 4 }))
      .toBe('3 of 20 agent conversations were flagged this week. Mia could not answer 4 questions from her knowledge. Both lists are on the agent analytics page.')
  })
  it('neither: nothing to send', () => {
    expect(weeklyDigestBody({ flagged: 0, total: 12, gaps: 0 })).toBeNull()
    expect(weeklyDigestBody()).toBeNull()
  })
})
