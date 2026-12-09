// anthropic-retry.js — AIDOOR.1. The retry rules for one Claude API call.
//
// One definition, two users: the single door (anthropic.js, where a caller
// opts in with meta.retry) and Mia's own loop (agent/auto-reply.js), which
// had these three functions to itself. A caller uses ONE of the two: Mia keeps
// her loop (it also re-checks her claim on the thread between attempts) and
// never passes meta.retry; tests/anthropic-double-retry.test.js fails a file
// that does both, because three attempts of three attempts is nine calls.

/** The door's defaults. Mia passes her own (shorter) numbers. */
export const RETRY_MAX_ATTEMPTS = 3
export const RETRY_BASE_MS = 500
export const RETRY_AFTER_CAP_MS = 10_000

// 429 and 5xx are transient (rate-limit / overloaded / gateway); every other
// 4xx is a request the retry would re-send unchanged.
export function isRetryableStatus(status) {
  return status === 429 || status >= 500
}

/**
 * The wait the API asked for (its retry-after header, in seconds), capped.
 * Null when it asked for none, so the caller falls back to backoffMs.
 */
export function retryAfterMs(res, capMs = RETRY_AFTER_CAP_MS) {
  const raw = res?.headers?.get?.('retry-after')
  if (!raw) return null
  const secs = Number(raw)
  if (!Number.isFinite(secs) || secs <= 0) return null
  return Math.min(secs * 1000, capMs)
}

// Exponential with jitter, so a shared outage doesn't resynchronise every
// in-flight call onto the same retry instant.
export function backoffMs(attempt, baseMs = RETRY_BASE_MS) {
  return baseMs * 2 ** (attempt - 1) + Math.floor(Math.random() * baseMs)
}
