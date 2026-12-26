import { describe, expect, it } from 'vitest'
import { splashHideDelay, SPLASH_MAX_WAIT_MS } from './splash-gate'

describe('splashHideDelay', () => {
  it('keeps the splash up until the app is ready', () => {
    expect(splashHideDelay({ ready: false, firstScreenUp: false })).toBeNull()
    expect(splashHideDelay({ ready: false, firstScreenUp: true })).toBeNull()
  })
  it('hides at once when the first screen is up', () => {
    expect(splashHideDelay({ ready: true, firstScreenUp: true })).toBe(0)
  })
  it('waits for the first screen, but never for ever', () => {
    expect(splashHideDelay({ ready: true, firstScreenUp: false })).toBe(SPLASH_MAX_WAIT_MS)
    expect(SPLASH_MAX_WAIT_MS).toBeLessThanOrEqual(5000)
  })
})
