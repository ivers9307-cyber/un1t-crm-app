// ai-models.js — AIMODELS.1. The one list of Claude models this app calls.
//
// Before this file a model was a string typed into the file that used it:
// four names across ten files, each with its own idea of the price. The
// in-app assistant stayed on a model for six months after it was retired, and
// the cost table priced every "sonnet" at one rate when two of the three in
// use cost a third less.
//
// Three things live here and nowhere else:
//   AI_MODELS  every model the app may call: what it costs, when it retires,
//              and which request shapes it refuses.
//   MODEL_FOR  which model each job runs on. A call site imports its job's
//              entry; it never types a model name.
//   modelPrice the price the usage ledger estimates spend with.
//
// tests/ai-model-guard.test.js fails the build when a model name is typed
// anywhere else, when a job points at a model that is not on the list, when a
// listed model is within 60 days of its retirement date, and when this list
// has not been checked against the reference for 180 days.
//
// CHANGING A MODEL is a change to MODEL_FOR and nothing else, but read the
// model's `refuses` first: a request shape the new model refuses answers 400
// on every call.
//
// Prices are cents per million tokens. They are an estimate for the usage
// page, the spend caps and the wallet; Anthropic's invoice is the truth.
// Source: Anthropic's model reference, read on MODELS_CHECKED_ON. Where the
// reference gives no cache-read price, cache reads are a tenth of the input
// price (the API's standing rule).

/** The day this list was last checked against Anthropic's model reference. */
export const MODELS_CHECKED_ON = '2026-12-08'

/** Request shapes a model answers with a 400. */
export const REFUSES = Object.freeze({
  /** `thinking: { type: 'enabled', budget_tokens }`. */
  BUDGET_TOKENS: 'budget_tokens',
  /** A non-default `temperature`, `top_p` or `top_k`. */
  SAMPLING_PARAMETERS: 'sampling_parameters',
  /** `thinking: { type: 'disabled' }`. */
  THINKING_DISABLED: 'thinking_disabled',
  /** `tool_choice` of `{ type: 'tool' }` or `{ type: 'any' }`. */
  FORCED_TOOL_CHOICE: 'forced_tool_choice',
  /**
   * A thinking block sent back after the system prompt, the tools or an
   * earlier message changed. A 400 on an Anthropic account made on or after
   * 31 August 2026; on an older account the block is let through unchecked.
   * A loop on such a model keeps its history append-only, or leaves the
   * thinking out after a change (`src/lib/agent/thinking-prefix.js`).
   */
  THINKING_AFTER_EDIT: 'thinking_after_edit',
})

const model = (m) => Object.freeze({ ...m, refuses: Object.freeze(m.refuses || []) })

export const AI_MODELS = Object.freeze({
  'claude-opus-5-5': model({
    label: 'Claude Opus 5.5',
    inputCents: 400,
    outputCents: 2000,
    cacheReadCents: 20,
    retiresOn: null,
    refuses: [REFUSES.BUDGET_TOKENS, REFUSES.SAMPLING_PARAMETERS, REFUSES.THINKING_DISABLED, REFUSES.FORCED_TOOL_CHOICE, REFUSES.THINKING_AFTER_EDIT],
  }),
  'claude-sonnet-5-5': model({
    label: 'Claude Sonnet 5.5',
    inputCents: 200,
    outputCents: 1000,
    cacheReadCents: 10,
    retiresOn: null,
    refuses: [REFUSES.BUDGET_TOKENS, REFUSES.SAMPLING_PARAMETERS, REFUSES.THINKING_DISABLED, REFUSES.FORCED_TOOL_CHOICE, REFUSES.THINKING_AFTER_EDIT],
  }),
  'claude-sonnet-5': model({
    label: 'Claude Sonnet 5',
    inputCents: 200,
    outputCents: 1000,
    cacheReadCents: 20,
    retiresOn: null,
    refuses: [REFUSES.BUDGET_TOKENS, REFUSES.SAMPLING_PARAMETERS],
  }),
  'claude-sonnet-4-6': model({
    label: 'Claude Sonnet 4.6',
    inputCents: 300,
    outputCents: 1500,
    cacheReadCents: 30,
    retiresOn: null,
    refuses: [],
  }),
})

/**
 * Which model each job runs on. The value is a key of AI_MODELS (the guard
 * test checks it).
 */
export const MODEL_FOR = Object.freeze({
  /**
   * Mia's replies and the "which studio" classifier. MIAMODEL.1 moved it to
   * the current Sonnet; `src/lib/agent/agent-model.test.js` reads every file
   * that sends this model for a request shape it refuses.
   */
  mia: 'claude-sonnet-5-5',
  /**
   * The nightly reviewer that marks Mia's conversations (MIAREVIEW.1). On
   * purpose NOT the model she runs on: a reviewer on her own model shares her
   * blind spots. When `mia` moves up, check this is still the stronger one.
   */
  miaReview: 'claude-opus-5-5',
  /**
   * Mia's follow-up messages, and the suggested answer on a membership
   * request. Left where they were when `mia` moved: the scenario set judges
   * her turns and nothing yet judges these two.
   */
  followups: 'claude-sonnet-5',
  approvalSuggest: 'claude-sonnet-5',
  /** "Build with AI" in the sequence builder. */
  sequenceBuilder: 'claude-sonnet-5',
  /** The studio agents that write the briefs. */
  studioAgents: 'claude-sonnet-5-5',
  /** Reading a supplier invoice. */
  invoiceReading: 'claude-sonnet-4-6',
  /** Scoring a possible invoice match in the car hunt. */
  huntScoring: 'claude-sonnet-4-6',
  /** Copy help in the campaign editor. */
  copyAssist: 'claude-sonnet-4-6',
  /** Hyrox plan generation. */
  hyrox: 'claude-sonnet-4-6',
})

// A name that is not on the list (a row written before the list existed, a
// model called from a script) is priced by its family, as the ledger always
// did. Nothing in the app can reach this for a live call: the guard test
// refuses a model name typed outside this file.
const FAMILY_PRICES = Object.freeze([
  { match: 'opus', inputCents: 500, outputCents: 2500 },
  { match: 'haiku', inputCents: 100, outputCents: 500 },
  { match: 'sonnet', inputCents: 300, outputCents: 1500 },
])
const UNKNOWN_FAMILY = FAMILY_PRICES[2]

/**
 * The price of one model, in cents per million tokens.
 * @returns {{ inputCents: number, outputCents: number, cacheReadCents: number, listed: boolean }}
 */
export function modelPrice(name) {
  const key = String(name || '')
  const listed = Object.prototype.hasOwnProperty.call(AI_MODELS, key) ? AI_MODELS[key] : null
  if (listed) {
    return { inputCents: listed.inputCents, outputCents: listed.outputCents, cacheReadCents: listed.cacheReadCents, listed: true }
  }
  const family = FAMILY_PRICES.find((f) => key.includes(f.match)) || UNKNOWN_FAMILY
  return { inputCents: family.inputCents, outputCents: family.outputCents, cacheReadCents: family.inputCents * 0.1, listed: false }
}

/** True when the model answers 400 to this request shape (a REFUSES value). */
export function modelRefuses(name, shape) {
  const key = String(name || '')
  return Object.prototype.hasOwnProperty.call(AI_MODELS, key) && AI_MODELS[key].refuses.includes(shape)
}
