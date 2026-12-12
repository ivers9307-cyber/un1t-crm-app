// RADAR-AGENT — customer-agent auto-reply orchestrator (IO).
//
// Channel-agnostic. The shared brain (settings gate, knowledge,
// history, the Anthropic tool-use loop, parse, handoff) lives in
// runChannelAgent(); a per-channel ADAPTER supplies the table names,
// the send function, the row shapes, and the notification labels. The
// pure decisions/formatting are in core.js / prompt.js, and the
// account-answer tools are in account-tools.js.
//
// Channels today:
//   - WhatsApp: maybeAutoReply(), called from the WhatsApp webhook.
//   - Instagram: handleInstagramInbound() in instagram.js calls
//     runChannelAgent() directly with the instagramAdapter.
// Both reuse the exact same runner — only the adapter differs.
//
// Safety posture: gated OFF by default (locations.settings
// .customer_agent) + test-mode allow-list; the only actions are
// READ-ONLY account lookups behind server-enforced identity
// verification (account-tools.js). Answers from knowledge or hands off.
// Never throws.

import { sendTextMessage, sendInteractiveOptions, sendTypingIndicator, sendCtaUrlMessage, splitTrailingUrl } from '@/lib/whatsapp'
import { recordAgentDecision, compactDecisionMeta } from './decision-log'
import { handoffCategoryOf } from './handoff-category'
import { newTurnMeasure, noteModelCall } from './turn-measure'
import { dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { sendPushToRolesAtLocation, sendPushToInboxStaffAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { isWhatsAppStaffAuthored } from '@/lib/whatsapp-staff-sources'
import { buildCachedSystem } from './prompt'
import { getLocationBranding } from '@/lib/location-branding'
import { providerFor } from '@/lib/membership/source'
import { noneSource } from '@/lib/membership/sources/none'
import { DEFAULTS } from './settings-contract'
import { trialDoneLineFor } from './trial-done-context'
import { describeContactBoard } from './board-context'
import { resolveAgentSettings } from './settings-resolve'
import {
  shouldAgentReply,
  buildReplyTurnMessages,
  isReplyWorthyInbound,
  parseAgentResponse,
  noReplyIsSafe,
  isVerificationFresh,
  resolveAgentEffort,
  AGENT_MESSAGE_SOURCE,
  defaultHoldingMessage,
  defaultAttachmentHoldingMessage,
  DEFAULT_NO_CREDITS_HANDOFF_TEXT,
  DEFAULT_ACCOUNT_CONFLICT_HANDOFF_TEXT,
  resolveAutoVerify,
  resolveActingContactId,
  distinctPersonCount,
  shouldNotifyAgentActivity,
  resolveVerifyFailHandoff,
  shouldHandoffAfterVerifyFail,
  nextVerifyAttempts,
  warnLiveDespiteTestMode,
  AGENT_HANDOFF_PUSH_CATEGORY,
} from './core'
import { personGroupResolver } from '@/lib/person-links'
import { ACCOUNT_TOOLS, ACCOUNT_TOOL_NAMES, executeAccountTool } from './account-tools'
import { BOOKING_TOOLS, executeBookingTool } from './booking-tools'
import { SEND_BOOKING_FLOW_TOOL, SEND_BOOKING_FLOW_TOOL_NAME, bookingFlowOffered, executeSendBookingFlow } from './booking-flow'
import { EVENT_TOOLS, EVENT_TOOL_NAMES, executeEventTool } from './event-tools'
import { OFFER_TOOLS, OFFER_TOOL_NAMES, executeOfferTool } from './offer-tools'
import { CARD_TOOLS, CARD_TOOL_NAMES, executeCardTool } from './card-tools'
import {
  BOOKING_SYSTEM_TOOL_NAMES, deriveNoBookingTools, membershipAtOtherStudio,
  refuseToolForTurn, TOOL_NOT_AT_THIS_STUDIO,
} from './tool-capability'
import { PURCHASE_TOOL_NAMES } from './purchase-tools'
import { CHOOSE_STUDIO_TOOL, CHOOSE_STUDIO_TOOL_NAME, matchStudioChoice, buildStudioChoiceBlock } from './studio-choice'
import { deriveUn1tReadTools, deriveUn1tFullTools, selectToolBlock, withCacheBreakpoint } from './tool-blocks'
import { resolveMemberStudios, otherStudioOnly } from './member-studios'
import {
  threadTakesBookings, resolveTurnPlan, todayPlan, planKey, turnForPlan, createActionStudios, loadAgentKnowledge, readAgentKnowledge,
  promptOptionsForPlan, threadPromptOptions, executorCtxFor, readOrgStudioLinks, otherStudiosBlockFor,
} from './turn-studios'
import { DEFAULT_BOOKING_CTA_LABEL } from './default-copy'
import { anthropicMessages } from '@/lib/anthropic'
import { isRetryableStatus, retryAfterMs, backoffMs } from '@/lib/anthropic-retry'
// MIA-HYGIENE.4 — the agent's own caught failures never reached error_events
// (mig 435 only ever saw errors that escaped Next), so Vercel log retention
// was the entire forensic window for a Mia outage.
import { recordErrorEvent } from '@/lib/error-events'
import { getAiCapStatus } from '@/lib/usage-caps'
import { MODEL_FOR } from '@/lib/ai-models'
import { checkSpend } from '@/lib/wallet-enforcement'
import { logWarn, logError } from '@/lib/log'
import { isVoiceTrigger, splitForVoice, voiceKindFor, toolResultSucceeded, memberVoiceLocationIds, buttonsBodyFor } from '@/lib/wa-voice/reply-rules'
import { maybeSendVoiceReply, voiceReplyPossible, waitForVoiceNoteDelivery } from '@/lib/wa-voice/reply'
import { studiosOfContact } from '@/lib/contact-studios'
import { isBsuid } from '@/lib/whatsapp-address'
import { agentReplyPatch, handoffRequestPatch } from '@/lib/inbox-state'
import { withActionOutcome, actionOutcome } from './action-status'
import { openRequestsBlockFor } from './open-requests'
import { bookingsInViewBlockFor, BOOKINGS_IN_VIEW_TOOL } from './bookings-in-view'
import { mayDropDraft } from './draft-drop'
import { createPrefixWatch } from './thinking-prefix'

// The model the turn runs on. AIMODELS.1: the name itself lives in
// @/lib/ai-models (MODEL_FOR.mia), and that one line is the whole of a model
// change PROVIDED the requests below hold nothing the new model refuses.
// agent-model.test.js checks that against the list for every file that sends
// this model.
//
// MIAMODEL.1 moved it from Claude Sonnet 5 to Claude Sonnet 5.5. Same prices
// and the same token counts (cache reads cost half). What the move needed:
//   - nothing in the request: she never sent a sampling parameter, a forced
//     tool choice or thinking switched off, the three shapes it refuses;
//   - the answer limits below raised, because it thinks briefly before most
//     replies and that thinking is counted inside the limit;
//   - thinking-prefix.js, because it ties a thinking block to the prompt and
//     tools it was made under, and a turn here can change both part-way.
// Text she writes between tool calls can now come back as an empty thinking
// block where it used to be a text block. Nothing reads it: only the text of
// the final answer is sent.
export const AGENT_MODEL = MODEL_FOR.mia

// Sonnet 5 runs ADAPTIVE thinking when `thinking` is omitted, where Sonnet 4.6
// ran with thinking off — a silent default change, so it is set explicitly
// here rather than inherited.
//
// Adaptive, not disabled, on purpose: with thinking disabled Sonnet 5 is
// measurably less willing to reach for tools, and Mia's whole value is tool
// use (verify → list → book). Disabling it to save tokens would trade her
// core function for a rounding error.
//
// Measured on real Mia turns before choosing (2026-08-20): adaptive spends
// almost nothing on short transactional turns — 0 thinking blocks at effort
// low AND medium, 1 at high, with total output never above 115 tokens against
// a 4.6 baseline of 32. The model calibrates thinking to task complexity, so
// the usual "adaptive will eat max_tokens" worry does not apply at this shape.
// Exported, like CACHED_ACCOUNT_TOOLS, so the eval harness sends the exact
// request shape production sends. MIA-HYGIENE.7 is the cautionary tale: the
// harness kept its own "same shape as production" copy, it drifted, and a
// whole paid eval run died on a 400.
export const AGENT_THINKING = { type: 'adaptive' }

// Prompt caching (CACHE.1): ACCOUNT_TOOLS (~4k tokens) is byte-identical on
// every inbound message and renders BEFORE the per-customer (dynamic) system
// prompt — so the tool block is the one stable, cacheable prefix on this path.
// Marking the LAST tool ephemeral caches the whole tool block (clears the
// 1024-token cacheable-prefix minimum on Sonnet 5, which the ~11.9k-token
// block clears many times over); the dynamic system + messages
// after it stay uncached. Built once from the shared const so we never mutate
// it. No anthropic-beta header needed — caching is GA on version 2023-06-01.
// AGENT-HANDS.1 — the booking tools join the cached block. Still one
// byte-identical stable prefix; the ephemeral marker moves to the last
// tool of the COMBINED array so the whole block caches.
// NOTE — strict tool use (`strict: true`) is NOT applied here, and that is a
// measured decision, not an oversight. Sonnet 5 supports it, but the API caps
// OPTIONAL parameters across all tool schemas in a request at 24 and Mia sits
// at 29, so a strict request is rejected outright:
//   "Schemas contains too many optional parameters (29) … (limit: 24)."
// Adopting it means shedding 5 optional parameters — several are deliberately
// optional (verify_identity takes email OR surname) — or going strict on a
// subset of tools. See tool-schemas.test.js, which tracks the budget.
// MIAPAGES.1 — OFFER_TOOLS sits before CARD_TOOLS: the last tool carries the
// cache breakpoint and stays the same tool.
export const ALL_AGENT_TOOLS = [...ACCOUNT_TOOLS, ...BOOKING_TOOLS, ...EVENT_TOOLS, ...OFFER_TOOLS, ...CARD_TOOLS]
// MIA-HYGIENE.5 — 1h TTL on this cross-turn breakpoint (see prompt.js
// buildCachedSystem for the measurement). The intra-turn tool_result marker
// further down keeps the 5-minute default: it caches a prefix that only lives
// for the rest of the turn, so the 1h write premium would buy nothing.
// Exported so the eval harness sends the EXACT block production sends. It used
// to rebuild its own copy "in the same shape", which silently drifted the
// moment the TTL changed here and cost a full eval run to a 400.
export const CACHED_ACCOUNT_TOOLS = withCacheBreakpoint(ALL_AGENT_TOOLS)
// MIAORG.1 Task 5 — the tool block for a studio whose membership source takes
// no bookings (un1t.online, none): the Glofox tools gone, the timetable tool
// re-described (tool-capability.js). Derived ONCE here, like the full block,
// so each variant is a byte-stable cached prefix of its own. The full block
// above is untouched: Glofox studios send exactly what they sent before.
export const NO_BOOKING_AGENT_TOOLS = deriveNoBookingTools(ALL_AGENT_TOOLS)
export const CACHED_NO_BOOKING_TOOLS = withCacheBreakpoint(NO_BOOKING_AGENT_TOOLS)
// MIAHATCH.2 — the two un1t.online READ blocks (tool-blocks.js), built once at
// load like the two above: `un1t_read` for a member at a un1t.online studio
// only, `un1t_read_dual` when the person is also answerable at a Glofox
// studio. The turn picks one through planTurnTools (turn-studios.js) when the
// sender is answerable at a un1t.online studio.
export const CACHED_UN1T_READ_TOOLS = withCacheBreakpoint(deriveUn1tReadTools(ALL_AGENT_TOOLS, { dual: false }))
export const CACHED_UN1T_READ_DUAL_TOOLS = withCacheBreakpoint(deriveUn1tReadTools(ALL_AGENT_TOOLS, { dual: true }))
// MIAHATCH.5 — block 3b (`un1t_full`): the dual block plus request_refund, with
// the two booking writes working at the un1t.online studio too, then (MIAHATCH.6)
// the three purchase tools (purchase-tools.js). Built once like the others. Only a WhatsApp turn whose un1t.online studio has writes_enabled
// AND its Mia switch (un1t_chat_actions_enabled) gets it (turn-studios.js).
export const CACHED_UN1T_FULL_TOOLS = withCacheBreakpoint(deriveUn1tFullTools(ALL_AGENT_TOOLS))
const CACHED_BLOCKS = {
  glofox: CACHED_ACCOUNT_TOOLS,
  no_booking: CACHED_NO_BOOKING_TOOLS,
  un1t_read: CACHED_UN1T_READ_TOOLS,
  un1t_read_dual: CACHED_UN1T_READ_DUAL_TOOLS,
  un1t_full: CACHED_UN1T_FULL_TOOLS,
}
// MIAFLOW.1 — each block Mia can be in where she cannot book in chat, plus
// send_booking_flow last (booking-flow.js), for a WhatsApp turn at a studio
// whose booking Flow is switched on (bookingFlowOffered). Built once at load,
// so each variant is a byte-stable cached prefix of its own; the blocks above
// are untouched. There is no Glofox variant (Stillorgan is unchanged) and no
// `un1t_full` one (Ruling 24: a known Hatch member books in chat there, so a
// un1t_full turn always sends CACHED_BLOCKS.un1t_full).
export const CACHED_BOOKING_FLOW_BLOCKS = Object.freeze({
  no_booking: withCacheBreakpoint([...NO_BOOKING_AGENT_TOOLS, SEND_BOOKING_FLOW_TOOL]),
  un1t_read: withCacheBreakpoint([...deriveUn1tReadTools(ALL_AGENT_TOOLS, { dual: false }), SEND_BOOKING_FLOW_TOOL]),
  un1t_read_dual: withCacheBreakpoint([...deriveUn1tReadTools(ALL_AGENT_TOOLS, { dual: true }), SEND_BOOKING_FLOW_TOOL]),
})
/**
 * The cached tool block for a turn. The live turn sends CACHED_BLOCKS[block]
 * for its plan's block (turn-studios.js), the same array objects this returns.
 * `agentToolsFor(canBook)` (a boolean, what the eval harness passes) is the
 * full block where the studio takes bookings, else the no-booking one. `agentToolsFor({ answerable,
 * threadProvider, channel, un1tWrites })` picks through selectToolBlock. Both
 * return the same array objects on every call, so the cached prefix is stable.
 */
export function agentToolsFor(arg) {
  if (arg !== null && typeof arg === 'object') return CACHED_BLOCKS[selectToolBlock(arg)]
  return arg ? CACHED_ACCOUNT_TOOLS : CACHED_NO_BOOKING_TOOLS
}
/**
 * MIAASKSTUDIO.1 — a turn that must ask which studio gets choose_studio after
 * its block. Appended after the block's cache breakpoint, so the cached tool
 * prefix is unchanged; only these rare turns pay for the extra tool. Pure.
 */
export function withStudioChoice(tools, plan) {
  return plan?.studioChoices?.length > 1 ? [...tools, CHOOSE_STUDIO_TOOL] : tools
}
/**
 * MIAEVALS.2 — the tools a turn sends for its plan: the plan's block (its
 * booking-form variant when the form is offered on this turn), plus
 * choose_studio when the plan asks which studio. The live request and the
 * eval runner both call this, so a scenario can never send a tool list
 * production would not. Returns the cached array objects themselves. Pure.
 */
export function toolsForPlan(plan, { bookingFlow = false } = {}) {
  const block = plan?.block
  return withStudioChoice((bookingFlow === true && CACHED_BOOKING_FLOW_BLOCKS[block]) || CACHED_BLOCKS[block], plan)
}
// Don't re-acknowledge a burst of non-text messages — one soft handoff
// per minute is enough.
const SOFT_NOTIFY_GAP_MS = 60_000
const MAX_HISTORY = 20
// 6, not 4: a real booking turn can legitimately chain verify → list →
// book → re-list (slot taken) and still owe the customer a text reply;
// at 4 the turn ran dry mid-flow and fell through to a handoff.
export const MAX_TOOL_ITERATIONS = 6
// After a reply, one bounded re-run picks up inbound messages that arrived
// while the turn was in flight (the concurrency claim makes the second
// webhook bail with in_flight — without this, that message is never
// answered; a live customer tapped "Different time" 4s after "Yes — book
// me in" and got silence, 2026-06-14).
const MAX_MISSED_INBOUND_RERUNS = 2

// A claim older than this is treated as stale (e.g. a CRASHED turn) and
// reclaimable, so a single failed run can't wedge a thread forever. It is a
// crash-recovery threshold, NOT a turn budget: a live turn heartbeats the
// claim between model calls (heartbeatAgentTurn), so a slow-but-alive turn is
// never reclaimed and two runners can never generate on one thread.
export const STALE_CLAIM_MS = 90_000
// Per-API-call abort. Without it a hung fetch (undici's defaults are minutes)
// could outlive both the claim and Meta's webhook timeout.
const MODEL_TIMEOUT_MS = 60_000
// MIAFIRST.1 — how long one turn may take, reruns included, from the moment
// it is handed over. Six model calls of three 60-second tries each could add
// up to 18 minutes; the function is stopped at 300 seconds with nothing
// recorded and nobody told. At the deadline no new model call starts (and a
// call in flight is cut off at it): the turn ends in the same soft hand-off
// as a model failure, so the customer gets the holding message and staff are
// alerted. 150 seconds leaves the hand-off, and a second message of the same
// delivery, room inside the 300.
export const TURN_DEADLINE_MS = 150_000
// A pass for a message that arrived mid-turn is only started with this much
// of the turn left. Otherwise the turn ends as it stands, its record says how
// far it read (measure.answered_through), and the five-minute check
// (unanswered.js) gives that message a turn of its own.
const RERUN_MIN_TIME_LEFT_MS = 45_000
// The shortest time a single model attempt is given.
const MODEL_MIN_ATTEMPT_MS = 1_000
// Initial attempt + 2 retries. 429/5xx/network blips are routine and
// self-heal in seconds; escalating on the first one costs the customer their
// answer and pages a manager for nothing.
const MODEL_MAX_ATTEMPTS = 3
const MODEL_RETRY_BASE_MS = 250
const MODEL_RETRY_AFTER_CAP_MS = 5_000
// max_tokens for the reply. A truncated turn retries once at the raised cap
// before handing off rather than sending a cut-off (possibly sentinel-
// splitting) reply.
//
// MIAMODEL.1 — 3000/6000, from 1200/2400. The limit covers the model's
// thinking as well as the reply, and from `medium` effort up Claude Sonnet
// 5.5 thinks briefly before almost every reply. At 1200 a turn that reasoned
// about a re-listed timetable could be cut before it had written a word, and
// a cut answer is never sent: it costs a second call, then a handoff. The
// reply itself is still 60 to 115 tokens; the limit exists to stop a runaway,
// not to shape the reply (the prompt does that). It is not raised further
// because one call has MODEL_TIMEOUT_MS to finish in.
export const MODEL_MAX_TOKENS = 3000
const MODEL_MAX_TOKENS_RETRY = 6000
// Cost/abuse ceilings (operator-overridable via settings.customer_agent.limits).
const DEFAULT_LIMITS = { convHour: 20, locDay: 500 }

function clampInt(v, fallback, min, max) {
  // MIAORG.1 T2-A — null / blank = "not set": Number(null) is 0, which clamps
  // to the floor of 1 (one reply an hour). A per-field org/studio merge of
  // `limits` can carry a null field.
  if (v == null || (typeof v === 'string' && v.trim() === '')) return fallback
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function resolveLimits(settings) {
  const l = (settings && settings.limits) || {}
  return {
    convHour: clampInt(l.max_replies_per_conversation_per_hour, DEFAULT_LIMITS.convHour, 1, 1000),
    locDay: clampInt(l.max_replies_per_location_per_day, DEFAULT_LIMITS.locDay, 1, 100000),
  }
}

function startOfUtcDayIso() {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString()
}
function hoursAgoIso(h) {
  return new Date(Date.now() - h * 3600_000).toISOString()
}

// Optimistic per-conversation lock via agent_processing_at: claim only if
// it's unset or stale. Concurrent claimers serialise on the row, so exactly
// one wins. Returns the stamp this caller wrote (its claim token) or null.
async function claimAgentTurn(db, adapter, conversationId) {
  const nowIso = new Date().toISOString()
  const staleIso = new Date(Date.now() - STALE_CLAIM_MS).toISOString()
  const { data } = await db.from(adapter.conversationsTable)
    .update({ agent_processing_at: nowIso })
    .eq('id', conversationId)
    .or(`agent_processing_at.is.null,agent_processing_at.lt.${staleIso}`)
    .select('id')
  return Array.isArray(data) && data.length > 0 ? nowIso : null
}

// Re-stamp the claim mid-turn so a long-but-live turn never reads as stale.
// Compare-and-set on our own stamp: null means another runner owns the thread
// now (only reachable if a single call ever outlasts STALE_CLAIM_MS) and this
// turn must stand down. A DB blip keeps the existing stamp — a transient read
// failure must not abandon a turn that is otherwise fine.
async function heartbeatAgentTurn(db, adapter, conversationId, claimStamp) {
  if (!claimStamp) return null
  const nowIso = new Date().toISOString()
  try {
    const { data } = await db.from(adapter.conversationsTable)
      .update({ agent_processing_at: nowIso })
      .eq('id', conversationId)
      .eq('agent_processing_at', claimStamp)
      .select('id')
    return Array.isArray(data) && data.length > 0 ? nowIso : null
  } catch {
    return claimStamp
  }
}

// Compare-and-clear: only release the claim while it is still OURS. An
// unconditional clear let a turn that had been reclaimed as stale wipe the
// reclaimer's claim in its finally block, opening the thread to a third
// concurrent runner.
async function releaseAgentTurn(db, adapter, conversationId, claimStamp) {
  try {
    let q = db.from(adapter.conversationsTable)
      .update({ agent_processing_at: null })
      .eq('id', conversationId)
    if (claimStamp) q = q.eq('agent_processing_at', claimStamp)
    await q
  } catch { /* best-effort — a stale claim self-expires after STALE_CLAIM_MS */ }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// AIDOOR.1 — what counts as transient, how long the API asked us to wait and
// the spacing between attempts are defined once, in @/lib/anthropic-retry
// (the door to Claude uses the same three). Mia passes her own, shorter,
// numbers. She keeps this loop, and never passes `retry` to the door: the
// loop also re-checks her claim on the thread before every attempt.
const retryWaitMs = (res, attempt) =>
  retryAfterMs(res, MODEL_RETRY_AFTER_CAP_MS) ?? backoffMs(attempt, MODEL_RETRY_BASE_MS)

/**
 * One metered Anthropic call with a per-attempt abort timeout and bounded
 * retries on transient failures. Returns the same { res, data } shape as
 * anthropicMessages (the caller keeps its !res.ok branch) plus
 * { aborted: true } when `beforeAttempt` says the claim was lost, and
 * `attempts` (how many tries the answer took, for the turn's measure). A thrown
 * fetch (network / abort) is retried too and only rethrown on the last
 * attempt, so the caller's model_exception path still catches it.
 * MIAFIRST.1 — `deadlineMs` is the turn's deadline: no attempt starts after it
 * ({ timedOut: true }), and an attempt in flight is cut off at it.
 */
async function callAgentModel(body, meta, { beforeAttempt, deadlineMs = null } = {}) {
  for (let attempt = 1; attempt <= MODEL_MAX_ATTEMPTS; attempt++) {
    const timeLeft = Number.isFinite(deadlineMs) ? deadlineMs - Date.now() : Infinity
    if (timeLeft <= 0) return { timedOut: true, attempts: attempt - 1 }
    if (beforeAttempt && (await beforeAttempt()) === false) return { aborted: true, attempts: attempt - 1 }
    try {
      const { res, data } = await anthropicMessages(body, {
        ...meta,
        signal: AbortSignal.timeout(Math.max(MODEL_MIN_ATTEMPT_MS, Math.min(MODEL_TIMEOUT_MS, timeLeft))),
      })
      if (res.ok || attempt === MODEL_MAX_ATTEMPTS || !isRetryableStatus(res.status)) {
        return { res, data, attempts: attempt }
      }
      const detail = await res.text().catch(() => '')
      console.warn('[radar-agent] Anthropic transient error, retrying', JSON.stringify({
        status: res.status, attempt, detail: detail.slice(0, 200),
      }))
      await sleep(retryWaitMs(res, attempt))
    } catch (err) {
      if (attempt === MODEL_MAX_ATTEMPTS) throw err
      console.warn('[radar-agent] Anthropic call threw, retrying', JSON.stringify({
        attempt, message: err?.message || String(err),
      }))
      await sleep(backoffMs(attempt, MODEL_RETRY_BASE_MS))
    }
  }
  // Unreachable — the loop always returns or throws on the last attempt.
  return { res: null, data: null }
}

// Count agent-sent replies in a window for a cap check. Single-table head
// count, so the PostgREST embedded-resource count bug doesn't apply.
async function countAgentReplies(db, adapter, { field, value, sinceIso }) {
  const { count } = await db.from(adapter.messagesTable)
    .select('id', { count: 'exact', head: true })
    .eq(field, value)
    .eq('source', AGENT_MESSAGE_SOURCE)
    .gte('created_at', sinceIso)
  return count || 0
}

/**
 * Generic per-channel agent turn.
 *
 * Thin wrapper over the real runner purely so every "agent stayed
 * silent" outcome leaves one structured, greppable log line. Skip
 * reasons used to return invisibly — the 2026-06-12 incident took
 * hours to diagnose because nothing said WHY the agent didn't reply.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} db
 * @param {object} adapter  channel adapter (see whatsappAdapter / instagramAdapter)
 * @param {object} ctx
 */
export async function runChannelAgent(db, adapter, ctx) {
  // MIA-REVIEW.3 — the turn fills this in so the decision row can name the
  // account Mia actually ACTED AS (the person-group primary after a phone
  // match or the email quiz), not just the contact the thread is bound to.
  // Mig 444: tools/stopReason/iterations land in agent_decisions.meta
  // (compacted by compactDecisionMeta) so a decision row can also say WHAT
  // the turn did, not just whether it replied. A rerun keeps appending to
  // the same trace — the row describes the whole customer-visible exchange.
  //
  // MIAMEASURE.1 — and what it cost: time, model calls, tokens, the model and
  // which message it answered (turn-measure.js). Started here so the clock
  // covers everything the customer waited through, reruns included.
  const trace = { actingContactId: null, tools: [], stopReason: null, iterations: 0, measure: newTurnMeasure(Date.now()) }
  // MIAFIRST.1 — one deadline for the whole turn, every pass of it.
  const deadlineMs = trace.measure.startedMs + TURN_DEADLINE_MS
  let result = await runChannelAgentInner(db, adapter, { ...ctx, deadlineMs }, trace)

  // Missed-inbound sweep: if the customer sent more while we were composing
  // (their webhook lost the concurrency claim and bailed), run another turn
  // so that message gets answered. Bounded; each re-run reads fresh history.
  let reruns = 0
  // MIABURST.1 — the pass wrote a reply, found a newer message before sending
  // it and had changed nothing, so the reply was not sent. Run again on the
  // whole history and answer once. This is one of the turn's reruns, and the
  // only draft the turn drops (keepDraft): every later pass sends what it writes.
  if (result?.handled === true && result.action === 'draft_dropped') {
    reruns++
    trace.measure.reruns = reruns
    trace.measure.draftsDropped = 1
    console.warn('[radar-agent] reply not sent, a newer message arrived: answering both at once', JSON.stringify({
      channel: adapter.name, conversationId: ctx?.conversationId || null,
    }))
    result = await runChannelAgentInner(db, adapter, { ...ctx, deadlineMs, keepDraft: true }, trace)
  }
  while (
    reruns < MAX_MISSED_INBOUND_RERUNS &&
    // MIAQUIET.1 — a turn that chose silence saw the same history a reply did,
    // so a message that landed while it ran is swept the same way.
    result?.handled === true && (result.action === 'reply' || result.action === 'no_reply') && result.lastInboundSeenIso
  ) {
    const answeredThroughIso = result.lastInboundSeenIso
    const missed = await hasInboundAfter(db, adapter, ctx?.conversationId, answeredThroughIso)
    if (!missed) break
    // MIAFIRST.1 — too little of the turn left to answer it well. The record
    // below says the turn read only as far as answeredThroughIso, which is how
    // the five-minute check knows this message still needs a turn.
    if (Date.now() > deadlineMs - RERUN_MIN_TIME_LEFT_MS) {
      console.warn('[radar-agent] missed-inbound rerun not started: the turn is out of time', JSON.stringify({
        channel: adapter.name, conversationId: ctx?.conversationId || null,
      }))
      break
    }
    reruns++
    trace.measure.reruns = reruns
    console.warn('[radar-agent] missed-inbound rerun', JSON.stringify({
      channel: adapter.name, conversationId: ctx?.conversationId || null, rerun: reruns,
    }))
    // MIAPREFILL.1 — tell the rerun what the last pass already answered, so
    // the missed message is placed after Mia's reply, not before it.
    result = await runChannelAgentInner(db, adapter, { ...ctx, deadlineMs, answeredThroughIso, keepDraft: true }, trace)
  }

  if (result?.handled === false) {
    console.warn('[radar-agent] no-reply', JSON.stringify({
      channel: adapter.name,
      conversationId: ctx?.conversationId || null,
      reason: result.reason || 'unknown',
      // MIAPREFILL.1 — nothing_to_answer names the newest row (source + type,
      // never its body) so a cause other than a STOP acknowledgement shows.
      ...(result.trailing ? { trailing: result.trailing } : {}),
    }))
  }

  // MIAGAPS.1 — every handoff is recorded with one of nine fixed categories:
  // the model's own for a handoff it asked for, the code word's for one the
  // turn made itself (a failure, a picture, a failed identity check).
  const handoffCategory = handoffCategoryOf(result)
  if (handoffCategory) trace.handoffCategory = handoffCategory

  // FEAT-AGENT-TRACE.1 — persist WHY (reply vs silent + reason) so the inbox
  // decision-trace can show it. Best-effort; never affects the turn.
  await recordAgentDecision(db, {
    channel: adapter.name,
    conversationId: ctx?.conversationId,
    // The acting (verified) account when the turn resolved one — that is the
    // contact whose data the read tools disclosed. Falls back to the thread's
    // contact for turns that never verified.
    contactId: trace.actingContactId || ctx?.contactId,
    locationId: ctx?.locationId,
    decision: result?.handled === true && result?.action === 'reply' ? 'reply' : 'silent',
    reason: result?.reason,
    meta: compactDecisionMeta(trace, {
      nowMs: Date.now(),
      // The newest customer message the turn saw (a reply or a chosen
      // silence carries it); the id is the message that started the turn.
      answeredThroughIso: result?.lastInboundSeenIso || null,
      messageId: ctx?.waMessageId || null,
    }),
  })

  return result
}

// Any REPLY-WORTHY inbound row newer than the last one the just-finished turn
// saw? MIAPREFILL.1 — a reaction or a photo landing mid-turn is not a reason
// to run again: a reaction is never answered (MIA-REVIEW.2), and media takes
// its own soft-handoff path in its own webhook, never the in_flight bail.
async function hasInboundAfter(db, adapter, conversationId, sinceIso) {
  if (!conversationId || !sinceIso) return false
  // VOICENOTE.1 — the channel's history columns, so a transcribed voice note
  // counts as the text it says (and a stale `pending` one as audio).
  const { data } = await db.from(adapter.messagesTable)
    .select(historyColumnsFor(adapter))
    .eq('conversation_id', conversationId)
    .eq('direction', 'inbound')
    .gt('created_at', sinceIso)
    .limit(20)
  return Array.isArray(data) && data.some((r) => isReplyWorthyInbound({ ...r, direction: 'inbound' }))
}

// AGENT-REARM.3 — did a human take this thread over since the turn began?
// Two signals: (1) the conversation's agent gate was flipped off (the inbox
// human-send route stamps a manual take-over), or (2) a HUMAN outbound landed
// after turn start (a staff reply mid-generation, before the gate flip
// committed). Either means Mia must stay quiet.
//
// MIA-HYGIENE.3 — this guard FAILS CLOSED: if it cannot establish that the
// thread is still Mia's, it reports a takeover and the reply is dropped. It
// used to return false on any failure, which aimed the uncertainty squarely at
// the outcome the guard exists to prevent. The failure modes are not
// symmetric: a dropped agent reply is recoverable (the handoff cooldown
// re-arms her, and the missed-inbound sweep re-runs the turn), while a second
// message landing on top of a human's is not, and it breaks the standing rule
// that a human-led thread belongs to the human. Richard, 2026-08-20.
//
// Note the supabase-js shape trap this also closes: a failed query RESOLVES as
// { data: null, error } instead of throwing, so a catch-only guard never saw a
// read failure at all — it was indistinguishable from "nobody took over".
export async function humanTookOverDuringTurn(db, adapter, conversationId, sinceIso) {
  if (!conversationId) return false
  try {
    // INBOX-REDESIGN.2.3 — agent_paused_at (mig 435) is a WhatsApp-only
    // column (instagram_conversations has no such column), so it's only
    // added to the select for the WhatsApp adapter — same guard as the
    // conv-select in runChannelAgentInner below and the adapter.name ===
    // 'whatsapp' branch already used for wa_card_sets further down this file.
    const isWhatsApp = adapter.name === 'whatsapp'
    const { data: conv, error: convError } = await db.from(adapter.conversationsTable)
      .select(isWhatsApp ? 'agent_active, agent_paused_at' : 'agent_active')
      .eq('id', conversationId)
      .single()
    if (convError) return takeoverCheckFailed(adapter, conversationId, 'conversation_read', convError)
    // A sticky pause mid-turn is also a takeover: Mia must not talk over an
    // operator who just paused the thread while she was generating.
    if (conv && (conv.agent_active === false || conv.agent_paused_at)) return true

    const { data: lastOut, error: lastOutError } = await db.from(adapter.messagesTable)
      .select(`${adapter.humanOutboundColumns || 'source'}, created_at`)
      .eq('conversation_id', conversationId)
      .eq('direction', 'outbound')
      .order('created_at', { ascending: false })
      .limit(1)
    if (lastOutError) return takeoverCheckFailed(adapter, conversationId, 'last_outbound_read', lastOutError)
    const row = Array.isArray(lastOut) ? lastOut[0] : null
    if (!row || !adapter.isHumanOutbound?.(row)) return false
    // Only a human message from THIS turn counts — an old human message with a
    // since-cooldown re-arm must not suppress the legitimately re-armed reply.
    return !sinceIso || !row.created_at || row.created_at >= sinceIso
  } catch (err) {
    return takeoverCheckFailed(adapter, conversationId, 'exception', err)
  }
}

// Log the drop loudly and report a takeover. A silently-dropped reply is the
// kind of thing that reads as "Mia ignored me" weeks later with nothing in the
// logs to explain it, so every fail-closed drop names its stage.
function takeoverCheckFailed(adapter, conversationId, stage, err) {
  console.warn('[radar-agent] takeover check failed — dropping reply', JSON.stringify({
    channel: adapter?.name || null,
    conversationId: conversationId || null,
    stage,
    error: String(err?.message || err || '').slice(0, 160),
  }))
  return true
}

async function runChannelAgentInner(db, adapter, ctx, trace = {}) {
  const { conversationId, locationId, recipient, contactId, connection, answeredThroughIso = null, voiceTranscript = null, deadlineMs = null, keepDraft = false } = ctx
  // MIABURST.1 — the tools THIS pass calls start here (the trace spans the turn).
  const passToolsFrom = Array.isArray(trace?.tools) ? trace.tools.length : 0
  // VOICENOTE.1 — a voice note the webhook transcribed clearly is the text it
  // says for the whole turn; any other voice note stays 'audio'.
  const voiceOk = ctx.messageType === 'audio' && voiceTranscript?.status === 'ok' && String(voiceTranscript.text || '').trim()
  const messageType = voiceOk ? 'text' : ctx.messageType
  const body = voiceOk ? String(voiceTranscript.text).trim() : ctx.body
  // VOICEREPLY.1 — a holding message sent before the history read answers the
  // live message, so the trigger there is the live message's type.
  const preHistoryVoice = ctx.messageType === 'audio' && typeof adapter.sendVoice === 'function'
    ? { kind: 'handoff', trace }
    : null

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return { handled: false, reason: 'no_api_key' }
  if (!conversationId || !locationId) return { handled: false, reason: 'missing_context' }

  // MIAORG.1 — Mia's settings are DEFAULTS <- the organisation's <- this
  // studio's (resolveAgentSettings; enabled/test_mode never come from the
  // org). A failed studio read is what it always was: no settings, so the gate
  // below answers 'disabled' and nothing is sent.
  const resolved = await resolveAgentSettings(db, locationId)
  const loc = resolved.ok ? resolved.location : null
  const settings = resolved.ok ? resolved.settings : null
  // TZ.5 — the studio's clock, from the row already in hand (no second read):
  // quiet hours with no stored tz, "today" in the prompt, and every time or
  // date the tools hand the model (toolCtx.zone). An invalid or NULL column is
  // Europe/Dublin (zoneOfLocation warns once for an invalid one).
  const zone = zoneOfLocation({ id: locationId, timezone: loc?.timezone })
  // Tripwire only — enabled+test_mode being live for everyone is the
  // documented invariant, not a bug. Logged once per process per location so
  // the half-configured state is greppable when an operator is surprised by it.
  warnLiveDespiteTestMode(locationId, settings)
  const branding = await getLocationBranding(db, locationId)
  // W1.M3b — the base prompt names the studio's membership source (its app
  // and payment page); a studio with none gets no app rules.
  // MIAORG.1 Task 5 — the source comes off the location row the settings
  // resolver already read (locations.membership_source, NOT NULL), through the
  // sanctioned mapper. No second read: a separate one could fail on its own
  // and answer `none`, flipping a Glofox studio to no-booking for a turn. A
  // failed location read never gets here with settings (the gate below says
  // 'disabled'). Tools, prompt and executors all use this one value.
  const membershipSource = loc?.membership_source ? providerFor(loc.membership_source) : noneSource
  // MIAORG.1 Task 5 — what Mia can do follows THIS studio (the thread's, the
  // locationId this turn is answered at), never the contact's home studio.
  // A provider without bookings gets the no-booking tool block and prompt.
  // MIAHATCH.2 — un1t.online never takes the Glofox booking tools, whatever
  // its `bookings` capability says (its own blocks come from planTurnTools).
  const canBook = threadTakesBookings(membershipSource)

  // Conversation state: kill switch + linked contact + verification.
  const nameCol = adapter.nameColumn
  // INBOX-REDESIGN.2.3 — agent_paused_at (mig 435) is a WhatsApp-only column;
  // instagram_conversations has no such column, so (like nameCol above) it's
  // only appended to the select for the WhatsApp adapter. Selecting it
  // unconditionally would 400 the whole conv fetch for every Instagram turn.
  const isWhatsApp = adapter.name === 'whatsapp'
  const { data: conv } = await db.from(adapter.conversationsTable)
    .select(`agent_active, agent_handed_off_at, contact_id, agent_verified_contact_id, agent_verified_at, agent_last_reply_at, agent_activity_notified_at, agent_verify_attempts, staff_owned_since${nameCol ? `, ${nameCol}` : ''}${isWhatsApp ? ', agent_paused_at, agent_chosen_location_id' : ''}`)
    .eq('id', conversationId)
    .single()

  // AGENT-REARM.2 — a potential re-arm (agent off) must know who sent the
  // thread's last outbound message: if it was a HUMAN, the customer is
  // replying to them and the agent must stay out regardless of cooldown.
  // Only queried when the agent is actually off, so the hot path pays nothing.
  let lastOutboundHuman = false
  if (conv?.agent_active === false) {
    const { data: lastOut } = await db.from(adapter.messagesTable)
      .select(adapter.humanOutboundColumns || 'source')
      .eq('conversation_id', conversationId)
      .eq('direction', 'outbound')
      .order('created_at', { ascending: false })
      .limit(1)
    const row = Array.isArray(lastOut) ? lastOut[0] : null
    lastOutboundHuman = !!(row && adapter.isHumanOutbound?.(row))
  }

  const decision = shouldAgentReply({
    settings,
    conversation: conv,
    message: { type: messageType, body },
    senderPhone: recipient,
    lastOutboundHuman,
    now: new Date(),
    zone,
  })
  // AGENT-REARM.1 — the cooldown released a handed-off thread: clear the
  // handoff stamp so the inbox queue and future turns agree the agent is
  // back on duty. Best-effort; the decision already treats it as active.
  if (decision.rearm) {
    try {
      const { error: rearmErr } = await db.from(adapter.conversationsTable)
        // INBOXFOLLOW.1 — Mia has the thread back, so it leaves "Mia needs help".
        // MIA-REVIEW.3 — handoff_escalated_at clears with the handoff stamp,
        // or the SLA sweep could only ever escalate this thread once, ever.
        .update({ agent_active: true, agent_handed_off_at: null, agent_verify_attempts: 0, handoff_escalated_at: null, handoff_requested_at: null })
        .eq('id', conversationId)
      if (rearmErr) logError('agent', 're-arm write failed; the next turn retries', { channel: adapter.name, conversationId, error: rearmErr.message })
    } catch (err) {
      logError('agent', 're-arm write threw; the next turn retries', { channel: adapter.name, conversationId, error: err?.message || String(err) })
    }
  }

  if (!decision.reply) {
    // Non-text message while the agent is on duty — acknowledge the
    // customer + flag a human rather than leave them hanging. Doesn't
    // disable the agent; a follow-up text re-engages it.
    // VOICENOTE.1 (Richard, 4 Nov 2026) — a voice note Mia cannot answer is a
    // REAL hand-off into the Agent hand-off queue, not the soft one that files
    // nothing. Switched off ('disabled') or no transcription keeps the soft one.
    const voiceReason = ctx.messageType === 'audio' ? VOICE_HANDOFF_REASON[voiceTranscript?.status] : null
    // It runs under the turn claim: handoff() switches Mia off, and doing that
    // while another turn (a text sent just before) is composing would make
    // that turn read a human take-over and drop its reply. With the claim
    // held elsewhere this returns in_flight and the webhook hands the voice
    // note to staff silently (VOICE_LOST_TURN_REASONS), so the text is still
    // answered.
    if (decision.onDuty && decision.reason === 'unsupported_type' && voiceReason) {
      const voiceClaim = await claimAgentTurn(db, adapter, conversationId)
      if (!voiceClaim) return { handled: false, reason: 'in_flight' }
      try {
        await handoff(db, adapter, {
          conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName,
          reason: VOICE_HANDOFF_TEXT[voiceReason],
          voice: preHistoryVoice,
        })
      } finally {
        await releaseAgentTurn(db, adapter, conversationId, voiceClaim)
      }
      return { handled: true, action: 'handoff', reason: voiceReason }
    }
    if (decision.onDuty && decision.reason === 'unsupported_type') {
      return await softHandoff(db, adapter, { conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName, lastReplyAt: conv?.agent_last_reply_at, voice: preHistoryVoice })
    }
    return { handled: false, reason: decision.reason }
  }

  // SAAS4-M2 — optional per-org HARD AI-spend cap (Richard 2026-07-19:
  // overage billing is the default soft band; only an operator-set hard
  // cap interrupts service). At cap: soft-handoff — holding message +
  // manager push, debounced, agent stays armed so raising the cap
  // re-engages it on the next inbound. Fails OPEN inside the helper.
  const aiCap = await getAiCapStatus({ locationId })
  if (aiCap.capped) {
    return await softHandoff(db, adapter, {
      conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName,
      lastReplyAt: conv?.agent_last_reply_at,
      reason: 'ai_cap',
      notify: {
        title: `${adapter.label} · agent paused (AI cap)`,
        body: `The org's monthly AI hard cap is reached (est. $${(aiCap.spendCents / 100).toFixed(2)} of $${(aiCap.capCents / 100).toFixed(2)}). The customer got the holding message — needs a human. Raise or clear the cap to resume Mia.`,
      },
    })
  }

  // INTEG-C3 — per-LOCATION prepaid wallet gate, beside (composing
  // with, never replacing) the per-ORG hard cap above: a tier-pinned
  // location whose monthly AI allowance is used up AND whose wallet is
  // empty soft-pauses Mia. Same shape as ai_cap — the check runs at
  // turn-START, so a turn already in flight always FINISHES its reply
  // before the next inbound hits this pause; softHandoff keeps the
  // agent armed (a top-up re-engages it on the next inbound) and its
  // debounce keeps a message burst to ONE holding message. Unpinned
  // locations answer 'unpinned' → byte-identical old behaviour.
  // Fail-open on any error (checkSpend never throws; belt-and-braces).
  try {
    const walletSpend = await checkSpend(db, locationId, 'ai_message', 'ai')
    if (!walletSpend.allow) {
      return await softHandoff(db, adapter, {
        conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName,
        lastReplyAt: conv?.agent_last_reply_at,
        reason: 'wallet_empty',
        notify: {
          title: `${adapter.label} · agent paused (wallet empty)`,
          body: 'The location\'s monthly AI allowance is used up and the prepaid wallet is empty. The customer got the holding message — needs a human. Top up the wallet to resume Mia.',
        },
      })
    }
  } catch { /* fail open — never let billing silence Mia */ }

  // Concurrency claim — stop two near-simultaneous inbound messages from
  // both running a turn on this thread (double reply / double spend /
  // verify race). The loser bails; the winner reads fresh history (which
  // already includes the burst), so nothing is lost.
  let claimStamp = await claimAgentTurn(db, adapter, conversationId)
  if (!claimStamp) return { handled: false, reason: 'in_flight' }
  // AGENT-REARM.3 — remember when this turn began so we can tell, just before
  // sending, whether a human took the thread over WHILE the model was thinking.
  const turnStartIso = new Date().toISOString()

  try {
    // Newest rows first then reversed — ascending+limit returns the OLDEST
    // rows, which would freeze the agent's view at the start of the
    // conversation once a thread outgrows the cap (latent amnesia v2).
    // `source` lets the builder find the previous pass's own reply on a rerun
    // (both message tables carry it).
    const { data: historyDesc } = await db.from(adapter.messagesTable)
      .select(historyColumnsFor(adapter))
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(MAX_HISTORY * 2)
    const history = (historyDesc || []).slice().reverse()
    // VOICEREPLY.1 — the newest inbound this turn answers is a voice note, so
    // the reply (or the holding message) goes out by voice where the channel
    // can (WhatsApp). A typed message after it makes the reply text.
    // Review I3: only when a voice reply could actually go (mode, test numbers,
    // a voice), so the spoken-reply prompt line never shapes a text reply.
    // VOICESTUDIO.1 — the gate itself runs once the turn knows which studios
    // the person is a member at (below), so a studio without voices can borrow
    // the voices of one they belong to; until then the reply is text.
    const voiceInbound = typeof adapter.sendVoice === 'function' && isVoiceTrigger({ historyRows: history })
    let voiceTrigger = false
    let voiceLocationId = null
    // Newest inbound this turn will have seen — the wrapper's missed-inbound
    // sweep compares against it after the reply goes out.
    const lastInboundSeenIso = (historyDesc || []).find((m) => m.direction === 'inbound')?.created_at || null

    // MIAPREFILL.1 — never a request that ends on an assistant turn (Sonnet 5
    // 400s it as prefill). 'nothing_to_answer' = the newest turn is the
    // studio's own (e.g. the STOP acknowledgement): stay silent, no API call.
    // Decided from history alone, BEFORE onEngage, so a silent turn never
    // shows the customer a read receipt and "typing…" followed by nothing.
    // `trailing` (source + type, no body) goes to the wrapper's no-reply line.
    const { messages, reason: historyReason, trailing } = buildReplyTurnMessages(history || [], {
      maxMessages: MAX_HISTORY,
      answeredThroughIso,
      // MIAHISTORYDATES.1 — earlier days carry their date, on the studio's clock.
      zone,
      // MIAVIEW.1 — a studio message that was not hers says whose it was.
      channel: adapter.name,
    })
    if (historyReason) return { handled: false, reason: historyReason, ...(trailing ? { trailing } : {}) }

    // The agent WILL run a turn now — let the channel show read + typing while
    // Claude thinks. Best-effort; never blocks or fails the turn.
    try { await adapter.onEngage?.(ctx) } catch { /* cosmetic only */ }

    // Cost / abuse ceilings, cheapest check first. The per-location daily
    // cap stops a runaway across all threads; the per-conversation hourly
    // cap catches a single chatty/looping sender.
    const limits = resolveLimits(settings)
    const locReplies = await countAgentReplies(db, adapter, { field: 'location_id', value: locationId, sinceIso: startOfUtcDayIso() })
    if (locReplies >= limits.locDay) {
      // Dead air the customer can't see: no holding message (the cap is a
      // cost ceiling, not an escalation) and Mia stays silent for EVERY
      // thread at this location until UTC midnight. Page managers once a day
      // so the cap can be raised instead of the silence going unnoticed.
      await notifyDeadAir(db, adapter, {
        locationId, conversationId, reason: 'location_daily_cap',
        sinceIso: startOfUtcDayIso(),
        title: `${adapter.label} · agent paused (daily cap)`,
        body: `Mia has hit this location's daily reply cap (${limits.locDay}) and is silent until midnight UTC. Customers are not being answered — raise the cap in Settings → Customer agent, or reply manually.`,
      })
      return { handled: false, reason: 'location_daily_cap' }
    }

    const convReplies = await countAgentReplies(db, adapter, { field: 'conversation_id', value: conversationId, sinceIso: hoursAgoIso(1) })
    if (convReplies >= limits.convHour) {
      // Abnormal volume to one person in an hour — loop or abuse. Hand off
      // to a human rather than keep burning the model.
      await handoff(db, adapter, { conversationId, locationId, recipient, contactId, connection, reason: 'rate_limited: hourly agent-reply cap hit', settings, brand: branding.companyName })
      return { handled: true, action: 'handoff', reason: 'rate_limited' }
    }

    // AGENT-AUTH.1 + .2 — identity resolution. On a trusted channel (WhatsApp)
    // the SIM-bound sender number pre-verifies the contact. AGENT-AUTH.2 makes
    // that LINK-AWARE: a number on several contacts that are all ONE linked
    // Person (incl. the thread's) verifies rather than bailing to the
    // email+surname quiz. A number genuinely shared by two different people
    // stays ambiguous → quiz. Instagram has no phone, so its adapter doesn't
    // set trustsSenderIdentity and the question flow stands there — but a
    // still-fresh prior verification is honoured on both channels.
    // PERSON-ACCT.6 — the ACTING account is the verified contact itself (the
    // thread's own row on the phone lane, the quiz's matched row on the other),
    // never the person group's display primary. Reads span the whole group
    // anyway (person-accounts.js), so the acting id only has to be the ANCHOR.
    let preverifiedContactId = null
    let phoneMatches = null
    // WA-BSUID.2 — `recipient` is a business-scoped user id, not a phone, for
    // a sender who hides their number: there is no phone to match on, so the
    // ordinary verification questions stand (as on Instagram).
    if (adapter.trustsSenderIdentity && conv?.contact_id && recipient && !isBsuid(recipient)) {
      const bare = String(recipient).replace(/^\+/, '')
      const { data: matches } = await db.from('contacts')
        .select('id')
        .eq('location_id', locationId)
        .or(`wa_phone.eq.${bare},wa_phone.eq.+${bare},phone.eq.${bare},phone.eq.+${bare}`)
        .limit(20)
      phoneMatches = matches || []
    }

    // Resolve person-group membership + primary for every contact id in play
    // (thread contact, phone matches, any stored verification) in one batch, so
    // linked duplicates collapse to a single identity + the canonical primary.
    const { groupOf, primaryOf } = await personGroupResolver(db, [
      conv?.contact_id,
      conv?.agent_verified_contact_id,
      ...(phoneMatches || []).map((m) => m.id),
    ])

    if (adapter.trustsSenderIdentity && conv?.contact_id && phoneMatches) {
      const verdict = resolveAutoVerify({
        trusted: true,
        conversationContactId: conv.contact_id,
        matches: phoneMatches,
        groupOf,
      })
      // PERSON-ACCT.6 — stamp the RAW verified contact. Both lanes now stamp
      // and act on the same thing; before this the phone lane stamped the
      // group's display primary while the quiz stamped its raw match, so the
      // stored verification meant two different things depending on how it
      // was earned.
      preverifiedContactId = verdict?.actingContactId || null
      if (preverifiedContactId && conv.agent_verified_contact_id !== preverifiedContactId) {
        await db.from(adapter.conversationsTable).update({
          agent_verified_contact_id: preverifiedContactId,
          agent_verified_at: new Date().toISOString(),
        }).eq('id', conversationId)
      }
    }

    // AGENT-AUTH.3 — a number linked to more than one PERSON can't be
    // auto-identified (one ungrouped duplicate is enough to trip it, and we
    // can't always dedupe). Tell the prompt so Mia asks WHICH account (by email)
    // with context instead of the blind email+surname quiz. Duplicate rows
    // already linked as one Person collapse to a single person and don't trip
    // this. The prompt only acts on it when the sender isn't already verified.
    const multipleAccounts = distinctPersonCount(phoneMatches, groupOf) >= 2

    // MIAKNOWLEDGE.1 — a failed read is retried once and logged; it used to
    // become "no knowledge" in silence (the prompt then hands off every
    // factual question). The turn still runs: refusing it would lose the reply.
    const knowledgeRead = await readAgentKnowledge(db, locationId, 'reply', { shareClassNotes: true })
    const knowledge = knowledgeRead.ok ? knowledgeRead.rows : []

    // A still-fresh prior verification, re-read from the stamp.
    // PERSON-ACCT.6 — used AS STAMPED (no primary remap; see the phone lane
    // above), but only once we know the contact still exists: a merge deletes
    // the losing row, and a stamp naming a deleted contact would otherwise
    // authorise the turn against an id no read can answer for. A positive
    // "no row" clears it → the customer re-verifies. An ERROR does not: an
    // unreadable contacts row is an infrastructure failure, not proof the
    // contact is gone, and re-quizzing a verified member over a transient
    // read is a louder failure than carrying the stamp one more turn.
    let storedVerifiedContactId = null
    if (!preverifiedContactId && conv?.agent_verified_contact_id && isVerificationFresh(conv?.agent_verified_at)) {
      const { data: stampedContact, error: stampedErr } = await db.from('contacts')
        .select('id')
        .eq('id', conv.agent_verified_contact_id)
        .maybeSingle()
      storedVerifiedContactId = stampedErr
        ? conv.agent_verified_contact_id
        : (stampedContact?.id || null)
    }

    // Acting contact for this turn (a phone/link-preverified id, else a
    // still-fresh prior verification). Resolved once and reused by the tool
    // context; the prompt's name block asks a DIFFERENT question (below).
    const resolvedVerifiedContactId = preverifiedContactId || storedVerifiedContactId

    // Known-contact awareness — if the linked contact already has a name/email
    // on file, tell the prompt so Mia never re-asks for them (the 2026-07-06
    // known-lead case). Best-effort; a missing contact just omits the block.
    //
    // PERSON-ACCT.6 — DISPLAY, NOT ACTING. These two are deliberately
    // different questions and must not be "unified": which name to greet a
    // person by is the display/outreach question `pickPrimary` (person-links)
    // exists to answer, so a VERIFIED person resolves through their group's
    // primary here — unchanged by this task. Which account the agent reads and
    // writes is the acting question, and that now stays on the verified contact
    // (`resolvedVerifiedContactId`), because the primary is ranked for outreach
    // and routinely holds none of the person's activity. An unverified thread
    // keeps greeting from its OWN contact rather than a group primary: we have
    // not established who is typing, and a wrongly-grouped link would put
    // someone else's first name in the greeting.
    let knownContact = null
    const promptContactId = resolvedVerifiedContactId
      ? resolveActingContactId({ contactId: resolvedVerifiedContactId, groupOf, primaryOf })
      : (conv?.contact_id || contactId || null)
    if (promptContactId) {
      const { data: kc } = await db.from('contacts')
        .select('first_name, email')
        .eq('id', promptContactId)
        .maybeSingle()
      if (kc) {
        knownContact = {
          firstName: String(kc.first_name || '').trim() || null,
          hasEmail: !!String(kc.email || '').trim(),
        }
      }
    }

    // TRIALDONE.6 — a trial finisher replying to the studio's trial-done
    // opener: the studio's brief (trial_done.mia_instruction, filled) rides the
    // uncached suffix so Mia helps them choose an offer. Read once per turn,
    // only where the thread's studio has trial_done on (a studio-only key) and
    // the thread has a contact. Never throws: a failed read is no brief.
    const trialDoneContactId = conv?.contact_id || contactId || null
    const trialDoneLine = settings?.trial_done?.enabled === true && trialDoneContactId
      ? await trialDoneLineFor(db, { locationId, contactId: trialDoneContactId, nowMs: Date.now(), settings, studioName: loc?.name || branding.companyName || null, zone })
      : null

    // PIPEBUILD.6-1 — the offer board this person is on (stage, day, entry,
    // the studio's notes). Uncached suffix; never throws (null on any failure).
    const boardContextContactId = conv?.contact_id || contactId || null
    const boardContextLine = boardContextContactId
      ? await describeContactBoard(db, { locationId, contactId: boardContextContactId, nowMs: Date.now(), zone })
      : null

    // CACHE.2 — content blocks with a cache breakpoint on the location-stable
    // prefix (base prompt + knowledge). Caches cumulatively after the tool
    // block; the volatile suffix (today + identity override) stays uncached.
    // MIAHATCH.2 — these are TODAY's options; a turn whose plan is not today's
    // block adds the plan's (settleTurn below).
    // MIATIME.1: the turn's one clock. The prompt's date, time and tomorrow
    // and every class row's day (toolCtx.nowMs) are counted from this instant,
    // so they cannot disagree when a turn runs across midnight; and the
    // prompt's uncached suffix is the same bytes on every call of the turn.
    const turnClockMs = Date.now()
    // MIARESULT.1 — what was asked for in this chat and the team has not
    // decided: read once, from the turn's clock, into the uncached suffix.
    const openRequests = await openRequestsBlockFor(db, { conversationId, nowMs: turnClockMs, zone })
    const systemOpts = {
      voiceReply: false, // VOICESTUDIO.1 — set by the voice gate below
      businessName: branding.companyName,
      locationName: loc?.name || null,
      agentName: settings?.agent_name || DEFAULTS.agent_name,
      membershipUrl: settings?.membership_signup_url || null,
      // MIAORG.1 Task 5 — a studio without bookings gets the no-booking
      // rules (timetable only, booking link or the team). A Glofox studio's
      // prompt is byte-identical to before (bookings true ignores bookingUrl).
      // MIAEVALS.2 — membershipSource, bookings and bookingUrl, from the one
      // function the eval runner calls too.
      ...threadPromptOptions(membershipSource, { bookingUrl: settings?.booking_url || null }),
      tone: settings?.tone || null,
      extraRules: settings?.extra_rules || null,
      knowledge: knowledge || [],
      // MIA-CARDS.1 — card sets are WhatsApp-only (Instagram has no carousel
      // surface), so only the WhatsApp prompt lists them. Lives on the raw
      // location settings blob, NOT settings.customer_agent — the inbox
      // composer shares the same sets.
      cardSets: adapter.name === 'whatsapp' ? (loc?.settings?.wa_card_sets || []) : [],
      today: dayStrIn(turnClockMs, zone),
      nowMs: turnClockMs,
      zone,
      // Tell the model "already verified — don't re-ask" for a phone match OR a
      // still-fresh prior (quiz) verification, so a returning member isn't
      // re-quizzed inside the 30-day window. (Tools already honour the stored
      // verification via toolCtx; this closes the prompt-side gap.)
      identityPreverified: !!preverifiedContactId || isVerificationFresh(conv?.agent_verified_at),
      // AGENT-AUTH.3 — number linked to >1 person → ask which account by email.
      multipleAccounts,
      knownContact,
      trialDoneLine,
      boardContextLine,
      openRequestsBlock: openRequests,
    }

    // EFFORT.1 — operator-tunable reasoning effort (defaults to `medium`, one
    // notch below the API's `high` default) for this short transactional turn.
    const agentEffort = resolveAgentEffort(settings?.effort)
    const verifyFailThreshold = resolveVerifyFailHandoff(settings)

    // Tool-execution context. verifiedContactId is mutable: verify_identity
    // both stamps the DB and updates this so later tools in the same turn
    // see the verification immediately. channel records which surface a
    // pause/cancel request came from; nameHint lets the email-path identity
    // check accept a surname already shown in the customer's channel name.
    const toolCtx = {
      db,
      conversationId,
      conversationsTable: adapter.conversationsTable,
      contactId: conv?.contact_id || contactId || null,
      // Only honour a prior verification if it's still fresh — a stale one
      // (handle changed hands) forces the customer to re-verify.
      verifiedContactId: resolvedVerifiedContactId,
      locationId,
      // TZ.5 — the studio's zone: class labels and event "today" in the tools.
      zone,
      // MIATIME.1: the turn's clock, the one the prompt is rendered from.
      nowMs: turnClockMs,
      channel: adapter.name,
      // MIASTOP.1: the sender's own number, for the one tool that acts on it
      // (stop_marketing_messages closes the studio's row for every contact
      // with this number). WhatsApp only, and never a business-scoped user id:
      // that is an address to reply to, not a number to match contacts on.
      senderPhone: isWhatsApp && recipient && !isBsuid(recipient) ? String(recipient) : null,
      nameHint: (nameCol && conv?.[nameCol]) || null,
      // AGENT-HANDS.1 — booking tools read the autonomy mode +
      // consultation type from the agent settings blob.
      settings,
      // MIAORG.1 Task 5 — the studio's booking capability and membership
      // source: the executors refuse a booking-system tool where canBook is
      // false, and list_upcoming_classes reads un1t_events at un1t.online.
      canBook,
      membershipSourceKey: membershipSource.key,
      // MIACONSULT.1 — dates list_consultation_slots returned this turn, so
      // book_consultation only books a day that was offered (earlier turns are
      // read back from agent_decisions).
      consultationDatesListed: new Set(),
    }
    // MIA-REVIEW.3 — surface the acting account to the decision log.
    trace.actingContactId = toolCtx.verifiedContactId || null

    // MIAHATCH.1 — which studios is this person a member of, and may this
    // studio's Mia answer for them? WhatsApp only (Instagram has no phone to
    // gate on and leaves memberStudios undefined). The anchor is the acting
    // account, else the thread's contact; no anchor or no organisation means
    // no resolution, which is today's thread-studio behaviour. The resolver
    // never throws; a failed read is { studios: [], readFailed: true } and the
    // dispatch below treats it exactly like no resolution.
    // MIAASKSTUDIO.1 — the studio the customer named on this thread, if any;
    // answerableStudios reads it only when their memberships do not decide.
    let chosenStudioId = isWhatsApp ? conv?.agent_chosen_location_id || null : null
    const resolveTurnMemberStudios = async (anchorContactId) => {
      if (!isWhatsApp || !anchorContactId || !loc?.organization_id) return undefined
      try {
        const resolution = await resolveMemberStudios(db, {
          anchorContactId,
          threadLocationId: locationId,
          organizationId: loc.organization_id,
          senderPhone: recipient,
        })
        return resolution && !resolution.readFailed ? { ...resolution, chosenLocationId: chosenStudioId } : resolution
      } catch { return undefined }
    }
    const applyMemberStudios = (resolution) => {
      // No resolution (e.g. after verify the acting account has no anchor or
      // the call threw) CLEARS an earlier one: it was anchored on a different
      // contact and must not keep deciding this turn.
      if (!resolution) {
        toolCtx.memberStudios = undefined
        trace.memberStudios = null
        return
      }
      toolCtx.memberStudios = resolution
      // The decision row records the LATEST resolution (a failed read records none).
      trace.memberStudios = resolution.readFailed ? null : resolution.studios
    }
    applyMemberStudios(await resolveTurnMemberStudios(resolvedVerifiedContactId || conv?.contact_id))

    // VOICEREPLY.1 / VOICESTUDIO.1 — the newest inbound is a voice note: can
    // the reply go by voice, and whose voices speak it (the thread studio's,
    // else a studio the person is an active member at)? A refusal is recorded
    // on the decision row (meta.voice), so a text reply to a voice note always
    // says why. It used to record nothing when this gate said no.
    if (voiceInbound) {
      const memberLocationIds = memberVoiceLocationIds(toolCtx.memberStudios)
      let gate = { possible: true, voiceLocationId: locationId }
      if (typeof adapter.voiceReplyPossible === 'function') {
        try {
          gate = (await adapter.voiceReplyPossible(db, { locationId, recipient, memberLocationIds })) || { possible: false, reason: 'unknown' }
        } catch {
          gate = { possible: false, reason: 'settings_unreadable' }
        }
      }
      voiceTrigger = gate.possible === true
      voiceLocationId = voiceTrigger ? (gate.voiceLocationId || locationId) : null
      if (!voiceTrigger) trace.voice = { sent: false, reason: gate.reason || 'unknown' }
      systemOpts.voiceReply = voiceTrigger
    }

    // MIAHATCH.2 — the turn's tool block from the studios this sender may be
    // answered for (turn-studios.js). Today's block (a studio answering its
    // own member, nobody answerable, Instagram, no resolution) sends exactly
    // today's request and leaves toolCtx.turn unset; any other sets
    // toolCtx.turn, toolCtx.glofoxLocationId (the Glofox studio the Glofox
    // executors run at) and the prompt the block needs. actionStudio is
    // another studio's resolved settings (booking_mode, booking_url, copy);
    // voice, quiet hours and caps stay this thread's.
    const actionStudios = createActionStudios(db, { threadLocationId: locationId, threadSettings: settings, threadZone: zone, threadLocationSettings: loc?.settings ?? null })
    // MIAFLOW.1 — the thread studio's booking Flow (locations.settings.whatsapp_flow),
    // offered per block (bookingFlowOffered); tools, prompt and executor agree.
    const flowConfig = loc?.settings?.whatsapp_flow || null
    toolCtx.actionStudio = actionStudios.settings
    let plan
    let system
    const planArgs = () => ({
      memberStudios: toolCtx.memberStudios,
      threadLocationId: locationId,
      threadProvider: membershipSource,
      channel: adapter.name,
    })
    const applyPlan = (p) => {
      plan = p
      toolCtx.turn = turnForPlan(p, adapter.name)
      toolCtx.glofoxLocationId = p.glofoxLocationId
      toolCtx.bookingFlow = {
        offered: bookingFlowOffered({ channel: adapter.name, canBook, block: p.block, flowConfig, contactId: toolCtx.contactId }),
        config: flowConfig,
      }
    }
    // Plan the turn and build its system blocks together, so the tools and the
    // prompt always describe the same block. A prompt that cannot be built
    // (promptOptionsForPlan threw) drops the turn to today's block: never the
    // un1t tools with today's prompt. `keepIfKey`: a re-plan whose key (block,
    // named un1t studio, facts studios) is unchanged keeps the system it has.
    // MIAFIX.1 (8) — the organisation's other studios, read once per turn
    // (null on a failed read, logged: the turn goes without their links).
    let orgStudioLinks
    // The plan's own prompt options, kept so the system can be built again
    // from the same plan when only systemOpts changed (MIAVIEW.1).
    let planExtra = null
    const buildSystem = () => {
      const otherStudiosBlock = otherStudiosBlockFor(orgStudioLinks, plan)
      const studioChoiceBlock = buildStudioChoiceBlock(plan.studioChoices)
      system = buildCachedSystem({
        ...(planExtra && !plan.sameAsToday ? { ...systemOpts, ...planExtra } : systemOpts),
        ...(otherStudiosBlock ? { otherStudiosBlock } : {}),
        ...(studioChoiceBlock ? { studioChoiceBlock } : {}),
        bookingFlow: toolCtx.bookingFlow?.offered === true,
      })
    }
    const settleTurn = async ({ keepIfKey } = {}) => {
      let next = await resolveTurnPlan(planArgs(), actionStudios)
      if (keepIfKey !== undefined && planKey(next) === keepIfKey) {
        applyPlan(next)
        return
      }
      let extra = null
      if (!next.sameAsToday) {
        try {
          extra = await promptOptionsForPlan(db, next, actionStudios, { conversationId, channel: adapter.name })
        } catch (err) {
          logWarn('mia-un1t', 'turn prompt options failed; using the today block', { block: next.block, errClass: err?.name })
          next = todayPlan(planArgs())
        }
      }
      applyPlan(next)
      if (orgStudioLinks === undefined) orgStudioLinks = await readOrgStudioLinks(db, { organizationId: loc?.organization_id || null, threadLocationId: locationId }, actionStudios)
      planExtra = extra
      buildSystem()
    }
    await settleTurn()

    // MIAVIEW.1 — a member who is verified as the turn starts has their
    // upcoming bookings read once, here, and put in the prompt's uncached
    // suffix: half her replies used to spend a whole model round trip asking
    // for this list. It is the tool's own executor behind the tool loop's own
    // refusals (a member of another studio only, a tool this turn's studio
    // cannot run), so nothing is shown that a call would not have returned.
    // Never throws and never holds the turn longer than its own short wait;
    // an answer that is not certain shows nothing and she calls the tool.
    const bookingsInView = await bookingsInViewBlockFor({
      verified: !!toolCtx.verifiedContactId,
      offered: toolsForPlan(plan, { bookingFlow: toolCtx.bookingFlow?.offered === true }).some((t) => t?.name === BOOKINGS_IN_VIEW_TOOL),
      locationId,
      read: async () => {
        if (BOOKING_SYSTEM_TOOL_NAMES.has(BOOKINGS_IN_VIEW_TOOL)
          && toolCtx.memberStudios && !toolCtx.memberStudios.readFailed
          && otherStudioOnly(toolCtx.memberStudios.studios, locationId)) return null
        const execCtx = await executorCtxFor(BOOKINGS_IN_VIEW_TOOL, {}, toolCtx, actionStudios)
        if (!execCtx || refuseToolForTurn(BOOKINGS_IN_VIEW_TOOL, execCtx)) return null
        return executeBookingTool(BOOKINGS_IN_VIEW_TOOL, {}, execCtx)
      },
    })
    if (bookingsInView) {
      systemOpts.bookingsInViewBlock = bookingsInView
      // The decision row says the list was in front of her, so a reply that
      // names a booking without a tool call is not read as a guess.
      trace.bookingsInView = true
      buildSystem()
    }
    // The list belongs to the account and the studios it was read for. A
    // verify or a studio choice later in the turn can change either, so the
    // list is taken out and the system built again without it; from there she
    // reads bookings with the tool. True when there was a list to take out.
    const dropBookingsInView = () => {
      if (!systemOpts.bookingsInViewBlock) return false
      systemOpts.bookingsInViewBlock = null
      return true
    }

    // MIAASKSTUDIO.1 — choose_studio: match the name against this turn's
    // choices, keep it on the conversation, and re-plan with it. A failed
    // write still re-plans this turn (the customer is answered now) and is
    // logged; the next turn simply asks again.
    const chooseStudio = async (input) => {
      if (!plan?.studioChoices) {
        return { error: 'not_needed', message: 'You already know which studio this is. Carry on.' }
      }
      const match = matchStudioChoice(plan.studioChoices, input?.studio)
      if (!match) {
        return { error: 'unknown_studio', message: 'That is not one of the listed studios. Ask them to pick one.', options: plan.studioChoices.map((c) => c.name) }
      }
      const { error: chooseErr } = await db.from(adapter.conversationsTable)
        .update({ agent_chosen_location_id: match.locationId })
        .eq('id', conversationId)
      if (chooseErr) logError('mia-un1t', 'chosen studio not stored', { locationId, op: 'choose_studio', code: chooseErr.code ?? null })
      chosenStudioId = match.locationId
      if (toolCtx.memberStudios && !toolCtx.memberStudios.readFailed) {
        applyMemberStudios({ ...toolCtx.memberStudios, chosenLocationId: chosenStudioId })
      }
      trace.chosenStudioId = chosenStudioId
      await settleTurn(dropBookingsInView() ? {} : { keepIfKey: planKey(plan) })
      return { chosen: match.name, message: `Saved: they mean ${match.name}. You now have ${match.name}'s tools: carry on with what they asked for.` }
    }

    let verifyFails = conv?.agent_verify_attempts ?? 0
    // MIA-CREDITS.1 — set when book_class pre-flights to no_credits; the
    // turn ends in a deterministic handoff (script + park + manager push).
    let noCreditsHandoff = false
    // PERSON-ACCT.7 — set when book_class finds two live accounts and refuses
    // to guess; same deterministic-handoff posture as no_credits.
    let accountConflictHandoff = false
    // MIAFIX.1 (6) — send_purchase_link found a payment link already open for a
    // DIFFERENT product: the thread goes to the team in this turn, the customer
    // reads the tool's operator-editable open text (purchase_link_open_text).
    let purchaseLinkOpenHandoff = null
    let modelText = ''
    // A stop_reason / tool outcome that must NOT become a customer reply.
    // Set inside the loop, actioned as a soft handoff just after it.
    let stopFailure = null
    try {
      let iterations = MAX_TOOL_ITERATIONS
      let done = false
      let claimLost = false
      let maxTokens = MODEL_MAX_TOKENS
      let raisedTokenCap = false
      // The tool_result block currently carrying the intra-turn cache
      // breakpoint — moved forward each iteration so we stay inside the
      // 4-breakpoint cap (the tool block + stable system block hold two).
      let cachedToolResult = null
      // Per-tool throw counter: one bad call is recoverable, the same tool
      // failing twice in a turn is not.
      const toolThrows = new Map()
      // MIAMODEL.1 — a thinking block may go back only under the prompt and
      // tools it was made under. A verify or a studio choice re-plans the
      // turn; the watch then leaves the earlier thinking out of the request.
      const prefixWatch = createPrefixWatch()
      while (iterations-- > 0 && !done) {
        // MIAHATCH.2 — the block this request sends (a verify mid-turn can
        // change it for the next iteration; the last one sent wins).
        trace.toolBlock = plan.block
        const tools = toolsForPlan(plan, { bookingFlow: toolCtx.bookingFlow?.offered === true })
        prefixWatch.beforeRequest({ system, tools, messages })
        // SAAS4-M1 — metered via the shared wrapper (source: mia_auto_reply);
        // each tool-loop iteration is one API call and one usage event.
        const callStartedMs = Date.now()
        let modelCall = null
        try {
          modelCall = await callAgentModel(
            {
              model: AGENT_MODEL,
              max_tokens: maxTokens,
              thinking: AGENT_THINKING,
              output_config: { effort: agentEffort },
              system,
              messages,
              tools,
            },
            { apiKey, locationId, source: 'mia_auto_reply' },
            {
              // Heartbeat before every attempt (not just every iteration) so a
              // retry chain can't drift past STALE_CLAIM_MS either.
              beforeAttempt: async () => {
                const beat = await heartbeatAgentTurn(db, adapter, conversationId, claimStamp)
                if (!beat) return false
                claimStamp = beat
                return true
              },
              deadlineMs,
            },
          )
        } finally {
          // MIAMEASURE.1 — counted whether the call answered, failed or threw
          // (a throw means every attempt was made). A call given up before
          // its first request, because the claim was lost, is not a call.
          const attemptsMade = modelCall ? modelCall.attempts : MODEL_MAX_ATTEMPTS
          if (attemptsMade > 0) {
            noteModelCall(trace.measure, {
              model: AGENT_MODEL, effort: agentEffort, ms: Date.now() - callStartedMs,
              attempts: attemptsMade, usage: modelCall?.data?.usage || null,
            })
          }
        }
        const { res, data, aborted, timedOut } = modelCall
        if (aborted) { claimLost = true; break }
        // MIAFIRST.1 — out of time before this call could start (or be tried
        // again). Whatever the turn's tools already did stands; nothing the
        // model wrote is sent. Soft hand-off below, under its own reason.
        if (timedOut) { stopFailure = 'turn_deadline'; break }
        if (!res.ok) {
          const errBody = await res.text().catch(() => '')
          console.error('[radar-agent] Anthropic error', res.status, errBody)
          await noteModelFailure(trace, adapter, {
            kind: 'model_error',
            status: res.status,
            attempts: MODEL_MAX_ATTEMPTS,
            message: errBody || `HTTP ${res.status}`,
            conversationId,
          })
          // COMMS-AUDIT 2026-07-10 — a model outage must not mean dead air:
          // send the holding message + page managers via the soft-handoff
          // path (its agent_last_reply_at debounce keeps webhook retries /
          // message bursts to ONE holding message). The agent stays armed,
          // so it resumes as soon as the API recovers.
          return await softHandoff(db, adapter, {
            conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName,
            lastReplyAt: conv?.agent_last_reply_at,
            reason: 'model_error',
            notify: modelFailureNotify(adapter),
          })
        }
        const content = data.content || []
        // Mig 444 — decision-log trace: last stop_reason wins (it's the one
        // that ended the turn); iterations count actual API responses.
        trace.stopReason = data.stop_reason || null
        trace.iterations += 1

        if (data.stop_reason === 'tool_use') {
          messages.push({ role: 'assistant', content })
          const toolResults = []
          let toolFailed = null
          // MIA-CREDITS.1 — a book_class pre-flight that found no balance;
          // checked after the loop so the thread hands off deterministically.
          for (const block of content) {
            if (block.type !== 'tool_use') continue
            // Mig 444 — record the call before executing so even a thrown
            // executor leaves its footprint in the decision trace.
            trace.tools.push({ name: block.name, input: block.input || {} })
            // A THROWN executor (dynamic-import failure, an unexpected
            // TypeError) used to abort the turn through the outer catch and
            // page managers with "model API failure" copy while Anthropic was
            // fine. Hand the failure back to the model as an is_error
            // tool_result instead, so it can retry or hand off in its own
            // words; ops keep the real signal in the log line.
            let result
            try {
              // MIAASKSTUDIO.1 — the customer named their studio: keep it and
              // re-plan, so that studio's tools arrive from the next iteration.
              if (block.name === CHOOSE_STUDIO_TOOL_NAME) {
                toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(await chooseStudio(block.input || {})) })
                continue
              }
              // MIAORG.1 Task 5 — a booking-system tool named at a studio
              // without one (never offered there, so the model invented it)
              // is refused before any executor runs: no Glofox call, no read.
              //
              // MIAHATCH.1 — a person whose only live membership is at another
              // studio Mia cannot answer for: the booking-system and account
              // tools would read THIS studio's Glofox columns and report "no
              // membership", true of the studio and false of the person.
              // Answer with the studio's name instead, before any executor
              // (and before the no-booking refusal) runs. A failed or absent
              // resolution never reaches here: today's behaviour exactly.
              // Only once verified: unverified, the executor path below
              // answers not_verified and reads nothing.
              const otherStudio = BOOKING_SYSTEM_TOOL_NAMES.has(block.name)
                && toolCtx.verifiedContactId && toolCtx.memberStudios && !toolCtx.memberStudios.readFailed
                ? otherStudioOnly(toolCtx.memberStudios.studios, locationId)
                : null
              // MIAHATCH.2 — the studio this tool runs at (turn-studios.js):
              // toolCtx itself on today's turn; the Glofox studio for a Glofox
              // tool when the thread is filed elsewhere; the member's
              // un1t.online studio for a pause or cancellation request there.
              // null: the tool's studio could not be resolved, so it is refused
              // rather than run at the wrong studio.
              const execCtx = otherStudio ? toolCtx : await executorCtxFor(block.name, block.input || {}, toolCtx, actionStudios)
              result = (otherStudio ? membershipAtOtherStudio(otherStudio.name) : null)
                || (execCtx ? null : { ...TOOL_NOT_AT_THIS_STUDIO })
                || refuseToolForTurn(block.name, execCtx) || (block.name === SEND_BOOKING_FLOW_TOOL_NAME
                // MIAFLOW.1 — never throws; refuses itself unless this turn offers it.
                ? await executeSendBookingFlow(execCtx)
                // MIAHATCH.6 — the purchase tools (block 3b only; refused above
                // everywhere else). Loaded lazily: no other turn imports the
                // write side.
                : PURCHASE_TOOL_NAMES.has(block.name)
                ? await (await import('./purchase-intents')).executePurchaseTool(block.name, block.input || {}, execCtx)
                : ACCOUNT_TOOL_NAMES.has(block.name)
                ? await executeAccountTool(block.name, block.input || {}, execCtx)
                // MIAPAGES.1 — the live pages and offers read; never throws.
                : OFFER_TOOL_NAMES.has(block.name)
                  ? await executeOfferTool(block.name, block.input || {}, execCtx)
                : EVENT_TOOL_NAMES.has(block.name)
                  ? await executeEventTool(block.name, block.input || {}, execCtx)
                  : CARD_TOOL_NAMES.has(block.name)
                    ? await executeCardTool(block.name, block.input || {}, execCtx)
                    : await executeBookingTool(block.name, block.input || {}, execCtx))
            } catch (err) {
              const throws = (toolThrows.get(block.name) || 0) + 1
              toolThrows.set(block.name, throws)
              console.error('[radar-agent] tool threw', JSON.stringify({
                tool: block.name, throws, message: err?.message || String(err),
              }))
              if (throws >= 2) { toolFailed = block.name; break }
              toolResults.push({
                type: 'tool_result',
                tool_use_id: block.id,
                content: JSON.stringify({ error: 'tool_failed', message: 'That lookup failed unexpectedly. Try once more or hand off to the team.' }),
                is_error: true,
              })
              continue
            }
            // MIAHATCH.6 — a purchase result names its intent for the decision
            // trace only; the model never needs the id.
            if (PURCHASE_TOOL_NAMES.has(block.name) && result && typeof result === 'object' && 'intent_id' in result) {
              const { intent_id: intentId, ...forModel } = result
              if (intentId) trace.tools[trace.tools.length - 1].intentId = intentId
              result = forModel
            }
            // VOICEREPLY.1 — a booking, move or cancel that went through picks
            // the booking voice for a voice reply.
            if (trace.tools.length) trace.tools[trace.tools.length - 1].succeeded = toolResultSucceeded(block.name, result)
            // MIAREVIEW.1 — how an action ended (done, queued, refused,
            // failed), kept on the trace so the nightly reviewer can check
            // what she then told the customer against it. The same word the
            // model is given (withActionOutcome, below); nothing for a read.
            const endedAs = actionOutcome(block.name, result)
            if (endedAs && trace.tools.length) trace.tools[trace.tools.length - 1].outcome = endedAs
            if (block.name === 'book_class' && result?.no_credits === true) {
              noCreditsHandoff = true
            }
            if (block.name === 'book_class' && result?.account_conflict === true) {
              accountConflictHandoff = true
            }
            if (block.name === 'send_purchase_link' && result?.open_link_handoff === true) {
              purchaseLinkOpenHandoff = { text: typeof result.text === 'string' ? result.text : '' }
            }
            if (block.name === 'verify_identity') {
              // AGENT-VERIFY-HANDOFF.1 — track consecutive failures so a stuck
              // quiz hands off (reset on success, +1 on failure).
              verifyFails = nextVerifyAttempts(verifyFails, result)
              if (result?.verified) {
                // Re-read the contact id the server just stamped so the
                // follow-up lookups in this same turn are authorised.
                const { data: fresh } = await db.from(adapter.conversationsTable)
                  .select('agent_verified_contact_id')
                  .eq('id', conversationId)
                  .single()
                // PERSON-ACCT.6 — act as the contact the quiz actually
                // matched. It used to be remapped to the person group's
                // display primary here; that primary is ranked for outreach
                // and typically holds none of this person's activity, so the
                // remap answered from an empty sibling account. Group-wide
                // reads (person-accounts.js) make the anchor sufficient.
                toolCtx.verifiedContactId = fresh?.agent_verified_contact_id || toolCtx.verifiedContactId
                trace.actingContactId = toolCtx.verifiedContactId
                // MIAHATCH.1 — a different acting account can be a member of
                // different studios: resolve again from the verified contact.
                applyMemberStudios(await resolveTurnMemberStudios(toolCtx.verifiedContactId))
                // MIAHATCH.2 — and the tool block with it. A changed block, or
                // a changed un1t studio or set of facts studios, sends its own
                // tools AND matching system blocks from the next iteration; an
                // unchanged plan keeps the system built once (unless the
                // bookings list in it was read for the account before this one).
                await settleTurn(dropBookingsInView() ? {} : { keepIfKey: planKey(plan) })
              }
            }
            // MIARESULT.1 — an action's result is shown to the model with how
            // it ended first (done, queued, refused, failed). Added here, after
            // every check above has read the tool's own result.
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: JSON.stringify(withActionOutcome(block.name, result)),
            })
          }
          if (toolFailed) { stopFailure = 'tool_error'; break }
          // CACHE.3 — tool results (timetables, account payloads) are the
          // bulkiest part of the request and every iteration re-sends all of
          // them. A breakpoint on the newest one lets the next iteration read
          // the whole accumulated prefix from cache; the marker moves rather
          // than accumulating so the 4-breakpoint cap holds.
          if (toolResults.length) {
            if (cachedToolResult) delete cachedToolResult.cache_control
            cachedToolResult = toolResults[toolResults.length - 1]
            cachedToolResult.cache_control = { type: 'ephemeral' }
          }
          messages.push({ role: 'user', content: toolResults })
          continue
        }

        // The model declined. Any partial text it emitted is part of the
        // refusal, not an answer — discard it and hand off under its own
        // reason so the decision trace names the real cause.
        if (data.stop_reason === 'refusal') {
          stopFailure = 'model_refusal'
          break
        }

        // Truncated mid-reply. Never send it: the cut can land inside a
        // trailing [[OPTIONS]]/[[HANDOFF]] sentinel and leak the fragment.
        // One retry at a raised cap, then hand off.
        if (data.stop_reason === 'max_tokens') {
          if (!raisedTokenCap) {
            raisedTokenCap = true
            maxTokens = MODEL_MAX_TOKENS_RETRY
            continue
          }
          stopFailure = 'model_truncated'
          break
        }

        // NOTE: 'pause_turn' cannot occur today (no server-side tools in
        // CACHED_ACCOUNT_TOOLS). Adding one requires handling it here —
        // it would otherwise fall through as an empty final turn.
        // Final turn — collect text.
        modelText = content.filter(b => b.type === 'text').map(b => b.text).join('\n')
        done = true
      }
      if (claimLost) return { handled: false, reason: 'claim_lost' }
      if (!done && !stopFailure) {
        // Ran out of tool iterations without a final text turn — hand off.
        modelText = ''
      }
    } catch (err) {
      console.error('[radar-agent] model call failed', err?.message)
      await noteModelFailure(trace, adapter, {
        kind: 'model_exception',
        message: err?.message || String(err),
        conversationId,
      })
      // Same soft handoff as the non-2xx path above — holding message once
      // (debounced) + manager push, agent stays armed for when the model
      // comes back.
      return await softHandoff(db, adapter, {
        conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName,
        lastReplyAt: conv?.agent_last_reply_at,
        reason: 'model_exception',
        notify: modelFailureNotify(adapter),
      })
    }

    // A refusal / twice-truncated / twice-throwing-tool turn owes the customer
    // an acknowledgement but must not send what the model produced. Same
    // soft-handoff floor as a model outage, but under a reason of its own so
    // staff and the decision trace can tell the three apart.
    if (stopFailure) {
      console.warn('[radar-agent] turn abandoned', JSON.stringify({
        channel: adapter.name, conversationId, reason: stopFailure,
      }))
      // A refusal or a twice-truncated turn is a model failure too — the
      // customer got a holding message instead of an answer, so it belongs in
      // the trace and in error_events alongside outages.
      await noteModelFailure(trace, adapter, {
        kind: stopFailure,
        message: `stop_reason=${trace.stopReason || 'unknown'}`,
        conversationId,
      })
      return await softHandoff(db, adapter, {
        conversationId, locationId, recipient, contactId, connection, settings, brand: branding.companyName,
        lastReplyAt: conv?.agent_last_reply_at,
        reason: stopFailure,
        notify: abandonedTurnNotify(adapter, stopFailure),
      })
    }

    const parsed = parseAgentResponse(modelText)
    const common = { conversationId, locationId, recipient, contactId, connection, voice: voiceTrigger ? { kind: 'handoff', trace, voiceLocationId } : null }

    // AGENT-REARM.3 — a human may have TAKEN OVER while the model was
    // generating (one thread, 2026-07-13: a staff inbox takeover and Mia's
    // reply left in the same second, so the customer saw two contradictory
    // UN1T messages). The turn's gating ran seconds earlier, before the
    // takeover landed. Re-check the live takeover state now and drop Mia's
    // now-stale message — reply OR holding — rather than talking over the
    // human. Shrinks the collision window from the whole generation time to a
    // sub-second read; a genuine simultaneous tie is still possible but rare.
    if (await humanTookOverDuringTurn(db, adapter, conversationId, turnStartIso)) {
      return { handled: false, reason: 'human_took_over' }
    }

    // AGENT-VERIFY-HANDOFF.1 — after N failed verify_identity attempts (default
    // 2), stop asking and hand off. Deterministic server-side counter so a model
    // that would keep re-asking can't loop the customer; the model's retry text
    // for this turn is discarded in favour of the handoff holding message. The
    // SLA sweep re-alerts if nobody picks it up.
    // MIA-CREDITS.1 — the booking pre-flight found nothing to book with. The
    // model's composed text is DISCARDED in favour of the operator-editable
    // script (same posture as the verify-fail handoff below): what the
    // customer reads is deterministic, and a human steps into the thread
    // while they are still warm. The pending approval card (created by the
    // tool) carries the booking intent for the one-tap grant-then-book.
    if (noCreditsHandoff) {
      await handoff(db, adapter, {
        ...common, reason: 'no_credits', settings, brand: branding.companyName,
        holdingOverride: (settings?.no_credits_handoff_text || '').trim() || DEFAULT_NO_CREDITS_HANDOFF_TEXT,
      })
      return { handled: true, action: 'handoff', reason: 'no_credits' }
    }

    // PERSON-ACCT.7 — the booking tool found more than one live account for
    // this person and filed the intent as an account_conflict approval rather
    // than guessing which one to book. Same deterministic shape as the
    // no_credits handoff: the model's composed text is DISCARDED (it has no
    // way to know which account is right and would only reassure), the
    // customer reads the operator-editable script, and a human takes the
    // thread while they are still warm.
    if (accountConflictHandoff) {
      await handoff(db, adapter, {
        ...common, reason: 'account_conflict', settings, brand: branding.companyName,
        holdingOverride: (settings?.account_conflict_handoff_text || '').trim() || DEFAULT_ACCOUNT_CONFLICT_HANDOFF_TEXT,
      })
      return { handled: true, action: 'handoff', reason: 'account_conflict' }
    }

    // MIAFIX.1 (6) — a payment link is already open for another product. Same
    // deterministic shape as the two above: the model's text is DISCARDED, the
    // customer reads the open text (operator-editable; the tool rendered it),
    // and the thread is handed to the team with no further reply from them.
    if (purchaseLinkOpenHandoff) {
      await handoff(db, adapter, {
        ...common, reason: 'purchase_link_open', settings, brand: branding.companyName,
        holdingOverride: purchaseLinkOpenHandoff.text,
      })
      return { handled: true, action: 'handoff', reason: 'purchase_link_open' }
    }

    if (shouldHandoffAfterVerifyFail(verifyFails, verifyFailThreshold)) {
      try {
        await db.from(adapter.conversationsTable)
          .update({ agent_verify_attempts: 0 })
          .eq('id', conversationId)
      } catch { /* handoff still proceeds; the next re-arm resets anyway */ }
      await handoff(db, adapter, { ...common, reason: 'verify_failed', settings, brand: branding.companyName })
      return { handled: true, action: 'handoff', reason: 'verify_failed' }
    }

    // Persist the running attempt count when it changed (an under-threshold
    // failure, or a reset after a success). Best-effort; a turn with no verify
    // attempt leaves it unchanged and writes nothing.
    if (verifyFails !== (conv?.agent_verify_attempts ?? 0)) {
      try {
        await db.from(adapter.conversationsTable)
          .update({ agent_verify_attempts: verifyFails })
          .eq('id', conversationId)
      } catch { /* next turn recomputes from the stored value */ }
    }

    if (parsed.action === 'handoff') {
      await handoff(db, adapter, { ...common, reason: parsed.reason, settings, brand: branding.companyName })
      return { handled: true, action: 'handoff', reason: parsed.reason, category: parsed.category }
    }

    // MIAQUIET.1 — Mia judged the newest message a closing one (a thank-you
    // after an answered question) that needs no answer. Nothing is sent and
    // nobody is handed the thread. The customer stops counting as waiting only
    // when the server agrees the unanswered messages are short and ask nothing
    // (noReplyIsSafe); otherwise the thread stays in the staff follow-up queue.
    // The webhook still sends staff its ordinary new-message push either way,
    // because this action is not one it counts as "Mia engaged".
    if (parsed.action === 'no_reply') {
      const safe = noReplyIsSafe(history)
      if (safe) {
        const { error: quietErr } = await db.from(adapter.conversationsTable)
          .update(agentReplyPatch())
          .eq('id', conversationId)
        if (quietErr) logError('agent', 'no-reply waiting clear failed', { conversationId, error: quietErr.message })
      }
      return { handled: true, action: 'no_reply', reason: safe ? 'no_reply_needed' : 'no_reply_left_waiting', lastInboundSeenIso }
    }

    // MIABURST.1 — the customer wrote again while this reply was being
    // written. If this pass only read (nothing booked, filed or sent), the
    // reply is not sent: the wrapper runs the turn again on the whole history
    // and the customer gets one answer to everything they said. A read that
    // fails answers "nothing newer" (hasInboundAfter), so the reply goes out.
    if (mayDropDraft({
      keepDraft, seenIso: lastInboundSeenIso, deadlineMs, nowMs: Date.now(), minLeftMs: RERUN_MIN_TIME_LEFT_MS,
      toolNames: (trace?.tools || []).slice(passToolsFrom).map((t) => t?.name),
    }) && await hasInboundAfter(db, adapter, conversationId, lastInboundSeenIso)) {
      return { handled: true, action: 'draft_dropped', reason: 'newer_message', lastInboundSeenIso }
    }

    const replyVoice = voiceTrigger
      ? { kind: await replyVoiceKind(db, { contactId: conv?.contact_id || contactId, locationId, voiceLocationId, trace }), trace, voiceLocationId }
      : null
    const sent = await sendAndLog(db, adapter, { ...common, text: parsed.text, options: parsed.options, settings, voice: replyVoice })
    if (!sent) {
      // The reply existed and never reached the customer (the 2026-06-12
      // dead-token class). Staff pages ride a different provider than the
      // customer channel, so a WhatsApp outage doesn't block this. Debounced
      // hourly — a dead token fails every thread at once.
      await notifyDeadAir(db, adapter, {
        locationId, conversationId, reason: 'send_failed',
        sinceIso: hoursAgoIso(1),
        title: `${adapter.label} · reply could not be sent`,
        body: 'Mia composed a reply but the channel rejected the send, so the customer got nothing. Check the channel connection and follow up manually.',
      })
      return { handled: false, reason: 'send_failed' }
    }

    // AGENT-ACTIVITY.1 — let inbox staff know a customer is chatting with Mia,
    // so an agent-handled thread isn't invisible on their phone. Debounced to
    // once per active chat; fire-and-forget so it never blocks the reply. The
    // webhook suppresses its generic per-message push when the agent engages,
    // so this REPLACES that ping (rather than doubling up) for agent chats.
    try {
      if (shouldNotifyAgentActivity(conv?.agent_activity_notified_at)) {
        await db.from(adapter.conversationsTable)
          .update({ agent_activity_notified_at: new Date().toISOString() })
          .eq('id', conversationId)
        const who = (nameCol && conv?.[nameCol]) || 'A customer'
        await sendPushToInboxStaffAtLocation(locationId, {
          title: `${adapter.label} · ${who} is chatting with Mia`,
          body: 'The AI assistant is handling this conversation. Tap to view.',
          category: 'agent_activity',
          data: { type: 'agent_activity', conversation_id: conversationId, channel: adapter.name },
        })
      }
    } catch (err) {
      console.error(`[radar-agent] ${adapter.name} agent-activity push failed`, err?.message)
    }

    return { handled: true, action: 'reply', lastInboundSeenIso }
  } finally {
    await releaseAgentTurn(db, adapter, conversationId, claimStamp)
  }
}

// Send an agent reply + persist it + update the conversation.
// Returns true only when the provider accepted the send — false means
// the customer got NOTHING and the caller must report it (a swallowed
// send failure here returned { handled: true } during the 2026-06-12
// dead-token incident and hid the outage from every surface).
export async function sendAndLog(db, adapter, { conversationId, locationId, recipient, contactId, connection, text, options, settings, voice = null }) {
  // AGENT-UX.1 — tap choices. Channels with adapter.sendOptions render
  // real buttons; the rest get the choices appended as plain text so the
  // customer always sees them. recordedText is what actually reached the
  // customer (the agent re-reads it as its own history next turn).
  const opts = Array.isArray(options) && options.length >= 2 ? options : null
  // VOICEREPLY.1 — a reply to a voice note goes by voice where it can; any
  // refusal falls through to exactly today's text send below.
  if (voice && typeof adapter.sendVoice === 'function') {
    const voiced = await sendVoiceReply(db, adapter, {
      conversationId, locationId, recipient, contactId, connection, settings, text, options: opts,
      kind: voice.kind, trace: voice.trace, voiceLocationId: voice.voiceLocationId || null, stamp: { agent_last_reply_at: true },
    })
    if (voiced) return true
  }
  let messageId = null
  let recordedText = text
  try {
    if (opts && adapter.sendOptions) {
      const r = await adapter.sendOptions(recipient, text, opts, { locationId, connection, conversationId })
      messageId = r?.messageId || null
      recordedText = `${text}\n[Options: ${opts.join(' | ')}]`
    } else {
      const sendText = opts ? `${text}\n\n${opts.map(o => `• ${o}`).join('\n')}` : text
      const r = await adapter.send(recipient, sendText, { locationId, connection, settings, conversationId })
      messageId = r?.messageId || null
      recordedText = sendText
    }
  } catch (err) {
    console.error(`[radar-agent] ${adapter.name} send failed`, err?.message)
    return false
  }

  const now = new Date().toISOString()
  await recordAgentMessage(db, adapter,
    adapter.outboundRow({ conversationId, locationId, contactId, messageId, text: recordedText, now })
  )
  // INBOXFOLLOW.1 — Mia's reply answers the customer (agentReplyPatch touches
  // customer_waiting_since only, never the staff_* or snooze columns).
  const { error: replyStampErr } = await db.from(adapter.conversationsTable).update({
    last_message_at: now,
    last_message_direction: 'outbound',
    last_message_preview: recordedText.substring(0, 100),
    agent_last_reply_at: now,
    ...agentReplyPatch(),
  }).eq('id', conversationId)
  if (replyStampErr) logError('agent', 'reply conversation stamp failed', { conversationId, error: replyStampErr.message })
  return true
}

// Persist an agent message row LOUDLY. A rejected insert here is how the
// 2026-06-12 amnesia incident stayed invisible: whatsapp_messages' source
// CHECK constraint refused source='agent', supabase-js returned { error }
// without throwing, and the agent — which rebuilds its view of the
// conversation from this table every turn — never saw its own replies. It
// repeated questions and restarted mid-flow while every send succeeded.
// Mig 259 widened the constraint; this keeps any future persist failure
// out of the silent class.
async function recordAgentMessage(db, adapter, row) {
  const { error } = await db.from(adapter.messagesTable).insert(row)
  if (error) {
    console.error(`[radar-agent] ${adapter.name} failed to record reply (agent history will be incomplete):`, error.message)
  }
}

// Escalate: holding message, stop the agent on this thread, notify staff.
// VOICEREPLY.1 — which voice a reply to a voice note uses: a booking change
// this turn, else an active member at the studio, else a lead. A failed
// membership read is "lead": it only picks a voice, never blocks the reply.
async function replyVoiceKind(db, { contactId, locationId, voiceLocationId = null, trace }) {
  const bookingToolSucceeded = (trace?.tools || []).some((t) => t?.succeeded === true)
  let isMember = false
  if (!bookingToolSucceeded && contactId) {
    try {
      const res = await studiosOfContact(db, contactId)
      // VOICESTUDIO.1 — a member at the studio whose voices speak counts too.
      const studioIds = new Set([locationId, voiceLocationId].filter(Boolean))
      isMember = !!res?.ok && (res.rows || []).some((r) => studioIds.has(r.location_id)
        && ((r.kind === 'member' && r.status === 'active') || r.membership_status === 'active'))
    } catch { /* lead */ }
  }
  return voiceKindFor({ isHandoff: false, bookingToolSucceeded, isMember })
}

// VOICEREPLY.1 — send one reply (or holding message) as a voice note, record
// it, and send what cannot be spoken (a link, buttons, a mid-text link) as
// text after it. Returns false when the voice was refused, so the caller sends
// today's text. Once the voice note is out it counts as sent: a failed
// follow-up is logged, never resent as a whole text reply (the customer has
// already heard it). Never throws.
async function sendVoiceReply(db, adapter, { conversationId, locationId, recipient, contactId, connection, settings, text, options = null, kind, trace, voiceLocationId = null, holding = false, stamp = {} }) {
  // A holding message is operator-editable and may carry a link (review I2),
  // so it splits like any reply.
  const split = splitForVoice({ text, options: holding ? null : options })
  let r
  try {
    r = await adapter.sendVoice(db, { conversationId, locationId, recipient, spoken: split.spoken, kind, voiceLocationId })
  } catch (err) {
    r = { sent: false, reason: 'send_failed' }
    logError('agent', 'voice reply threw', { conversationId, error: err?.message || String(err) })
  }
  if (trace) trace.voice = r?.sent ? { sent: true, kind: r.voiceKind } : { sent: false, reason: r?.reason || 'send_failed' }
  if (!r?.sent) return false

  // The AI notice goes with the thread's FIRST voice reply only (decision 6;
  // empty by default). Read before this reply's own row is written.
  let sendNotice = false
  if (r.aiNotice) {
    try {
      const { count, error } = await db.from('whatsapp_messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', conversationId)
        .not('voice_kind', 'is', null)
      sendNotice = !error && (count || 0) === 0
    } catch { /* no notice this time */ }
  }

  const now = new Date().toISOString()
  try {
    await recordAgentMessage(db, adapter, adapter.outboundRow({
      conversationId, locationId, contactId, messageId: r.messageId || null, text, now,
      messageType: 'audio', mediaStoragePath: r.storagePath, mediaMimeType: 'audio/ogg', voiceKind: r.voiceKind,
    }))
  } catch (err) {
    logError('agent', 'voice reply record failed', { conversationId, error: err?.message || String(err) })
  }

  // Follow-up rows carry the voice note's voice_kind, so the missed-inbound
  // rerun treats them as part of this reply (review C1).
  const sendFollowText = async (followText, label) => {
    try {
      const fr = await adapter.send(recipient, followText, { locationId, connection, settings, conversationId })
      await recordAgentMessage(db, adapter, adapter.outboundRow({ conversationId, locationId, contactId, messageId: fr?.messageId || null, text: followText, now: new Date().toISOString(), voiceKind: r.voiceKind }))
    } catch (err) {
      logError('agent', `voice reply ${label} failed`, { conversationId, error: err?.message || String(err) })
    }
  }
  const f = split.followUp
  // VOICEORDER.1 — the follow-up (buttons, link, notice) goes only once the
  // voice note has landed, or the bounded wait runs out; never before it.
  if ((f || sendNotice) && typeof adapter.awaitVoiceDelivered === 'function') {
    try {
      await adapter.awaitVoiceDelivered(db, { messageId: r.messageId || null })
    } catch { /* the follow-up still goes */ }
  }
  if (f?.kind === 'options' && adapter.sendOptions) {
    try {
      // VOICEQUESTION.1 — the buttons carry the reply's question, not just the buttons line.
      const optionsBody = f.text || buttonsBodyFor(text) || r.buttonsLine
      const fr = await adapter.sendOptions(recipient, optionsBody, f.options, { locationId, connection, conversationId })
      await recordAgentMessage(db, adapter, adapter.outboundRow({ conversationId, locationId, contactId, messageId: fr?.messageId || null, text: `${optionsBody}\n[Options: ${f.options.join(' | ')}]`, now: new Date().toISOString(), voiceKind: r.voiceKind }))
    } catch (err) {
      logError('agent', 'voice reply follow-up failed', { conversationId, error: err?.message || String(err) })
    }
  } else if (f?.kind === 'options') {
    await sendFollowText(`${f.text || buttonsBodyFor(text) || r.buttonsLine}\n\n${f.options.map((o) => `• ${o}`).join('\n')}`, 'follow-up')
  } else if (f?.kind === 'cta_url') {
    await sendFollowText(`${f.body} ${f.url}`, 'follow-up')
  } else if (f?.kind === 'text') {
    await sendFollowText(f.text, 'follow-up')
  }
  if (sendNotice) await sendFollowText(r.aiNotice, 'notice')

  try {
    const { error: voiceStampErr } = await db.from(adapter.conversationsTable).update({
      last_message_at: now,
      last_message_direction: 'outbound',
      last_message_preview: String(text).substring(0, 100),
      ...(stamp.agent_last_reply_at ? { agent_last_reply_at: now } : {}),
      ...agentReplyPatch(),
    }).eq('id', conversationId)
    if (voiceStampErr) logError('agent', 'voice reply conversation stamp failed', { conversationId, error: voiceStampErr.message })
  } catch { /* the reply is out; the stamp only orders the inbox */ }
  return true
}

// VOICENOTE.1 — the columns each history read selects. `source` lets the
// builder find the previous pass's own reply on a rerun (both message tables
// carry it). The transcript columns exist on whatsapp_messages only, so they
// live on the WhatsApp adapter, never in a string shared across channels
// (tests/voice-transcript-select-guard.test.js).
export const BASE_HISTORY_COLUMNS = 'direction, body, message_type, created_at, source'
function historyColumnsFor(adapter) {
  return adapter?.historyColumns || BASE_HISTORY_COLUMNS
}

// VOICENOTE.1 — a voice note's transcript status → the hand-off reason
// recorded on agent_decisions (MiaDecisionTrace REASON_LABELS), and the staff
// push text for it. 'disabled' is absent on purpose: switched off keeps
// today's soft hand-off.
export const VOICE_HANDOFF_REASON = Object.freeze({
  unclear: 'voice_unclear',
  too_long: 'voice_too_long',
  capped: 'voice_unavailable',
  failed: 'voice_unavailable',
  not_configured: 'voice_unavailable',
})
const VOICE_HANDOFF_TEXT = Object.freeze({
  voice_unclear: "Voice note Mia couldn't make out",
  voice_too_long: 'Voice note over 3 minutes',
  voice_unavailable: 'Voice note: transcription unavailable',
})

/**
 * VOICENOTE.1 — a voice note whose own turn sent nothing because a
 * concurrent message won the turn (src/lib/wa-voice/transcribe.js
 * voiceNoteLostItsTurn). Mia may have
 * answered the other message correctly, so there is NO customer message and
 * Mia stays on (agent_active untouched); the thread goes into the Agent
 * hand-off queue and managers are pushed. Not debounced: volume is tiny and a
 * missed voice note matters more than a second push. The stamp stays until
 * staff resolve the thread (the cooldown re-arm only clears hand-offs that
 * switched Mia off), and while it is set Mia's proactive follow-ups skip the
 * thread. Never throws.
 */
export async function markVoiceNoteForStaff(db, { conversationId, locationId }) {
  return markForStaff(db, {
    conversationId, locationId, what: 'voice note',
    title: `${whatsappAdapter.label} · voice note needs a look`,
    body: 'A voice note arrived while Mia was answering another message — check it was covered.',
  })
}

// MIAKEEP.1 — a message that could not be saved when it arrived, and was saved
// by the replay too late for Mia to answer it (whatsapp-inbound-keep.js). Same
// treatment as the voice note above: the thread goes to the Agent hand-off
// queue, staff are told, the customer is sent nothing and Mia is left on.
export async function markLateMessageForStaff(db, { conversationId, locationId }) {
  return markForStaff(db, {
    conversationId, locationId, what: 'late message',
    title: `${whatsappAdapter.label} · a message arrived late`,
    body: 'A customer message could not be saved when it arrived and has only now reached the inbox. Mia did not answer it — needs a human.',
  })
}

// MIAFIRST.1 — a saved message that got no answer and no record, after its
// one retry or too late for one (the five-minute check,
// /api/cron/mia-unanswered). The same treatment again: the
// thread goes to the Agent hand-off queue, staff are told, the customer is
// sent nothing and Mia is left on. The alert names no customer and quotes no
// message.
export async function markUnansweredForStaff(db, { conversationId, locationId }) {
  return markForStaff(db, {
    conversationId, locationId, what: 'unanswered message',
    title: `${whatsappAdapter.label} · a message has had no answer`,
    body: 'A customer message got no reply and no hand-off. Mia did not answer it — needs a human.',
  })
}

async function markForStaff(db, { conversationId, locationId, what, title, body }) {
  try {
    const stampedAt = new Date().toISOString()
    const { error } = await db.from(whatsappAdapter.conversationsTable)
      .update({ agent_handed_off_at: stampedAt, handoff_escalated_at: null, ...handoffRequestPatch(stampedAt) })
      .eq('id', conversationId)
    if (error) logError('agent', `${what} staff stamp failed`, { conversationId, error: error.message })
  } catch (err) {
    logError('agent', `${what} staff stamp threw`, { conversationId, error: err?.message || String(err) })
  }
  try {
    await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
      title, body,
      category: whatsappAdapter.pushCategory,
      data: { type: whatsappAdapter.handoffType, conversation_id: conversationId },
    })
  } catch (err) {
    logError('agent', `${what} staff push failed`, { conversationId, error: err?.message || String(err) })
  }
}

export async function handoff(db, adapter, { conversationId, locationId, recipient, contactId, connection, reason, settings, brand, holdingOverride, voice = null }) {
  // holdingOverride: a reason-specific script (e.g. the no_credits
  // escalation wording) replaces the generic holding message for this
  // handoff only.
  // W1.S3 — `brand` is the turn's resolved companyName (never re-queried here).
  const holding = (holdingOverride || '').trim() || (settings?.holding_message || '').trim() || defaultHoldingMessage(brand)
  const now = new Date().toISOString()

  // MIAHANDOFF.1 (audit 2026-11-15, item 10): this write is what parks the
  // thread for a person (agent off, in the handoff queue, under the SLA sweep).
  // It was a bare await, so a failed write still sent "a person will help"
  // while Mia kept answering and nobody's queue showed it. One retry; if it
  // still fails, a structured error. The holding message and the staff push
  // still go: losing them would be worse than a thread that needs re-parking.
  const parkPatch = {
    agent_active: false,
    agent_handed_off_at: now,
    // MIA-REVIEW.3 — a NEW handoff re-arms the SLA escalation. The stamp is
    // per-handoff by design (handoff-sla.js), but nothing ever cleared it, so
    // the second and every later handoff on a thread could breach in silence.
    handoff_escalated_at: null,
    // INBOXFOLLOW.1 — Mia asking for a human (the "Mia needs help" queue).
    ...handoffRequestPatch(now),
  }
  let parkErr = (await db.from(adapter.conversationsTable).update(parkPatch).eq('id', conversationId))?.error || null
  if (parkErr) parkErr = (await db.from(adapter.conversationsTable).update(parkPatch).eq('id', conversationId))?.error || null
  if (parkErr) {
    logError('agent.handoff', 'handoff not recorded: thread is NOT parked for staff, Mia stays on', {
      conversationId, locationId, reason, table: adapter.conversationsTable, code: parkErr.code ?? null, message: parkErr.message,
    })
  }

  // VOICEREPLY.1 — after a voice note the holding message is spoken in the
  // hand-off voice; a refusal sends it as text exactly as before.
  const voicedHolding = voice && typeof adapter.sendVoice === 'function'
    ? await sendVoiceReply(db, adapter, { conversationId, locationId, recipient, contactId, connection, settings, text: holding, kind: 'handoff', trace: voice.trace, voiceLocationId: voice.voiceLocationId || null, holding: true, stamp: {} })
    : false
  if (!voicedHolding) try {
    const r = await adapter.send(recipient, holding, { locationId, connection, settings, conversationId })
    await recordAgentMessage(db, adapter,
      adapter.outboundRow({ conversationId, locationId, contactId, messageId: r?.messageId || null, text: holding, now })
    )
    const { error: holdStampErr } = await db.from(adapter.conversationsTable).update({
      last_message_at: now,
      last_message_direction: 'outbound',
      last_message_preview: holding.substring(0, 100),
      ...agentReplyPatch(),
    }).eq('id', conversationId)
    if (holdStampErr) console.error(`[radar-agent] ${adapter.name} holding-message conversation stamp failed`, holdStampErr.message)
  } catch (err) {
    console.error(`[radar-agent] ${adapter.name} holding-message send failed`, err?.message)
  }

  try {
    await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
      title: `${adapter.label} · needs a human`,
      body: `Agent handed off: ${reason || 'see conversation'}`,
      category: adapter.pushCategory,
      data: { type: adapter.handoffType, conversation_id: conversationId },
    })
  } catch (err) {
    console.error(`[radar-agent] ${adapter.name} handoff push failed`, err?.message)
  }
}

// Manager-push copy for a model (Anthropic API) failure taking the
// soft-handoff path — the customer got the holding message, but the reply
// they were owed never existed, so a human needs to pick the thread up.
// MIA-HYGIENE.4 — record an agent-side model failure in BOTH places that
// matter after the fact: the turn's decision trace (agent_decisions.meta, so
// the inbox can say why Mia went quiet) and error_events (mig 435, so the row
// outlives Vercel's log window and Sentinel can alert on it). Best-effort by
// construction — recordErrorEvent swallows its own failures and is storm-
// guarded, and this must never change whether the customer gets a reply.
function noteModelFailure(trace, adapter, { kind, status, attempts, message, conversationId }) {
  if (trace) {
    trace.error = {
      kind,
      ...(Number.isFinite(status) ? { status } : {}),
      ...(Number.isFinite(attempts) ? { attempts } : {}),
      ...(message ? { message: String(message) } : {}),
    }
  }
  return recordErrorEvent({
    vercel_id: null,
    runtime: process.env.NEXT_RUNTIME || null,
    // Not a route — name the agent path so these rows are filterable apart
    // from request failures.
    route_path: `agent:${adapter?.name || 'unknown'}${conversationId ? `:${conversationId}` : ''}`,
    route_type: 'agent',
    method: null,
    name: kind,
    message: String(message ?? (Number.isFinite(status) ? `HTTP ${status}` : kind)).slice(0, 500),
    digest: null,
  })
}

function modelFailureNotify(adapter) {
  return {
    title: `${adapter.label} · agent unavailable`,
    body: 'The AI agent could not generate a reply (model API failure). The customer got the holding message — needs a human.',
  }
}

// Distinct copy per abandoned-turn cause, so "the model refused", "the reply
// was too long" and "a lookup kept failing" don't all read as an outage.
const ABANDONED_TURN_BODY = {
  model_refusal: 'The AI agent declined to answer this message (model refusal). The customer got the holding message — needs a human.',
  model_truncated: 'The AI agent\'s reply was cut off by the length limit twice, so it was not sent. The customer got the holding message — needs a human.',
  tool_error: 'An agent lookup failed repeatedly during this conversation. The customer got the holding message — needs a human.',
  turn_deadline: `The AI agent ran out of time on this message (${Math.round(TURN_DEADLINE_MS / 1000)} seconds), so no answer was sent. The customer got the holding message — needs a human. Anything it had already done in the turn (a booking, a cancellation) stands: check the thread.`,
}

function abandonedTurnNotify(adapter, reason) {
  return {
    title: `${adapter.label} · agent unavailable`,
    body: ABANDONED_TURN_BODY[reason] || ABANDONED_TURN_BODY.tool_error,
  }
}

// Debounced staff page for an outcome the CUSTOMER cannot see (a cap that
// silences Mia, a send that never landed). Keyed off agent_decisions rather
// than process memory so the debounce holds across serverless instances; the
// decision row for THIS turn is written by the wrapper after we return, so the
// first turn in the window pages and the rest don't. Never affects the turn.
async function notifyDeadAir(db, adapter, { locationId, conversationId, reason, sinceIso, title, body }) {
  try {
    if (!locationId) return
    const { count } = await db.from('agent_decisions')
      .select('id', { count: 'exact', head: true })
      .eq('location_id', locationId)
      .eq('reason', reason)
      .gte('created_at', sinceIso)
    if ((count || 0) > 0) return
    await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
      title, body,
      category: adapter.pushCategory,
      data: { type: adapter.handoffType, conversation_id: conversationId },
    })
  } catch (err) {
    console.error(`[radar-agent] ${adapter.name} ${reason} push failed`, err?.message)
  }
}

// Conditional stamp of agent_last_reply_at — the atomic half of the
// soft-handoff debounce. True means this caller won the window and owes the
// customer the holding message. Fails OPEN: a DB error must not swallow the
// acknowledgement (a duplicate ack beats dead air).
async function claimSoftHandoff(db, adapter, conversationId) {
  const nowIso = new Date().toISOString()
  const gapIso = new Date(Date.now() - SOFT_NOTIFY_GAP_MS).toISOString()
  try {
    const { data } = await db.from(adapter.conversationsTable)
      .update({ agent_last_reply_at: nowIso })
      .eq('id', conversationId)
      .or(`agent_last_reply_at.is.null,agent_last_reply_at.lt.${gapIso}`)
      .select('id')
    return Array.isArray(data) && data.length > 0
  } catch {
    return true
  }
}

// MIAKEEP.1 — the staff half of a soft handoff: put the thread in the staff
// queue (handoff_requested_at, the "Mia needs help" queue; Mia stays on) and
// say whether this caller owes staff the alert. The stamp is conditional, so a
// burst of photos or of failed turns alerts once a minute per thread, not once
// a message. Fails OPEN: a second alert beats a customer nobody knows about.
async function claimStaffAlert(db, adapter, conversationId) {
  const nowIso = new Date().toISOString()
  const gapIso = new Date(Date.now() - SOFT_NOTIFY_GAP_MS).toISOString()
  try {
    const { data, error } = await db.from(adapter.conversationsTable)
      .update(handoffRequestPatch(nowIso))
      .eq('id', conversationId)
      .or(`handoff_requested_at.is.null,handoff_requested_at.lt.${gapIso}`)
      .select('id')
    if (error) {
      logError('agent', 'soft-handoff staff queue stamp failed; alerting anyway', { conversationId, error: error.message })
      return true
    }
    return Array.isArray(data) && data.length > 0
  } catch (err) {
    logError('agent', 'soft-handoff staff queue stamp threw; alerting anyway', { conversationId, error: err?.message || String(err) })
    return true
  }
}

// The sentence every soft-handoff alert ends on, and what replaces it when
// the holding message was held back by the 60-second gap.
const GOT_HOLDING_MESSAGE = 'The customer got the holding message'
const NO_NEW_HOLDING_MESSAGE = 'The customer was not sent a new holding message (Mia wrote to them less than a minute ago)'

// The agent is on duty but can't produce a real reply: a non-text message
// it can't read (photo / voice / sticker), or — COMMS-AUDIT 2026-07-10 —
// a model API failure. Acknowledge the customer with the holding message
// and flag a human, but DON'T disable the agent — a follow-up text (or the
// API recovering) re-engages it. Debounced via agent_last_reply_at so a
// burst of photos / webhook retries during an outage sends ONE ack, not a
// string of them. `notify` overrides the push copy per cause.
//
// MIAKEEP.1 — the 60-second gap holds back ONLY the customer's holding
// message. Staff are a separate matter: the thread goes into the staff queue
// and they are alerted unless that already happened inside the last minute
// (claimStaffAlert). Before, a failure right after one of Mia's own replies
// returned soft_handoff_debounced ahead of the push: no holding message, no
// "needs a person" alert and no place in the queue.
async function softHandoff(db, adapter, { conversationId, locationId, recipient, contactId, connection, settings, brand, lastReplyAt, reason = 'unsupported_type', notify = null, voice = null }) {
  const insideGap = !!lastReplyAt && Date.now() - new Date(lastReplyAt).getTime() < SOFT_NOTIFY_GAP_MS
  // The read above uses agent_last_reply_at as it was at the TOP of the turn,
  // and the unsupported_type / ai_cap / wallet_empty paths run BEFORE the
  // concurrency claim — two parallel webhook POSTs would both pass it. Win the
  // stamp atomically (same optimistic pattern as claimAgentTurn) before
  // sending anything.
  const owesHolding = !insideGap && await claimSoftHandoff(db, adapter, conversationId)
  const owesStaffAlert = await claimStaffAlert(db, adapter, conversationId)
  if (!owesHolding && !owesStaffAlert) {
    return { handled: false, reason: 'soft_handoff_debounced' }
  }
  // MIACARE.1 — something she could not open gets its own sentence: the
  // general one reads as if the picture had been seen.
  const holding = reason === 'unsupported_type'
    ? ((settings?.attachment_holding_message || '').trim() || defaultAttachmentHoldingMessage(brand))
    : ((settings?.holding_message || '').trim() || defaultHoldingMessage(brand))
  const now = new Date().toISOString()
  const voicedHolding = owesHolding && voice && typeof adapter.sendVoice === 'function'
    ? await sendVoiceReply(db, adapter, { conversationId, locationId, recipient, contactId, connection, settings, text: holding, kind: 'handoff', trace: voice.trace, voiceLocationId: voice.voiceLocationId || null, holding: true, stamp: { agent_last_reply_at: true } })
    : false
  if (owesHolding && !voicedHolding) try {
    const r = await adapter.send(recipient, holding, { locationId, connection, settings, conversationId })
    await recordAgentMessage(db, adapter,
      adapter.outboundRow({ conversationId, locationId, contactId, messageId: r?.messageId || null, text: holding, now })
    )
    const { error: softStampErr } = await db.from(adapter.conversationsTable).update({
      last_message_at: now,
      last_message_direction: 'outbound',
      last_message_preview: holding.substring(0, 100),
      agent_last_reply_at: now,
      ...agentReplyPatch(),
    }).eq('id', conversationId)
    if (softStampErr) console.error(`[radar-agent] ${adapter.name} soft-handoff conversation stamp failed`, softStampErr.message)
  } catch (err) {
    console.error(`[radar-agent] ${adapter.name} soft-handoff send failed`, err?.message)
  }
  if (owesStaffAlert) try {
    const body = notify?.body || "Customer sent a photo / voice / attachment the agent can't read — needs a human."
    await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
      title: notify?.title || `${adapter.label} · non-text message`,
      // Never tell staff a holding message went out when it was held back.
      body: owesHolding ? body : body.replace(GOT_HOLDING_MESSAGE, NO_NEW_HOLDING_MESSAGE),
      category: adapter.pushCategory,
      data: { type: adapter.handoffType, conversation_id: conversationId },
    })
  } catch (err) {
    console.error(`[radar-agent] ${adapter.name} soft-handoff push failed`, err?.message)
  }
  return { handled: true, action: 'soft_handoff', reason, holdingSent: owesHolding }
}

// ── WhatsApp adapter ────────────────────────────────────────────────
// WAREPLYNUMBER.1 (C86) — every send names the conversation, so it goes from
// the number the customer wrote to (recorded by the webhook), else the
// studio default. No conversation id → exactly the old options.
const waReplyOpts = (locationId, conversationId) => (conversationId
  ? { locationId, replyInConversation: conversationId }
  : { locationId })

// MIAORG.1 Task 5 — the trailing-link button's text. The studio's booking link
// (booking_url, sent where Mia cannot book) carries booking_cta_label, default
// "Book a class"; every other link keeps link_button_text, default "Open link".
// A studio with no booking_url (every Glofox studio today) is unchanged.
function sameLink(a, b) {
  const norm = (u) => String(u || '').trim().replace(/\/+$/, '')
  return !!norm(a) && norm(a) === norm(b)
}
// Capped at 20, Meta's cta_url display_text limit (as the card-set buttons in
// whatsapp.js are): a longer label would be refused and the link sent as plain
// text. Covers link_button_text too (its schema allows 25).
const CTA_BUTTON_TEXT_MAX = 20
export function linkButtonText(url, settings) {
  const text = sameLink(url, settings?.booking_url)
    ? ((settings?.booking_cta_label || '').trim() || DEFAULT_BOOKING_CTA_LABEL)
    : ((settings?.link_button_text || '').trim() || 'Open link')
  return text.slice(0, CTA_BUTTON_TEXT_MAX)
}

export const whatsappAdapter = {
  name: 'whatsapp',
  label: 'WhatsApp',
  conversationsTable: 'whatsapp_conversations',
  messagesTable: 'whatsapp_messages',
  // VOICENOTE.1 — WhatsApp rows carry the voice-note transcript (mig 808).
  // MIAVIEW.1 — sent_by and broadcast_id decide a message's sender mark
  // (sender-marks.js); only their presence is read, never the ids.
  historyColumns: `${BASE_HISTORY_COLUMNS}, transcript, transcript_status, voice_kind, sent_by, broadcast_id`,
  nameColumn: 'wa_profile_name',
  pushCategory: AGENT_HANDOFF_PUSH_CATEGORY, // HANDOFFALERT.1
  handoffType: 'whatsapp_agent_handoff',
  // Meta authenticates the sender's phone number — safe to use as identity.
  trustsSenderIdentity: true,
  // AGENT-REARM.2 — operator send routes stamp sent_by; agent + sequence /
  // automation sends leave it null, so sent_by IS the human signal. C106 (d):
  // plus a reply typed in the studio's linked phone app (source 'app_echo',
  // no sent_by). One rule, shared with the check-in runner and handoff SLA.
  humanOutboundColumns: 'source, sent_by',
  isHumanOutbound: isWhatsAppStaffAuthored,
  // Fires once the agent has committed to replying (gating + claim passed):
  // marks the inbound read and shows "typing…" while Claude composes.
  onEngage: async ({ waMessageId, locationId, conversationId }) => {
    if (!waMessageId) return
    try { await sendTypingIndicator(waMessageId, waReplyOpts(locationId, conversationId)) }
    catch (e) { console.warn('[agent] typing indicator failed:', e?.message) }
  },
  // C3 — a reply that ends in a URL becomes a cta_url button message (body +
  // tappable button) instead of a raw link. Operator-editable button text;
  // plain text is byte-identical to before when no trailing URL.
  send: async (recipient, text, { locationId, settings, conversationId }) => {
    const split = splitTrailingUrl(text)
    if (split) {
      const buttonText = linkButtonText(split.url, settings)
      try {
        return await sendCtaUrlMessage(recipient, { bodyText: split.body, buttonText, url: split.url }, waReplyOpts(locationId, conversationId))
      } catch (e) {
        // cta_url rejected (rare) — fall back to the plain text send below.
        console.warn('[agent] cta_url send failed, falling back to text:', e?.message)
      }
    }
    return sendTextMessage(recipient, text, waReplyOpts(locationId, conversationId))
  },
  sendOptions: (recipient, text, options, { locationId, conversationId }) => sendInteractiveOptions(recipient, text, options, waReplyOpts(locationId, conversationId)),
  // VOICEREPLY.1 — a reply as a voice note (src/lib/wa-voice/reply.js). WhatsApp
  // only: Instagram has no sendVoice, so its replies are always text.
  sendVoice: (db, { conversationId, locationId, recipient, spoken, kind, voiceLocationId = null }) => maybeSendVoiceReply(db, {
    conversationId, locationId, recipient, spoken, kind, voiceLocationId, replyOpts: waReplyOpts(locationId, conversationId),
  }),
  voiceReplyPossible: (db, args) => voiceReplyPossible(db, args),
  awaitVoiceDelivered: (db, args) => waitForVoiceNoteDelivery(db, args),
  outboundRow: ({ conversationId, locationId, contactId, messageId, text, now, messageType = 'text', mediaStoragePath = null, mediaMimeType = null, voiceKind = null }) => ({
    conversation_id: conversationId,
    contact_id: contactId || null,
    location_id: locationId,
    wa_message_id: messageId,
    direction: 'outbound',
    message_type: messageType,
    body: text,
    status: 'sent',
    source: AGENT_MESSAGE_SOURCE,
    sent_at: now,
    ...(mediaStoragePath ? { media_storage_path: mediaStoragePath, media_mime_type: mediaMimeType } : {}),
    ...(voiceKind ? { voice_kind: voiceKind } : {}),
  }),
}

/**
 * WhatsApp entry point — unchanged signature, called from the WA webhook.
 * Delegates to the shared runner via the WhatsApp adapter.
 */
export async function maybeAutoReply(db, ctx) {
  return runChannelAgent(db, whatsappAdapter, {
    conversationId: ctx.conversationId,
    locationId: ctx.locationId,
    recipient: ctx.senderPhone,
    contactId: ctx.contactId,
    messageType: ctx.messageType,
    body: ctx.body,
    // VOICENOTE.1 — { status, text } from transcribeInboundVoiceNote for audio.
    voiceTranscript: ctx.voiceTranscript || null,
    // Inbound wamid — lets onEngage mark-read + show typing while Claude thinks.
    waMessageId: ctx.waMessageId || null,
  })
}
