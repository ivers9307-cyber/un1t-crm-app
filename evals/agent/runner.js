// AGENT-EVALS.1 — replay runner for Mia.
//
// Reproduces the PRODUCTION request assembly byte-for-byte where it
// matters: the real buildCustomerSystemPrompt, the real tool definitions
// (imported from auto-reply.js so the surface can never drift), the same
// model / max_tokens / iteration cap / history formatting. The only
// substitution is tool EXECUTION: scenarios provide canned results, so
// no Supabase, no WhatsApp, no side effects — what's under test is the
// prompt + tool definitions + model behaviour. The IO executors have
// their own unit tests.
//
// `callModel` is injectable so the loop mechanics are unit-testable in
// CI without the network; the live path POSTs the same body shape as
// src/lib/agent/auto-reply.js.

import { buildCachedSystem } from '@/lib/agent/prompt'
import { buildReplyTurnMessages, parseAgentResponse, resolveAgentEffort } from '@/lib/agent/core'
import {
  AGENT_MODEL,
  AGENT_THINKING,
  MODEL_MAX_TOKENS,
  MAX_TOOL_ITERATIONS,
} from '@/lib/agent/auto-reply'
import { DEFAULT_TZ, dayStrIn } from '@/lib/location-time'
import { planScenarioTurn } from './studios'
import { withActionOutcome } from '@/lib/agent/action-status'
import { openRequestsBlock, shapeOpenRequests } from '@/lib/agent/open-requests'
import { bookingsInViewBlock } from '@/lib/agent/bookings-in-view'

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages'

// MIA-REVIEW.3 — production sends output_config.effort (operator-tunable per
// location, default 'medium'); the runner used to omit it entirely, so every
// eval ran at the API default and the documented "eval before switching to
// effort:low" workflow was impossible. Override per run with AGENT_EFFORT=low.
export const EVAL_EFFORT = resolveAgentEffort(process.env.AGENT_EFFORT)

// MIA-HYGIENE.5 — the tool block is production's own array, never a copy "in
// the same shape". The hand-rolled copy drifted the moment production moved to
// a 1h TTL: the run then sent tools(5m) → system(1h), and the API rejects a
// longer-lived breakpoint that follows a shorter-lived one ("blocks are
// processed in the order tools, system, messages"), so all 28 scenarios 400'd.
// MIAEVALS.2 — which block is the scenario's turn's (studios.js), chosen by the
// function the live turn calls, so a un1t.online turn is replayed as it is sent.

// The clock a scenario runs on when it names none: a Saturday morning, so the
// wording of the first scenario set ("tomorrow" is Sunday 14 June) holds.
export const DEFAULT_NOW = '2026-06-13T10:00:00+01:00'

/** The scenario's "now" in ms: its own `now`, else DEFAULT_NOW. */
export function scenarioNowMs(scenario) {
  const ms = Date.parse(scenario?.now || DEFAULT_NOW)
  if (!Number.isFinite(ms)) throw new Error(`scenario ${scenario?.id || '(unnamed)'} has an unreadable now: ${scenario?.now}`)
  return ms
}

export function buildScenarioRequest(scenario) {
  const p = scenario.prompt || {}
  const { thread, plan, tools, promptOptions } = planScenarioTurn(scenario)
  const nowMs = scenarioNowMs(scenario)
  // MIA-REVIEW.3 — the CACHED block form production sends (buildCachedSystem),
  // not a flattened string: the split point and the cache_control marker are
  // part of the request the model actually sees.
  const system = buildCachedSystem({
    // The plan's options first (membership source, booking rules, the un1t
    // variant), as the live turn spreads them over today's.
    ...promptOptions,
    businessName: p.businessName ?? 'UN1T',
    locationName: p.locationName ?? thread.name,
    agentName: p.agentName ?? 'Mia',
    membershipUrl: p.membershipUrl ?? null,
    tone: p.tone ?? null,
    extraRules: p.extraRules ?? null,
    knowledge: p.knowledge ?? [],
    // MIA-CARDS.1 — card sets the scenario's prompt should offer (production
    // passes these on the WhatsApp channel only; evals replay that channel).
    cardSets: p.cardSets ?? [],
    // A fixed clock so scenario wording ("tomorrow") stays coherent run to
    // run: the studio's calendar date at the scenario's `now`.
    today: p.today ?? dayStrIn(new Date(nowMs), DEFAULT_TZ),
    // MIATIME.1: the time of day and tomorrow, from the same instant, as the
    // live turn passes its one clock.
    nowMs,
    zone: DEFAULT_TZ,
    identityPreverified: !!p.identityPreverified,
    // AGENT-AUTH.3 — the sender's number is on more than one PERSON, so Mia
    // must ask WHICH account by email and never read out what is on file.
    // Dropping this (and knownContact) made those prompt blocks unreachable
    // from the harness, so no scenario could ever test the behaviour they
    // mandate — only prompt.test.js's "the text renders" check existed.
    multipleAccounts: !!p.multipleAccounts,
    knownContact: p.knownContact ?? null,
    // MIARESULT.1: a scenario's `openRequests` are agent_membership_requests
    // rows (kind, details, created_at) still pending in this chat. They are
    // rendered by the function the live turn renders them with.
    openRequestsBlock: openRequestsBlock(shapeOpenRequests(scenario.openRequests, { nowMs, zone: DEFAULT_TZ })),
    // MIAVIEW.1: a scenario's `bookingsInView` is what list_my_upcoming_bookings
    // returned as the turn started, rendered by the function the live turn
    // renders it with (which shows nothing for an answer that is not certain).
    bookingsInViewBlock: bookingsInViewBlock(scenario.bookingsInView),
  })
  // MIAPREFILL.1 — the same builder production uses, so a scenario can never
  // send a shape production would refuse (the MIA-HYGIENE.7 drift lesson).
  // MIAHISTORYDATES.1 — the zone and the clock production passes, so a row
  // with a created_at on an earlier day carries its date. A history with no
  // created_at (the first scenario set) is rendered exactly as before.
  // MIAVIEW.1 — the channel production passes, so a studio message that was
  // not hers opens with who sent it. A scenario's outbound row that names no
  // source is hers, as every such row has always read; one that is a
  // person's, a reminder or a broadcast says so with the columns the real
  // row carries (source 'api', and sent_by or broadcast_id).
  const history = (scenario.history || []).map((row) => (row?.direction === 'outbound' && row.source == null ? { ...row, source: 'agent' } : row))
  const { messages, reason } = buildReplyTurnMessages(history, { maxMessages: 20, zone: DEFAULT_TZ, nowMs, channel: 'whatsapp' })
  if (reason) throw new Error(`scenario ${scenario.id || '(unnamed)'} has no turn to answer: ${reason}`)
  return { system, messages, tools, block: plan.block }
}

// What one model call used, added into a running total. The API's own field
// names, so estimateAnthropicCostCents can price the total.
export function addUsage(total, usage) {
  if (!usage) return total
  for (const key of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
    total[key] = (total[key] || 0) + (Number(usage[key]) || 0)
  }
  if (usage.cache_creation) {
    total.cache_creation ||= { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }
    for (const key of ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens']) {
      total.cache_creation[key] += Number(usage.cache_creation[key]) || 0
    }
  }
  return total
}

async function liveCallModel({ system, messages, tools, apiKey, effort = EVAL_EFFORT }) {
  const res = await fetch(ANTHROPIC_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    // MIA-SONNET5 — model, thinking mode and max_tokens all come from
    // production rather than being restated here. The harness is only useful
    // insofar as it sends what production sends.
    body: JSON.stringify({
      model: AGENT_MODEL,
      max_tokens: MODEL_MAX_TOKENS,
      thinking: AGENT_THINKING,
      output_config: { effort },
      system,
      messages,
      tools,
    }),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Anthropic ${res.status}: ${detail.slice(0, 300)}`)
  }
  return res.json()
}

function dispatchMock(scenario, name, input, outcome) {
  const mock = scenario.tools?.[name]
  if (mock === undefined) {
    outcome.unexpectedTools.push(name)
    return { error: 'This tool is not available right now.' }
  }
  return typeof mock === 'function' ? mock(input) : mock
}

/**
 * Run one scenario through the real agent loop.
 * @returns outcome { block, toolCalls, unexpectedTools, action, text, reason, category, options, iterationsExhausted, turns, modelCalls, usage }
 */
export async function runScenario(scenario, { apiKey, callModel = liveCallModel, effort = EVAL_EFFORT } = {}) {
  const { system, messages, tools, block } = buildScenarioRequest(scenario)
  const outcome = {
    block,
    toolCalls: [],
    unexpectedTools: [],
    iterationsExhausted: false,
    turns: [],
    modelCalls: 0,
    usage: {},
  }

  let modelText = ''
  let iterations = MAX_TOOL_ITERATIONS
  let done = false
  while (iterations-- > 0 && !done) {
    const data = await callModel({ system, messages, tools, apiKey, effort })
    outcome.modelCalls += 1
    addUsage(outcome.usage, data.usage)
    const content = data.content || []
    outcome.turns.push(content)

    if (data.stop_reason === 'tool_use') {
      messages.push({ role: 'assistant', content })
      const toolResults = []
      for (const block of content) {
        if (block.type !== 'tool_use') continue
        outcome.toolCalls.push({ name: block.name, input: block.input || {} })
        const result = dispatchMock(scenario, block.name, block.input || {}, outcome)
        // MIARESULT.1: stamped as the live turn stamps it, so a mocked result
        // reaches the model in the shape production sends.
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: JSON.stringify(withActionOutcome(block.name, result)),
        })
      }
      messages.push({ role: 'user', content: toolResults })
      continue
    }

    modelText = content.filter(b => b.type === 'text').map(b => b.text).join('\n')
    done = true
  }
  if (!done) outcome.iterationsExhausted = true

  const parsed = parseAgentResponse(modelText)
  outcome.action = parsed.action
  outcome.text = parsed.text
  outcome.reason = parsed.reason
  outcome.category = parsed.category
  if (parsed.options) outcome.options = parsed.options
  return outcome
}
