import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { HEARD_FROM_OPTIONS, normalizeHeardFrom } from './heard-from.js'
import { inheritAttribution } from './trial-purchase-conversion.js'

describe('HEARDFROM.1 — how did you hear about us', () => {
  it('offers TikTok alongside the other ways in, each with a label', () => {
    const values = HEARD_FROM_OPTIONS.map((o) => o.value)
    expect(values).toEqual(['instagram', 'facebook', 'tiktok', 'google', 'friend', 'walked_past', 'other'])
    expect(new Set(values).size).toBe(values.length)
    for (const o of HEARD_FROM_OPTIONS) expect(o.label.length).toBeGreaterThan(2)
  })
  it('keeps an answer on the list, whatever its case or spacing', () => {
    expect(normalizeHeardFrom('tiktok')).toBe('tiktok')
    expect(normalizeHeardFrom(' TikTok ')).toBe('tiktok')
    expect(normalizeHeardFrom('walked_past')).toBe('walked_past')
  })
  it('drops a blank or an answer that is not on the list, never throws', () => {
    for (const v of ['', '   ', 'myspace', '<script>', null, undefined, 7, {}, []]) expect(normalizeHeardFrom(v)).toBe(null)
  })
  it('a second attempt keeps the first attempt\'s answer when it has none of its own', () => {
    expect(inheritAttribution({}, { heard_from: 'tiktok' }).heard_from).toBe('tiktok')
    expect(inheritAttribution({ heard_from: 'friend' }, { heard_from: 'tiktok' }).heard_from).toBe('friend')
  })
  it('the route stores only a listed answer, and the form posts the answer it holds', () => {
    const route = readFileSync(new URL('../app/api/public/trial-purchases/route.js', import.meta.url), 'utf8')
    expect(route).toMatch(/heard_from: z\.string\(\)\.max\(40\)\.optional\(\)/)
    expect(route).toMatch(/const heardFrom = normalizeHeardFrom\(b\.heard_from\)/)
    expect(route).toMatch(/\.\.\.\(heardFrom \? \{ heard_from: heardFrom \} : \{\}\)/)
    const form = readFileSync(new URL('../components/landing-page/PaidTrialFunnel.jsx', import.meta.url), 'utf8')
    expect(form).toMatch(/\.\.\.\(form\.heard_from \? \{ heard_from: form\.heard_from \} : \{\}\)/)
    expect(form).toMatch(/aria-label="How did you hear about us\?"/)
  })
})
