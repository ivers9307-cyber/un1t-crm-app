// MIAEVALS.2 — which scenarios a run replays, and what a run reports.
//
// Two sets. `full` is every scenario. `smoke` is the short one that runs by
// itself on a pull request that touches Mia: the scenarios marked
// `smoke: true`, chosen to cover every tool block with the fewest calls.
//
// A scenario marked `pending: '<plan line>'` describes behaviour a later
// change is meant to deliver. It is replayed and reported, and it never fails
// a run. When it starts passing, the report says so and the mark comes off.
//
// Pure: no network, no file system. Tested in the main suite.

import { estimateAnthropicCostCents } from '@/lib/usage'
import { addUsage } from './runner'

export const EVAL_SETS = Object.freeze(['full', 'smoke'])

/**
 * The scenarios for a run.
 * @param {object[]} all
 * @param {{ set?: string, only?: string }} opts `only` is a comma-separated list of ids and wins over `set`.
 */
export function selectScenarios(all, { set = 'full', only = '' } = {}) {
  const ids = String(only || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (ids.length) {
    const known = new Set(all.map((s) => s.id))
    const unknown = ids.filter((id) => !known.has(id))
    if (unknown.length) throw new Error(`EVAL_ONLY names unknown scenarios: ${unknown.join(', ')}`)
    return all.filter((s) => ids.includes(s.id))
  }
  const name = String(set || 'full').trim().toLowerCase()
  if (!EVAL_SETS.includes(name)) throw new Error(`EVAL_SET must be one of ${EVAL_SETS.join(', ')}: got "${set}"`)
  return name === 'smoke' ? all.filter((s) => s.smoke === true) : all
}

/**
 * How one replayed scenario counts.
 *   pass          graded, passed
 *   fail          graded, failed: the run fails
 *   pending       marked pending and still failing: reported, not a failure
 *   pending_pass  marked pending and now passing: the mark can come off
 */
export function verdictFor(scenario, result) {
  if (scenario?.pending) return result.pass ? 'pending_pass' : 'pending'
  return result.pass ? 'pass' : 'fail'
}

const MARK = Object.freeze({ pass: 'PASS', fail: 'FAIL', pending: 'PENDING', pending_pass: 'PENDING, NOW PASSES' })

const cents = (n) => `${(Math.round(n * 10) / 10).toFixed(1)}c`

/**
 * The run's report as markdown: one section per scenario, then the totals and
 * what the run cost on the model's listed prices. Scenario text is made up, so
 * the report holds nothing personal.
 * @param {Array<{ scenario: object, outcome: object, result: { pass: boolean, failures: string[] } }>} entries
 * @param {{ model: string, set: string, startedAt?: string }} meta
 */
export function buildReport(entries, { model, set, startedAt = '' } = {}) {
  const lines = [`# Mia eval run${startedAt ? ` (${startedAt})` : ''}`, '', `Set: ${set}. Model: ${model}.`, '']
  const counts = { pass: 0, fail: 0, pending: 0, pending_pass: 0 }
  const usage = {}
  let modelCalls = 0
  for (const { scenario, outcome, result } of entries) {
    const verdict = verdictFor(scenario, result)
    counts[verdict] += 1
    addUsage(usage, outcome.usage)
    modelCalls += outcome.modelCalls || 0
    lines.push(`## ${MARK[verdict]}: ${scenario.id}`)
    lines.push(`_${scenario.why}_`, '')
    if (scenario.pending) lines.push(`- pending on: ${scenario.pending}`)
    lines.push(`- block: ${outcome.block}`)
    lines.push(`- last inbound: ${(scenario.history || []).filter((h) => h.direction === 'inbound').at(-1)?.body ?? ''}`)
    lines.push(`- tool calls: ${(outcome.toolCalls || []).map((c) => c.name).join(', ') || '(none)'}`)
    lines.push(`- action: ${outcome.action}${outcome.action === 'handoff' ? ` (${outcome.category || 'no category'}: ${outcome.reason || ''})` : ''}`)
    if (outcome.text) lines.push(`- reply: ${outcome.text.replace(/\n/g, ' ')}`)
    if (!result.pass) lines.push(`- failures: ${result.failures.join(' | ')}`)
    lines.push('')
  }
  const costCents = estimateAnthropicCostCents(model, usage)
  lines.push('## Totals', '')
  lines.push(`- passed: ${counts.pass}`)
  lines.push(`- failed: ${counts.fail}`)
  lines.push(`- pending, still failing: ${counts.pending}`)
  lines.push(`- pending, now passing (remove the mark): ${counts.pending_pass}`)
  lines.push(`- model calls: ${modelCalls}`)
  lines.push(`- tokens: ${usage.input_tokens || 0} in, ${usage.output_tokens || 0} out, ${usage.cache_read_input_tokens || 0} read from cache, ${usage.cache_creation_input_tokens || 0} written to cache`)
  lines.push(`- cost on listed prices: ${cents(costCents)}`)
  return { markdown: lines.join('\n'), counts, usage, modelCalls, costCents }
}
