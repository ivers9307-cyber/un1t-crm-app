// MIAMEASURE.1 — what a turn cost and how long the customer waited.
import { describe, it, expect } from 'vitest'
import { newTurnMeasure, noteModelCall, compactTurnMeasure } from './turn-measure'

const T0 = Date.parse('2026-12-08T10:00:00.000Z')

describe('a turn that never called the model', () => {
  it('has no measure', () => {
    expect(compactTurnMeasure(newTurnMeasure(T0), { nowMs: T0 + 50 })).toBeNull()
    expect(compactTurnMeasure(null)).toBeNull()
    expect(compactTurnMeasure(undefined)).toBeNull()
  })
})

describe('a turn that called the model', () => {
  it('adds up its calls, their time and their tokens', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { model: 'test-model', effort: 'low', ms: 1200, usage: { input_tokens: 900, output_tokens: 80, cache_read_input_tokens: 4000 } })
    noteModelCall(m, { model: 'test-model', effort: 'low', ms: 800, usage: { input_tokens: 300, output_tokens: 40, cache_creation_input_tokens: 500 } })
    expect(compactTurnMeasure(m, { nowMs: T0 + 2600 })).toEqual({
      ms: 2600, model_ms: 2000, calls: 2, in: 1200, out: 120, cache_read: 4000, cache_write: 500, model: 'test-model', effort: 'low',
    })
  })

  it('counts attempts only when a call was retried', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { ms: 10, attempts: 1, usage: { input_tokens: 1, output_tokens: 1 } })
    expect(compactTurnMeasure(m, { nowMs: T0 + 10 })).not.toHaveProperty('attempts')
    noteModelCall(m, { ms: 10, attempts: 3, usage: null })
    expect(compactTurnMeasure(m, { nowMs: T0 + 20 }).attempts).toBe(4)
  })

  it('a call that failed still counts its time, with no tokens', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { model: 'test-model', ms: 60_000, attempts: 3 })
    expect(compactTurnMeasure(m, { nowMs: T0 + 61_000 })).toEqual({
      ms: 61_000, model_ms: 60_000, calls: 1, in: 0, out: 0, attempts: 3, model: 'test-model',
    })
  })

  it('says which message it answered and how long that customer waited', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { ms: 5, usage: { input_tokens: 1, output_tokens: 1 } })
    const out = compactTurnMeasure(m, { nowMs: T0 + 9000, answeredThroughIso: '2026-12-08T09:59:57.000Z', messageId: 'wamid.TEST' })
    expect(out.message_id).toBe('wamid.TEST')
    expect(out.answered_through).toBe('2026-12-08T09:59:57.000Z')
    expect(out.wait_ms).toBe(12_000)
  })

  it('leaves the wait out when it cannot be known', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { ms: 5 })
    expect(compactTurnMeasure(m, { nowMs: T0 + 10, answeredThroughIso: 'not a date' })).not.toHaveProperty('wait_ms')
    expect(compactTurnMeasure(m, { nowMs: T0 + 10, answeredThroughIso: null })).not.toHaveProperty('answered_through')
    // A clock that reads earlier than the message: no negative wait.
    expect(compactTurnMeasure(m, { nowMs: T0, answeredThroughIso: '2026-12-08T10:00:05.000Z' })).not.toHaveProperty('wait_ms')
  })

  it('records reruns and clips a long id or name', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { model: 'm'.repeat(200), effort: 'e'.repeat(200), ms: 1 })
    m.reruns = 2
    const out = compactTurnMeasure(m, { nowMs: T0 + 1, messageId: 'x'.repeat(500) })
    expect(out.reruns).toBe(2)
    expect(out.model).toHaveLength(40)
    expect(out.effort).toHaveLength(40)
    expect(out.message_id).toHaveLength(128)
  })

  it('records a reply that was held back for a newer message, and nothing when none was', () => {
    const m = newTurnMeasure(T0)
    noteModelCall(m, { ms: 1 })
    expect(compactTurnMeasure(m, { nowMs: T0 + 1 })).not.toHaveProperty('drafts_dropped')
    m.draftsDropped = 1
    expect(compactTurnMeasure(m, { nowMs: T0 + 1 }).drafts_dropped).toBe(1)
  })

  it('never throws on a missing measure or odd numbers', () => {
    expect(() => noteModelCall(null, { ms: 5 })).not.toThrow()
    const m = newTurnMeasure(T0)
    noteModelCall(m, { ms: NaN, attempts: -3, usage: { input_tokens: 'many', output_tokens: -5 } })
    expect(compactTurnMeasure(m, { nowMs: T0 + 1 })).toEqual({ ms: 1, model_ms: 0, calls: 1, in: 0, out: 0 })
  })
})
