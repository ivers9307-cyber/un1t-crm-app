// turn-measure.js — MIAMEASURE.1. What one of Mia's turns cost and how long
// the customer waited for it.
//
// Before this, a decision row said whether Mia replied and why, and nothing
// about the turn itself: not how long it took, how many times it called the
// model, how many tokens it read and wrote, which model it ran on, or which
// message it was answering. A change to her prompt, her tools or her model
// could only be judged by reading conversations.
//
// The measure rides on the turn's trace and is written into the decision
// row's `meta.measure` by compactDecisionMeta (decision-log.js). Numbers, a
// model name, an effort level and one message id: nothing a customer wrote.
//
// A turn that never called the model (a skip, a pause, a cap) has no measure:
// those rows stay as small as they were.

const MAX_ID_CHARS = 128
const MAX_NAME_CHARS = 40

const count = (n) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0)

/** A new, empty measure. `nowMs` is when the turn began. */
export function newTurnMeasure(nowMs = Date.now()) {
  return {
    startedMs: nowMs,
    model: null,
    effort: null,
    calls: 0,
    attempts: 0,
    modelMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reruns: 0,
    // MIABURST.1: replies written and not sent because a newer message arrived.
    draftsDropped: 0,
  }
}

/**
 * Add one call to the model. `ms` covers the whole call, its retries and the
 * waits between them. `usage` is the API's usage object, absent when the call
 * failed. Never throws: measuring a turn must not change it.
 */
export function noteModelCall(measure, { model = null, effort = null, ms = 0, attempts = 1, usage = null } = {}) {
  if (!measure || typeof measure !== 'object') return
  measure.calls += 1
  measure.attempts += count(attempts) || 1
  measure.modelMs += count(ms)
  if (model) measure.model = String(model).slice(0, MAX_NAME_CHARS)
  if (effort) measure.effort = String(effort).slice(0, MAX_NAME_CHARS)
  if (usage && typeof usage === 'object') {
    measure.inputTokens += count(usage.input_tokens)
    measure.outputTokens += count(usage.output_tokens)
    measure.cacheReadTokens += count(usage.cache_read_input_tokens)
    measure.cacheWriteTokens += count(usage.cache_creation_input_tokens)
  }
}

/**
 * The measure as it is stored on the decision row, or null for a turn that
 * never called the model. Pure.
 *
 * @param {object} measure from newTurnMeasure
 * @param {{ nowMs?: number, answeredThroughIso?: string|null, messageId?: string|null }} [at]
 *   answeredThroughIso: when the newest customer message the turn saw arrived.
 *   messageId: the provider's id of the message that started the turn.
 */
export function compactTurnMeasure(measure, { nowMs = Date.now(), answeredThroughIso = null, messageId = null } = {}) {
  if (!measure || typeof measure !== 'object' || !(measure.calls > 0)) return null
  const out = {
    // The whole turn, first line to decision: history, tools, model, send.
    ms: count(nowMs - measure.startedMs),
    model_ms: count(measure.modelMs),
    calls: count(measure.calls),
    in: count(measure.inputTokens),
    out: count(measure.outputTokens),
  }
  // Retries only when there were any: attempts beyond one per call.
  if (measure.attempts > measure.calls) out.attempts = count(measure.attempts)
  if (measure.cacheReadTokens) out.cache_read = count(measure.cacheReadTokens)
  if (measure.cacheWriteTokens) out.cache_write = count(measure.cacheWriteTokens)
  if (measure.model) out.model = measure.model
  if (measure.effort) out.effort = measure.effort
  if (measure.reruns) out.reruns = count(measure.reruns)
  if (measure.draftsDropped) out.drafts_dropped = count(measure.draftsDropped)
  if (typeof messageId === 'string' && messageId) out.message_id = messageId.slice(0, MAX_ID_CHARS)
  // How long the customer waited: from their newest message the turn saw to
  // the moment the turn was decided. Absent when the turn saw no message.
  const answeredMs = answeredThroughIso ? Date.parse(answeredThroughIso) : NaN
  if (Number.isFinite(answeredMs)) {
    out.answered_through = new Date(answeredMs).toISOString()
    if (nowMs >= answeredMs) out.wait_ms = count(nowMs - answeredMs)
  }
  return out
}
