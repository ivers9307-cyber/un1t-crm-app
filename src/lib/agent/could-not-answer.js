// MIAGAPS.1 — what Mia could not answer, per studio.
//
// Every handoff carries one of nine fixed categories (handoff-category.js) in
// its decision row. This module reads them back two ways:
//   - readCategorisedHandoffs: every categorised handoff at one studio since a
//     time. The analytics page counts them by category and lists the ones
//     where a fact was missing (knowledge_gap) over the last seven days.
//   - countKnowledgeGapsByStudio: how many knowledge gaps each studio had
//     since a time, for the Monday push. A number only.
//
// Rows written before this change carry no category and are not counted: the
// list starts empty on the day it ships and fills from there. Nothing here
// guesses a category from old free text.
//
// The reason on a row is the note the agent wrote for staff. It is shown to
// managers on the analytics page (they can already read it in the inbox's
// decision trace) and goes nowhere else: the push carries the count alone.

import { selectAll } from '@/lib/select-all'
import { isHandoffCategory, countHandoffCategories, KNOWLEDGE_GAP } from './handoff-category'

export const COULD_NOT_ANSWER_DAYS = 7
export const COULD_NOT_ANSWER_MAX = 50
const DAY_MS = 86_400_000

const categoryOf = (row) => (isHandoffCategory(row?.meta?.handoff_category) ? row.meta.handoff_category : null)

/**
 * Every categorised handoff at a studio since a time, newest first.
 * Throws when the read fails: the caller decides what a missing answer means
 * (the page shows no section; it never shows a zero it did not read).
 * @param {object} db service-role client
 * @param {{ locationId: string, sinceIso: string }} args
 * @returns {Promise<Array<{ category: string, reason: string|null, channel: string|null, conversation_id: string|null, created_at: string }>>}
 */
export async function readCategorisedHandoffs(db, { locationId, sinceIso }) {
  const rows = await selectAll((from, to) => db.from('agent_decisions')
    .select('id, reason, channel, conversation_id, created_at, meta')
    .eq('location_id', locationId)
    .eq('decision', 'silent')
    .gte('created_at', sinceIso)
    .order('id', { ascending: true })
    .range(from, to))
  return rows
    .map((r) => ({ category: categoryOf(r), reason: r.reason ?? null, channel: r.channel ?? null, conversation_id: r.conversation_id ?? null, created_at: r.created_at }))
    .filter((r) => r.category)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
}

/**
 * The analytics page's two answers, from one read's rows. Pure.
 * @param {Array} handoffs readCategorisedHandoffs rows
 * @param {{ nowMs: number, windowSinceIso: string }} at
 * @returns {{ handoff_categories: Array, could_not_answer: { days: number, count: number, items: Array } }}
 */
export function summariseHandoffs(handoffs, { nowMs, windowSinceIso }) {
  const windowStart = new Date(windowSinceIso).getTime()
  const weekStart = nowMs - COULD_NOT_ANSWER_DAYS * DAY_MS
  const inWindow = (handoffs || []).filter((h) => new Date(h.created_at).getTime() >= windowStart)
  const gaps = (handoffs || []).filter((h) => h.category === KNOWLEDGE_GAP && new Date(h.created_at).getTime() >= weekStart)
  return {
    handoff_categories: countHandoffCategories(inWindow),
    could_not_answer: {
      days: COULD_NOT_ANSWER_DAYS,
      count: gaps.length,
      items: gaps.slice(0, COULD_NOT_ANSWER_MAX)
        .map((h) => ({ reason: h.reason, channel: h.channel, conversation_id: h.conversation_id, created_at: h.created_at })),
    },
  }
}

/** How far back the page's one read has to go: its window, or seven days if that is longer. */
export function handoffReadSince({ nowMs, windowSinceIso }) {
  const weekStart = nowMs - COULD_NOT_ANSWER_DAYS * DAY_MS
  return new Date(Math.min(weekStart, new Date(windowSinceIso).getTime())).toISOString()
}

/**
 * Knowledge gaps per studio since a time, every studio at once (the Monday
 * push). Throws when the read fails.
 * @param {object} db service-role client
 * @param {{ sinceIso: string }} args
 * @returns {Promise<Map<string, number>>} location id -> count (studios with none are absent)
 */
export async function countKnowledgeGapsByStudio(db, { sinceIso }) {
  const rows = await selectAll((from, to) => db.from('agent_decisions')
    .select('id, location_id, meta')
    .eq('decision', 'silent')
    .gte('created_at', sinceIso)
    .order('id', { ascending: true })
    .range(from, to))
  const counts = new Map()
  for (const r of rows) {
    if (!r.location_id || categoryOf(r) !== KNOWLEDGE_GAP) continue
    counts.set(r.location_id, (counts.get(r.location_id) || 0) + 1)
  }
  return counts
}

/**
 * The Monday push's sentence for one studio, or null when there is nothing to
 * say. Counts only: no customer, no message, no reason.
 * @param {{ flagged?: number, total?: number, gaps?: number }} week
 * @returns {string|null}
 */
export function weeklyDigestBody({ flagged = 0, total = 0, gaps = 0 } = {}) {
  const parts = []
  if (flagged > 0) parts.push(`${flagged} of ${total} agent conversations were flagged this week.`)
  if (gaps > 0) parts.push(`Mia could not answer ${gaps} question${gaps === 1 ? '' : 's'} from her knowledge.`)
  if (!parts.length) return null
  parts.push(parts.length > 1 ? 'Both lists are on the agent analytics page.' : 'The list is on the agent analytics page.')
  return parts.join(' ')
}
