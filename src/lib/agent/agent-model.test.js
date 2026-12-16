// MIAMODEL.1: the agent's requests hold nothing the model it runs on refuses.
//
// A model is changed in one place (MODEL_FOR in @/lib/ai-models). What that
// one line cannot show is whether the requests already written for the old
// model are still accepted by the new one: a refused shape answers 400 on
// every call, which for the agent is every customer message. This file reads
// the files that send her model and fails when one of them holds a shape the
// model on the list refuses.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { AI_MODELS, MODEL_FOR, modelRefuses, REFUSES } from '@/lib/ai-models'
import { AGENT_MODEL, AGENT_THINKING } from './auto-reply'

const ROOT = process.cwd()
// The files that send a request on the agent's model. A new one is added
// here; the last test fails until it is.
const SENDERS = [
  'src/lib/agent/auto-reply.js',
  'src/lib/wa-studio-pick/classify.js',
  'evals/agent/runner.js',
  'evals/agent/mia.eval.js',
]

const isCode = (f) => /\.(js|jsx|mjs)$/.test(f) && !/\.test\.(js|jsx|mjs)$/.test(f)
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__mocks__' || name === '__fixtures__') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (isCode(name)) out.push(full)
  }
  return out
}
// What a file sends, without what it says: comment lines are prose and may
// name a shape in order to warn against it.
const codeOf = (file) => readFileSync(path.join(ROOT, file), 'utf8')
  .split('\n')
  .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
  .join('\n')

const IMPORTS_AGENT_MODEL = /import\s*\{[^}]*\bAGENT_MODEL\b[^}]*\}\s*from\s*['"][^'"]*auto-reply['"]/
const NAMES_THE_JOB = /\bMODEL_FOR\.mia\b/

describe('the agent\'s model', () => {
  it('is the one the list gives the job, and is on the list', () => {
    expect(AGENT_MODEL).toBe(MODEL_FOR.mia)
    expect(Object.keys(AI_MODELS)).toContain(AGENT_MODEL)
  })

  it('thinking is adaptive and nothing else: a model that refuses thinking switched off gets no such request', () => {
    expect(AGENT_THINKING).toEqual({ type: 'adaptive' })
  })
})

describe('no file that sends the agent\'s model holds a shape it refuses', () => {
  it('finds the files', () => {
    for (const file of SENDERS) expect(codeOf(file).length, file).toBeGreaterThan(100)
  })

  it('a forced tool choice', () => {
    if (!modelRefuses(AGENT_MODEL, REFUSES.FORCED_TOOL_CHOICE)) return
    for (const file of SENDERS) expect(codeOf(file), file).not.toMatch(/\btool_choice\b/)
  })

  it('thinking switched off, or a thinking budget', () => {
    for (const file of SENDERS) {
      if (modelRefuses(AGENT_MODEL, REFUSES.THINKING_DISABLED)) expect(codeOf(file), file).not.toMatch(/type:\s*['"]disabled['"]/)
      if (modelRefuses(AGENT_MODEL, REFUSES.BUDGET_TOKENS)) expect(codeOf(file), file).not.toMatch(/\bbudget_tokens\b/)
    }
  })

  it('a sampling parameter', () => {
    if (!modelRefuses(AGENT_MODEL, REFUSES.SAMPLING_PARAMETERS)) return
    for (const file of SENDERS) expect(codeOf(file), file).not.toMatch(/\b(temperature|top_p|top_k)\b/)
  })

  it('thinking sent back after the prompt or tools changed: the turn\'s loop asks the watch before every request', () => {
    if (!modelRefuses(AGENT_MODEL, REFUSES.THINKING_AFTER_EDIT)) return
    const loop = codeOf('src/lib/agent/auto-reply.js')
    expect(loop).toMatch(/createPrefixWatch\(\)/)
    expect(loop).toMatch(/\.beforeRequest\(\{\s*system,\s*tools,\s*messages\s*\}\)/)
  })

  it('the list above is every file that sends her model', () => {
    const found = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'evals'))]
      .map((full) => path.relative(ROOT, full).split(path.sep).join('/'))
      .filter((file) => file !== 'src/lib/ai-models.js')
      .filter((file) => {
        const text = codeOf(file)
        return IMPORTS_AGENT_MODEL.test(text) || NAMES_THE_JOB.test(text)
      })
      .sort()
    expect(found).toEqual([...SENDERS].sort())
  })
})
