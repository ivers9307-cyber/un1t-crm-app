// thinking-prefix.js — MIAMODEL.1. Keeps the thinking a turn sends back valid.
//
// From Claude Sonnet 5.5 on, a thinking block is signed against the
// conversation that produced it: the system prompt, the set of tools, and
// every message before it. A request that sends the block back after any of
// those changed is refused (a 400) on an account the check is enforced for,
// and the block is quietly worthless on one it is not.
//
// One turn of the agent is one such conversation: earlier messages come from
// the database as plain text, so the only thinking blocks in a request are
// the ones this turn's own model calls returned. Two things can change under
// them, both on purpose: a successful identity check and a studio choice
// re-plan the turn, and the next request carries the new block's tools and
// prompt. Hiding tools until a person is verified is an access rule, so the
// tool list is not frozen to suit the check. Instead, when the prompt or the
// tools differ from the last request's, the thinking made so far is left out
// of the next one. That is always allowed (removing every thinking block
// keeps a history valid) and costs only the model's notes from before the
// change: the text and the tool calls stay.
//
// What does NOT count as a change, per the API reference: a cache mark added,
// moved or removed, and the same tools in another order. The key below
// ignores both, so the cache mark that moves along the tool results each step
// never costs a block.

const NOT_THINKING = (block) => block?.type !== 'thinking' && block?.type !== 'redacted_thinking'
const byName = (a, b) => String(a?.name ?? '').localeCompare(String(b?.name ?? ''))
const withoutCacheMarks = (key, value) => (key === 'cache_control' ? undefined : value)

/**
 * One string for "the system prompt and tools of this request". Two requests
 * with the same key may send each other's thinking blocks back.
 */
export function prefixKey(system, tools) {
  const toolList = Array.isArray(tools) ? [...tools].sort(byName) : []
  return JSON.stringify([system ?? null, toolList], withoutCacheMarks)
}

/**
 * Take the thinking blocks out of every assistant message, in place. A
 * message that would be left empty is not touched: an empty message is
 * refused outright, and a turn of the tool loop always holds a tool call.
 * @returns {number} how many blocks were removed
 */
export function dropThinkingBlocks(messages) {
  let dropped = 0
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue
    const kept = message.content.filter(NOT_THINKING)
    if (kept.length === 0 || kept.length === message.content.length) continue
    dropped += message.content.length - kept.length
    message.content = kept
  }
  return dropped
}

/**
 * One per turn. Call `beforeRequest` with exactly what the next request will
 * send; when its prompt or tools differ from the request before, the thinking
 * blocks already in `messages` are removed.
 */
export function createPrefixWatch() {
  let last = null
  return {
    /** @returns {number} thinking blocks removed from `messages` */
    beforeRequest({ system, tools, messages }) {
      const key = prefixKey(system, tools)
      const changed = last !== null && key !== last
      last = key
      return changed ? dropThinkingBlocks(messages) : 0
    },
  }
}
