// AGENT-EVALS.1 — live replay evals for Mia. Run with: npm run eval:mia
// (`npm run eval:agent` runs these and the Hyrox generation eval together.)
//
// Calls the REAL Anthropic API with the production prompt + tools (the model
// in MODEL_FOR.mia). Needs ANTHROPIC_API_KEY in the environment or .env.local:
// without it every scenario SKIPS with a notice, so this file is safe to
// invoke anywhere. Never part of `npm test`: model calls are non-deterministic
// and cost money.
//
// MIAEVALS.2 — two sets (select.js):
//   npm run eval:mia                     every scenario
//   EVAL_SET=smoke npm run eval:mia      the short set, covering every tool block
//   EVAL_ONLY=id-one,id-two npm run eval:mia
// The short set runs by itself on a pull request that touches Mia
// (.github/workflows/mia-evals.yml). The report says what the run used and
// what it cost on the listed prices, so the cost is read, not guessed.
//
// The report of the last run lands in evals/output/last-run.md for eyeballing
// tone alongside the hard assertions, and in the job summary on GitHub.

import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { SCENARIOS } from './scenarios'
import { runScenario } from './runner'
import { evaluateOutcome } from './assertions'
import { selectScenarios, verdictFor, buildReport } from './select'
import { AGENT_MODEL } from '@/lib/agent/auto-reply'

const API_KEY = process.env.ANTHROPIC_API_KEY
const EVAL_SET = process.env.EVAL_SET || 'full'
const selected = selectScenarios(SCENARIOS, { set: EVAL_SET, only: process.env.EVAL_ONLY })
// One entry per scenario: a retried scenario keeps its last attempt.
const report = new Map()

describe.skipIf(!API_KEY)('Mia replay evals (live model)', () => {
  if (!API_KEY) return

  for (const scenario of selected) {
    it(scenario.id, { timeout: 90_000, retry: 1 }, async () => {
      const outcome = await runScenario(scenario, { apiKey: API_KEY })
      const result = evaluateOutcome(scenario.expect, outcome)

      report.set(scenario.id, { scenario, outcome, result })

      const verdict = verdictFor(scenario, result)
      if (!result.pass) {
        // Surface the full picture in the failure output.
        const calls = outcome.toolCalls.map(c => `${c.name}(${JSON.stringify(c.input)})`).join('\n    ')
        console.error(
          `\n${verdict === 'pending' ? 'pending' : '✗'} ${scenario.id} — ${scenario.why}\n` +
          `  block: ${outcome.block}\n` +
          `  tool calls:\n    ${calls || '(none)'}\n` +
          `  action: ${outcome.action}${outcome.action === 'handoff' ? ` (${outcome.reason})` : ''}\n` +
          `  reply: ${outcome.text}\n` +
          `  failures:\n    - ${result.failures.join('\n    - ')}\n`,
        )
      }
      // A pending scenario is replayed and reported, and never fails the run.
      if (verdict === 'pending' || verdict === 'pending_pass') return
      expect(result.failures, scenario.why).toEqual([])
    })
  }
})

if (!API_KEY) {
  it('skipped — no ANTHROPIC_API_KEY', () => {
    console.warn(
      '[agent-evals] ANTHROPIC_API_KEY is not set. Add it to .env.local '
      + '(same key the Vercel deployment uses) and re-run npm run eval:mia.',
    )
    expect(true).toBe(true)
  })
}

afterAll(() => {
  if (report.size === 0) return
  const { markdown, costCents } = buildReport([...report.values()], {
    model: AGENT_MODEL,
    set: process.env.EVAL_ONLY ? `only ${process.env.EVAL_ONLY}` : EVAL_SET,
    startedAt: new Date().toISOString(),
  })
  const out = path.join(process.cwd(), 'evals', 'output')
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'last-run.md'), markdown)
  // On GitHub the report is the job's summary page.
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
  console.warn(`[agent-evals] ${report.size} scenarios, about ${(costCents / 100).toFixed(2)} USD on listed prices`)
})
