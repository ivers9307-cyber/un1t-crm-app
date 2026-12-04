// MCPAGENT.2 — what a job kind is. A kind is the fixed half of a job: what an
// agent gathers, which registry tools it may use, and what the model is asked.
// A job (public.agent_jobs, mig 889) names a kind by key and adds the time,
// the days and the people. Kinds are code, listed in ./index.js; the CHECK on
// agent_jobs.kind is the database's copy of that list.
//
// The model never supplies a fact: `gather` (code) returns the Facts, each
// with an id, and a brief item exists only for an id gather returned
// (../brief-doc.js). `gather` reads through `call`, the scheduled-agent door
// (../tool-door.js), so it sees exactly what the agent's role allows.

import { TOOLS } from '@/lib/agent-tools/index.js'
import { WEB_PERMISSIONS } from 'shared/permissions'

/**
 * Thrown by a kind's `gather` when it cannot get its facts (a refused or
 * failed tool call, an answer in an unexpected shape). The run fails with
 * this `code`; it is never turned into an empty brief.
 */
export class GatherError extends Error {
  /** @param {string} code a DoorResult code, or one the kind names @param {string} [message] */
  constructor(code, message) {
    super(message || code)
    this.name = 'GatherError'
    this.code = code
  }
}

/**
 * @typedef {{ id: string, title: string, meta: string[], group_id?: string, tags?: string[] }} Fact
 */

/**
 * What a kind's `gather` returned, in one shape: a bare list is
 * `{ facts, groups: null }` (ungrouped), `{ facts, groups }` with two lists
 * is itself (grouped). The one place that reads the two forms.
 *
 * @param {unknown} result
 * @returns {{ facts: Fact[], groups: Array<{ id: string, title: string, note?: string }> | null, layout?: object }}
 * @throws {GatherError} `bad_gather_result` for anything else: a gather that
 *   answered in no known shape has failed, it has not found an empty day.
 */
export function normaliseGathered(result) {
  if (Array.isArray(result)) return { facts: result, groups: null }
  if (result && typeof result === 'object' && Array.isArray(result.facts) && Array.isArray(result.groups)) {
    // SALESBRIEF.2 — a grouped kind may add a layout (headline, stats, sections): see ../brief-doc.js.
    const layout = result.layout && typeof result.layout === 'object' && !Array.isArray(result.layout) ? result.layout : null
    return layout ? { facts: result.facts, groups: result.groups, layout } : { facts: result.facts, groups: result.groups }
  }
  throw new GatherError('bad_gather_result', 'gather returned neither a list of facts nor { facts, groups }')
}

/**
 * Declare a job kind.
 *
 * Fact: `{ id: string, title: string, meta: string[] }`, all CRM data.
 * `call(toolName, input)` answers `{ ok: true, data } | { ok: false, code, message }`.
 *
 * `gather` returns either a bare list of Facts (an ungrouped brief) or, since
 * MCPAGENT.3, `{ facts, groups }` for a brief laid out in groups: `groups` is
 * `[{ id, title, note? }]` in display order, and each Fact then names its
 * group by `group_id` and may carry `tags: string[]`. `normaliseGathered`
 * reads both.
 *
 * `previous` (SALESBRIEF.2) is the job's last stored brief before today: its
 * date and its items' ids, or null when there is none or it could not be read.
 * Only a kind declared with `usesPrevious: true` is handed one; the runner
 * reads nothing for any other kind.
 *
 * `readerPermission` (BIZBRIEF.1) is a web permission a person must hold at
 * the studio, ON TOP OF Contacts, to read this kind's brief, be put on its
 * list, be emailed it or be pushed that it is ready. A kind whose gather reads
 * through a tool gated on more than Contacts declares that permission here, so
 * the brief never reaches someone the tool itself would refuse.
 *
 * @param {{ key: string, label: string, description: string, instructions: string, tools: string[],
 *   allowWrites?: boolean, usesPrevious?: boolean, readerPermission?: string | null,
 *   title: (args: { studio: object, localDate: string }) => string,
 *   gather: (args: { call: Function, studio: object, today: string, zone: string,
 *     previous: { local_date: string, items: Array<{ id: string, group_id: string | null }> } | null }) => Promise<Fact[] | { facts: Fact[], groups: Array<{ id: string, title: string, note?: string }> }>,
 * }} def
 * @returns {Readonly<{ key: string, label: string, description: string, instructions: string,
 *   tools: ReadonlyArray<string>, allowWrites: boolean, usesPrevious: boolean, title: Function, gather: Function }>}
 */
export function defineJobKind({ key, label, description, instructions, tools, allowWrites = false, usesPrevious = false, readerPermission = null, title, gather }) {
  for (const [name, value] of Object.entries({ key, label, description, instructions })) {
    if (typeof value !== 'string' || !value) throw new TypeError(`defineJobKind: ${name} is required`)
  }
  for (const [name, value] of Object.entries({ title, gather })) {
    if (typeof value !== 'function') throw new TypeError(`defineJobKind(${key}): ${name} must be a function`)
  }
  if (typeof allowWrites !== 'boolean') throw new TypeError(`defineJobKind(${key}): allowWrites must be true or false`)
  if (typeof usesPrevious !== 'boolean') throw new TypeError(`defineJobKind(${key}): usesPrevious must be true or false`)
  if (readerPermission !== null && !WEB_PERMISSIONS.some((permission) => permission.key === readerPermission)) {
    throw new TypeError(`defineJobKind(${key}): readerPermission must be a web permission key`)
  }
  if (!Array.isArray(tools)) throw new TypeError(`defineJobKind(${key}): tools must be an array of tool names`)

  const seen = new Set()
  for (const name of tools) {
    const tool = TOOLS.find((t) => t.name === name)
    if (!tool) throw new TypeError(`defineJobKind(${key}): ${String(name)} is not a tool in the registry`)
    if (seen.has(name)) throw new TypeError(`defineJobKind(${key}): ${name} is listed twice`)
    seen.add(name)
    if (tool.writes && !allowWrites) {
      throw new TypeError(`defineJobKind(${key}): ${name} writes, and this kind does not allow writes`)
    }
  }

  return Object.freeze({
    key, label, description, instructions, tools: Object.freeze([...tools]), allowWrites, usesPrevious, readerPermission, title, gather,
  })
}
