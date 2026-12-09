// MIAGAPS.1 — the nine fixed kinds of handoff.
//
// A handoff used to carry one thing: a free-text reason, written by the model
// or a code word set by the turn. Free text cannot be counted, so "what could
// Mia not answer this week?" had no answer. Every handoff now also carries
// one of nine fixed categories, stored beside the reason in the decision row
// (agent_decisions.meta.handoff_category). The reason is still the note staff
// read; the category is what gets counted.
//
// Two sources, one list:
//   - the model names one of MODEL_HANDOFF_CATEGORIES in front of its reason
//     ("[[HANDOFF]] knowledge_gap: is there parking"), read by
//     splitHandoffReason. A missing or unknown word is 'other', never a
//     guess, and the reason is kept whole.
//   - a handoff the code makes (a model failure, a picture, a failed
//     identity check) gets its category from CODE_REASON_CATEGORY.
// 'cannot_read' and 'system' are the code's alone: the model cannot name them.
//
// Pure: no reads, no writes.

export const HANDOFF_CATEGORIES = Object.freeze([
  'knowledge_gap',
  'account',
  'offer',
  'booking',
  'sensitive',
  'asked_for_person',
  'cannot_read',
  'system',
  'other',
])

// What staff see. Operator-facing labels, not customer copy.
export const HANDOFF_CATEGORY_LABELS = Object.freeze({
  knowledge_gap: 'Not in her knowledge',
  account: 'Membership, payment or account',
  offer: 'Offer or eligibility',
  booking: 'Booking she could not finish',
  sensitive: 'Complaint, injury or dispute',
  asked_for_person: 'Asked for a person',
  cannot_read: 'Picture, file or voice note',
  system: 'Technical problem',
  other: 'Other',
})

export const MODEL_HANDOFF_CATEGORIES = Object.freeze([
  'knowledge_gap', 'account', 'offer', 'booking', 'sensitive', 'asked_for_person', 'other',
])

// The category that means "a fact was missing": the weekly list is these.
export const KNOWLEDGE_GAP = 'knowledge_gap'

const ALL = new Set(HANDOFF_CATEGORIES)
const MODEL = new Set(MODEL_HANDOFF_CATEGORIES)

// The code words a turn ends a handoff with (auto-reply.js, core.js,
// mia-unanswered). A new one goes here: handoff-category.test.js reads the
// source and fails on a code word this list does not know.
const CODE_REASON_CATEGORY = Object.freeze({
  no_credits: 'booking',
  account_conflict: 'account',
  purchase_link_open: 'account',
  verify_failed: 'account',
  unsupported_type: 'cannot_read',
  voice_unclear: 'cannot_read',
  voice_too_long: 'cannot_read',
  voice_unavailable: 'cannot_read',
  rate_limited: 'system',
  ai_cap: 'system',
  wallet_empty: 'system',
  model_error: 'system',
  model_exception: 'system',
  model_refusal: 'system',
  model_truncated: 'system',
  empty_model_response: 'system',
  tool_error: 'system',
  turn_deadline: 'system',
  unanswered_alert: 'system',
})

export function isHandoffCategory(value) {
  return typeof value === 'string' && ALL.has(value)
}

// "Knowledge gap", "knowledge-gap", "KNOWLEDGE_GAP" all read as knowledge_gap.
function normalise(word) {
  return String(word || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

// The model's line after the sentinel: "<category>: <reason>". The word may be
// wrapped the way models wrap things ("<account>:", "**account**:", quotes).
const CATEGORY_PREFIX_RE = /^[\s"'`*<([]*([A-Za-z][A-Za-z _-]{2,30}?)[\s"'`*>)\]]*:\s*([\s\S]*)$/

/**
 * Split what the model wrote after the handoff sentinel into the category and
 * the reason staff read. An absent or unknown category is 'other' and the
 * text is kept whole as the reason, so nothing the model said is lost.
 * @param {string} raw
 * @returns {{ category: string, reason: string }}
 */
export function splitHandoffReason(raw) {
  const text = String(raw ?? '').trim()
  const m = text.match(CATEGORY_PREFIX_RE)
  if (m) {
    const category = normalise(m[1])
    if (MODEL.has(category)) return { category, reason: m[2].trim() || 'unspecified' }
  }
  return { category: 'other', reason: text || 'unspecified' }
}

/**
 * The category of a handoff the code made, from its code word. A word this
 * list does not know is 'other'.
 * @param {string} reason e.g. 'verify_failed', 'rate_limited: hourly cap hit'
 * @returns {string}
 */
export function codeHandoffCategory(reason) {
  const word = String(reason ?? '').split(':')[0].trim()
  return CODE_REASON_CATEGORY[word] || 'other'
}

/**
 * The category to record for a finished turn, or null when the turn was not a
 * handoff. `category` is what the model named (splitHandoffReason); without
 * one the turn was the code's.
 * @param {{ action?: string, reason?: string, category?: string }} result
 * @returns {string|null}
 */
export function handoffCategoryOf(result) {
  if (result?.action !== 'handoff' && result?.action !== 'soft_handoff') return null
  if (isHandoffCategory(result.category)) return result.category
  return codeHandoffCategory(result.reason)
}

/**
 * Count rows by category, every category present (0 when none), in the fixed
 * order. Rows without a known category are not counted.
 * @param {Array<{ category?: string }>} rows
 * @returns {Array<{ category: string, label: string, count: number }>}
 */
export function countHandoffCategories(rows) {
  const counts = new Map(HANDOFF_CATEGORIES.map((c) => [c, 0]))
  for (const r of rows || []) {
    if (isHandoffCategory(r?.category)) counts.set(r.category, counts.get(r.category) + 1)
  }
  return HANDOFF_CATEGORIES.map((category) => ({ category, label: HANDOFF_CATEGORY_LABELS[category], count: counts.get(category) }))
}
