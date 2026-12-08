// AIMODELS.1 — the model list and its prices.
import { describe, it, expect } from 'vitest'
import { AI_MODELS, MODEL_FOR, MODELS_CHECKED_ON, REFUSES, modelPrice, modelRefuses } from './ai-models.js'

describe('the model list', () => {
  it('every job runs on a listed model', () => {
    for (const [job, name] of Object.entries(MODEL_FOR)) {
      expect(Object.keys(AI_MODELS), `MODEL_FOR.${job}`).toContain(name)
    }
  })

  it('every listed model has a label, three prices and a retirement date or null', () => {
    for (const [name, m] of Object.entries(AI_MODELS)) {
      expect(name).toMatch(/^claude-[a-z]+-\d+(-\d+)?$/)
      expect(m.label, name).toBeTruthy()
      for (const k of ['inputCents', 'outputCents', 'cacheReadCents']) {
        expect(m[k], `${name}.${k}`).toBeGreaterThan(0)
      }
      expect(m.outputCents).toBeGreaterThan(m.inputCents)
      expect(m.cacheReadCents).toBeLessThan(m.inputCents)
      if (m.retiresOn !== null) expect(m.retiresOn, name).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      for (const shape of m.refuses) expect(Object.values(REFUSES)).toContain(shape)
    }
  })

  it('carries the day it was last checked', () => {
    expect(MODELS_CHECKED_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(AI_MODELS)).toBe(true)
    expect(Object.isFrozen(MODEL_FOR)).toBe(true)
    expect(Object.isFrozen(AI_MODELS['claude-sonnet-5'])).toBe(true)
  })
})

describe('which model a job runs on', () => {
  it('the agent runs on the current Sonnet', () => {
    expect(MODEL_FOR.mia).toBe('claude-sonnet-5-5')
  })

  it('the jobs no test set can judge yet stay where they were', () => {
    expect(MODEL_FOR.followups).toBe('claude-sonnet-5')
    expect(MODEL_FOR.approvalSuggest).toBe('claude-sonnet-5')
  })

  it('the sequence builder forces a tool, so it stays on a model that allows it', () => {
    expect(modelRefuses(MODEL_FOR.sequenceBuilder, REFUSES.FORCED_TOOL_CHOICE)).toBe(false)
  })
})

describe('modelPrice', () => {
  it('prices Sonnet 5 and 5.5 at $2 in and $10 out', () => {
    expect(modelPrice('claude-sonnet-5')).toMatchObject({ inputCents: 200, outputCents: 1000, listed: true })
    expect(modelPrice('claude-sonnet-5-5')).toMatchObject({ inputCents: 200, outputCents: 1000, listed: true })
  })

  it('prices a cache read on Sonnet 5.5 at half of Sonnet 5', () => {
    expect(modelPrice('claude-sonnet-5-5').cacheReadCents).toBe(10)
    expect(modelPrice('claude-sonnet-5').cacheReadCents).toBe(20)
  })

  it('keeps Sonnet 4.6 at $3 in and $15 out', () => {
    expect(modelPrice('claude-sonnet-4-6')).toMatchObject({ inputCents: 300, outputCents: 1500, cacheReadCents: 30, listed: true })
  })

  it('prices a name that is not on the list by its family, as before', () => {
    expect(modelPrice('claude-opus-4-8')).toMatchObject({ inputCents: 500, outputCents: 2500, cacheReadCents: 50, listed: false })
    expect(modelPrice('claude-haiku-4-5')).toMatchObject({ inputCents: 100, outputCents: 500, listed: false })
    expect(modelPrice('something-else')).toMatchObject({ inputCents: 300, outputCents: 1500, listed: false })
    expect(modelPrice(undefined)).toMatchObject({ inputCents: 300, listed: false })
  })

  it('is not fooled by an inherited property name', () => {
    expect(modelPrice('constructor').listed).toBe(false)
    expect(modelPrice('toString').listed).toBe(false)
  })
})

describe('modelRefuses', () => {
  it('knows which models check that thinking is sent back to the conversation it came from', () => {
    expect(modelRefuses('claude-sonnet-5-5', REFUSES.THINKING_AFTER_EDIT)).toBe(true)
    expect(modelRefuses('claude-opus-5-5', REFUSES.THINKING_AFTER_EDIT)).toBe(true)
    expect(modelRefuses('claude-sonnet-5', REFUSES.THINKING_AFTER_EDIT)).toBe(false)
    expect(modelRefuses('claude-sonnet-4-6', REFUSES.THINKING_AFTER_EDIT)).toBe(false)
  })

  it('knows what the newest Sonnet refuses', () => {
    expect(modelRefuses('claude-sonnet-5-5', REFUSES.FORCED_TOOL_CHOICE)).toBe(true)
    expect(modelRefuses('claude-sonnet-5-5', REFUSES.THINKING_DISABLED)).toBe(true)
    expect(modelRefuses('claude-sonnet-5-5', REFUSES.SAMPLING_PARAMETERS)).toBe(true)
    expect(modelRefuses('claude-sonnet-5', REFUSES.FORCED_TOOL_CHOICE)).toBe(false)
    expect(modelRefuses('claude-sonnet-4-6', REFUSES.BUDGET_TOKENS)).toBe(false)
    expect(modelRefuses('not-a-model', REFUSES.BUDGET_TOKENS)).toBe(false)
  })
})
