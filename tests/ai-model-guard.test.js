// AIMODELS.1 — a Claude model name lives in one file.
//
// src/lib/ai-models.js lists every model the app calls, what it costs and
// when it retires. A model name typed anywhere else is a name the list cannot
// price, cannot warn about and cannot change in one place: the in-app
// assistant stayed on a retired model for six months that way.
//
// This file fails when:
//   - a model name is typed in source outside the list (tests may name one in
//     a fixture; a comment counts, because the next reader copies it);
//   - a listed model is within 60 days of its retirement date, or past it;
//   - the list has not been checked against Anthropic's model reference for
//     180 days. The fix is to read the reference, correct the list and move
//     MODELS_CHECKED_ON. A model's retirement is announced after the list was
//     written, so a list nobody re-reads warns about nothing.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { AI_MODELS, MODELS_CHECKED_ON } from '../src/lib/ai-models.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const LIST = 'src/lib/ai-models.js'
const FOLDERS = ['src', 'shared', 'evals', 'scripts', 'mobile/app', 'mobile/lib', 'mobile/components']
const DAY_MS = 24 * 60 * 60 * 1000

// claude-<family>-<n>, claude-<family>-<n>-<n>, with or without a dated suffix,
// and the older claude-<n>-<family> spelling.
const MODEL_NAME = /\bclaude-(?:(?:opus|sonnet|haiku|fable|mythos)-\d+(?:-\d+)*|\d+(?:-\d+)*-(?:opus|sonnet|haiku)(?:-\d+)*)\b/g

const isSource = (f) => /\.(js|jsx|mjs|cjs|ts|tsx)$/.test(f)
  && !/\.(test|spec)\.[a-z]+$/.test(f)
  && !f.split(path.sep).includes('node_modules')
  && !f.split(path.sep).includes('__mocks__')

const files = FOLDERS.filter((d) => existsSync(path.join(ROOT, d))).flatMap((d) =>
  readdirSync(path.join(ROOT, d), { recursive: true })
    .map(String)
    .filter(isSource)
    .map((f) => path.join(d, f).split(path.sep).join('/')))

function namesIn(file) {
  const out = []
  readFileSync(path.join(ROOT, file), 'utf8').split('\n').forEach((line, i) => {
    for (const m of line.matchAll(MODEL_NAME)) out.push(`${file}:${i + 1} ${m[0]}`)
  })
  return out
}

describe('a Claude model name lives in one file', () => {
  it('finds the source', () => {
    expect(files.length).toBeGreaterThan(2000)
    expect(files).toContain(LIST)
  })

  it('the pattern sees every spelling', () => {
    const seen = (s) => [...s.matchAll(MODEL_NAME)].map((m) => m[0])
    expect(seen("model: 'claude-sonnet-5-5'")).toEqual(['claude-sonnet-5-5'])
    expect(seen('claude-sonnet-4-20250514 and claude-3-5-haiku-20241022')).toEqual(['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'])
    expect(seen('claude-opus-5, claude-haiku-4-5')).toEqual(['claude-opus-5', 'claude-haiku-4-5'])
    expect(seen('the claude-api skill and claude-code')).toEqual([])
  })

  it('no model name is typed outside the list', () => {
    expect(files.filter((f) => f !== LIST).flatMap(namesIn)).toEqual([])
  })

  it('the list itself names only the models it lists', () => {
    const typed = new Set(namesIn(LIST).map((hit) => hit.split(' ')[1]))
    expect([...typed].sort()).toEqual(Object.keys(AI_MODELS).sort())
  })
})

describe('no listed model is about to retire', () => {
  const today = Date.now()

  it('every model is more than 60 days from its retirement date', () => {
    const soon = Object.entries(AI_MODELS)
      .filter(([, m]) => m.retiresOn && Date.parse(`${m.retiresOn}T00:00:00Z`) - today < 60 * DAY_MS)
      .map(([name, m]) => `${name} retires on ${m.retiresOn}: move its jobs in MODEL_FOR to a current model`)
    expect(soon).toEqual([])
  })

  it('the list was checked against the model reference in the last 180 days', () => {
    const age = Math.floor((today - Date.parse(`${MODELS_CHECKED_ON}T00:00:00Z`)) / DAY_MS)
    expect(age, `src/lib/ai-models.js was last checked ${age} days ago: read Anthropic's model reference, correct prices and retirement dates, then move MODELS_CHECKED_ON`).toBeLessThanOrEqual(180)
    expect(age).toBeGreaterThanOrEqual(0)
  })
})
