// MCPAGENT.2 — the scheduled-agent door: the second door onto the tool registry
// (`src/lib/agent-tools/`), beside the staff MCP server's `runTool`. (The
// in-app assistant's bridge was a third; it was retired with the assistant.)
// A run (./run-job.js) and a job kind's `gather`
// reach a tool only through here.
//
// What this door owns:
//
//   the caller    an agent's user object (./agent-user.js), never a person;
//   the studio    ALWAYS the agent's own (`user.activeLocation`). `studio_id`
//                 is stripped from the advertised schema and from the input,
//                 so neither the model nor text it has read can name another;
//   the menu      the job kind's tool list, never the whole registry;
//   writes        a tool with `writes: true` runs only in a kind that allows
//                 writes;
//   pay           a tool that declares `readsPay` runs only for an agent that
//                 may read pay;
//   person-only   a tool that declares `needsPerson` acts in its caller's own
//                 name, and an agent is nobody;
//   the limit     MAX_TOOL_CALLS_PER_RUN calls a run, refused ones included;
//   contact reach the agent's one studio (`readableStudioIds`);
//   email         every address in a result leaves masked (Richard, 1 Dec
//                 2026): a scheduled agent has no use for a full address, and
//                 its output is emailed on. Phones are masked by the tool
//                 bodies already;
//   the log       one `agent_tool_calls` row per call, refused or not: the
//                 tool's name, whether it worked, the refusal code and how
//                 long it took. Never an argument, never a result.
//
// Then `runToolAtStudio`, so the tool's own gate and body are the same code
// that serves people. The door can only narrow what the agent's role allows.
//
// What it does NOT own: the organisation's Agent access switch. That is asked
// once, at the start of a run (`agentAccessOn` below; off means the run is
// `skipped_off`), not on every call. And it keeps its own log: the staff MCP
// server's log is the only signal for whether a person has ever connected an
// agent, so nothing here writes to it (tests/agent-door-guard.test.js).

import { TOOLS } from '@/lib/agent-tools/index.js'
import { parseToolInput, runToolAtStudio, toolSchemaWithoutStudio } from '@/lib/agent-tools/registry'
import { maskEmail } from '@/lib/audience-preview'
import { logError } from '@/lib/log'
import { MAX_TOOL_CALLS_PER_RUN } from './constants'

const SCOPE = 'studio-agents'

/** The keys whose string value is an email address, at any depth of a tool result. */
const EMAIL_KEYS = new Set(['email', 'to_email', 'from_email', 'reply_to'])

/** The longest tool name the log stores: the registry's own names are far shorter. */
const MAX_LOGGED_TOOL_NAME = 100

const MESSAGES = Object.freeze({
  call_limit: `This run has used all ${MAX_TOOL_CALLS_PER_RUN} of its tool calls. Finish with what you have.`,
  tool_not_allowed: 'That tool is not part of this job.',
  writes_not_allowed: 'This job only reads. It cannot use a tool that changes anything.',
  pay_not_allowed: 'This agent is not allowed to read pay.',
  needs_person: 'That tool acts in the name of the person who calls it, so an agent cannot use it.',
  tool_failed: 'The tool failed. The error has been logged.',
})

const refusal = (code) => ({ ok: false, code, message: MESSAGES[code] })

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * A deep copy of a tool result with every email address masked: a string under
 * `email`, `to_email`, `from_email` or `reply_to`, at any depth, becomes what
 * the audience sample shows (`maskEmail`: `ri•••@example.com`). A string under
 * one of those keys that is not an address becomes null, never passed through.
 * Arrays and plain objects are walked; nothing else is changed.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
export function maskEmailsForAgent(value) {
  if (Array.isArray(value)) return value.map(maskEmailsForAgent)
  if (!isPlainObject(value)) return value
  const out = {}
  for (const [key, inner] of Object.entries(value)) {
    out[key] = EMAIL_KEYS.has(key) && typeof inner === 'string' ? maskEmail(inner) : maskEmailsForAgent(inner)
  }
  return out
}

/**
 * Whether the organisation's Agent access switch (`org_settings.mcp_enabled`)
 * is on: the one master switch for people's agents and scheduled ones. An
 * organisation with no settings row yet has it off.
 *
 * @param {object} db a service-role supabase client
 * @param {string} organizationId
 * @returns {Promise<boolean>}
 * @throws when the switch cannot be read: an unread switch is neither on nor off.
 */
export async function agentAccessOn(db, organizationId) {
  if (!organizationId) throw new Error('agentAccessOn: an organisation id is required')
  const { data, error } = await db.from('org_settings')
    .select('mcp_enabled')
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the Agent access switch: ${error.message}`)
  return data?.mcp_enabled === true
}

/**
 * Open the door for one run of one agent.
 *
 * @param {{ db: object, user: object, agent: { id: string }, kind: { key: string, tools: ReadonlyArray<string>, allowWrites: boolean },
 *   runId: string, nowMs?: number }} args
 *   `db` is a service-role client; `user` is loadAgentUser()'s user; `runId` is the agent_runs row this run claimed.
 * @returns {{
 *   definitions: () => Array<{ name: string, description: string, input_schema: object }>,
 *   call: (name: string, rawInput?: unknown) => Promise<{ ok: true, data: unknown } | { ok: false, code: string, message: string }>,
 *   callCount: () => number,
 * }}
 */
export function createAgentDoor({ db, user, agent, kind, runId, nowMs = Date.now() }) {
  if (user?.isServiceAccount !== true) throw new TypeError('createAgentDoor: the caller must be a studio agent')
  const studio = user.activeLocation
  if (!studio?.id || !studio.organization_id) throw new TypeError('createAgentDoor: the agent has no studio')
  if (!Array.isArray(kind?.tools)) throw new TypeError('createAgentDoor: a job kind is required')
  if (typeof runId !== 'string' || !runId) throw new TypeError('createAgentDoor: a run id is required')

  const allowed = new Set(kind.tools)
  let calls = 0

  /** The refusal this agent would ALWAYS get for this tool in this kind, or null. */
  function standingRefusal(tool) {
    if (tool.writes && kind.allowWrites !== true) return refusal('writes_not_allowed')
    if (tool.readsPay && user.mayReadPay !== true) return refusal('pay_not_allowed')
    if (tool.needsPerson) return refusal('needs_person')
    return null
  }

  async function decide(name, rawInput) {
    if (calls > MAX_TOOL_CALLS_PER_RUN) return refusal('call_limit')

    const tool = typeof name === 'string' && allowed.has(name) ? BY_NAME.get(name) : undefined
    if (!tool) return refusal('tool_not_allowed')

    const refused = standingRefusal(tool)
    if (refused) return refused

    // The studio is the agent's, never the model's. Strip any studio_id it
    // sent so no tool body can read one.
    const { studio_id: _ignored, ...input } = isPlainObject(rawInput) ? rawInput : {}

    const parsed = parseToolInput(tool, input)
    if (!parsed.ok) return parsed

    const result = await runToolAtStudio(tool, parsed.input, {
      db, user, studio, nowMs,
      enabledOrgIds: [studio.organization_id],
      readableStudioIds: [studio.id],
    })
    return result.ok ? { ok: true, data: maskEmailsForAgent(result.data) } : result
  }

  /** One row per call. A row that cannot be written is logged, and the call stands. */
  async function record(name, result, startedMs) {
    const row = {
      run_id: runId,
      tool: typeof name === 'string' && name ? name.slice(0, MAX_LOGGED_TOOL_NAME) : '(unknown)',
      ok: result.ok === true,
      error_code: result.ok === true ? null : result.code,
      duration_ms: Math.max(0, Math.round(Date.now() - startedMs)),
    }
    try {
      const { error } = await db.from('agent_tool_calls').insert(row)
      if (error) logError(SCOPE, 'tool call not recorded', { err: error, runId, agentId: agent?.id, tool: row.tool })
    } catch (err) {
      logError(SCOPE, 'tool call not recorded', { err, runId, agentId: agent?.id, tool: row.tool })
    }
  }

  return {
    /** The tools to advertise to the model: the kind's, in the kind's order, less any this agent would always be refused. */
    definitions() {
      return kind.tools
        .map((name) => BY_NAME.get(name))
        .filter((tool) => tool && !standingRefusal(tool))
        .map((tool) => ({ name: tool.name, description: tool.description, input_schema: toolSchemaWithoutStudio(tool) }))
    },

    async call(name, rawInput) {
      const startedMs = Date.now()
      calls += 1
      let result
      try {
        result = await decide(name, rawInput)
      } catch (err) {
        // runToolAtStudio catches its own; this is a throw from the door itself.
        logError(SCOPE, 'tool door failed', { err, runId, agentId: agent?.id })
        result = refusal('tool_failed')
      }
      await record(name, result, startedMs)
      return result
    },

    /** Every call made through this door so far, refused ones included. */
    callCount() {
      return calls
    },
  }
}
