// AIDOOR.1 — the shared retry rules for a Claude API call.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { isRetryableStatus, retryAfterMs, backoffMs, RETRY_AFTER_CAP_MS, RETRY_BASE_MS } from './anthropic-retry'

const resWith = (value) => ({ headers: { get: (name) => (name === 'retry-after' ? value : null) } })

afterEach(() => vi.restoreAllMocks())

describe('isRetryableStatus', () => {
  it('retries a rate limit and any server error', () => {
    for (const s of [429, 500, 502, 503, 529]) expect(isRetryableStatus(s)).toBe(true)
  })
  it('never retries a request the API refused as written', () => {
    for (const s of [400, 401, 403, 404, 413, 422]) expect(isRetryableStatus(s)).toBe(false)
  })
})

describe('retryAfterMs', () => {
  it('reads the wait the API asked for, in seconds', () => {
    expect(retryAfterMs(resWith('2'))).toBe(2000)
  })
  it('caps a long wait, at the default or at the caller\'s own cap', () => {
    expect(retryAfterMs(resWith('600'))).toBe(RETRY_AFTER_CAP_MS)
    expect(retryAfterMs(resWith('600'), 5000)).toBe(5000)
  })
  it('answers null when there is no usable header, so the caller backs off instead', () => {
    for (const v of [null, '', '0', '-3', 'soon']) expect(retryAfterMs(resWith(v))).toBeNull()
    expect(retryAfterMs(null)).toBeNull()
    expect(retryAfterMs({})).toBeNull()
  })
})

describe('backoffMs', () => {
  it('doubles each attempt, plus jitter below one base step', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect([1, 2, 3].map((a) => backoffMs(a))).toEqual([RETRY_BASE_MS, RETRY_BASE_MS * 2, RETRY_BASE_MS * 4])
    Math.random.mockReturnValue(0.999)
    expect(backoffMs(1)).toBeLessThan(RETRY_BASE_MS * 2)
  })
  it('takes the caller\'s own base', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(backoffMs(2, 250)).toBe(500)
  })
})
