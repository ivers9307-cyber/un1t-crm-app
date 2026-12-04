// Lightweight Postgres-backed fixed-window rate limiter.
//
// Usage:
//   import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
//
//   export async function POST(request) {
//     const db = createServerClient()
//     const ip = getClientIp(request)
//     const limit = await checkRateLimit(db, `book:${ip}`, { max: 5, windowMs: 15 * 60_000 })
//     if (!limit.allowed) return rateLimitResponse(limit)
//     ...
//   }
//
// Backed by `rate_limit_buckets` (migration 015) and the
// `public.rate_limit_hit(key, window_start, window_ms)` RPC.
// Fail-open: if the DB call errors, we log and let the request through —
// a rate-limiter outage must not break the public booking flow.
// A caller whose limit is the control itself (not an abuse brake) passes
// `failClosed: true`: an unread limit then refuses.

import { NextResponse } from 'next/server'

const firstEntry = (value) => (value ? value.split(',')[0].trim() : '')

/**
 * Extract the client IP from request headers, for the public budgets.
 *
 * The address is the one the hosting platform saw: Vercel reports it in
 * x-vercel-forwarded-for, a header of its own that a caller cannot set. It is
 * preferred because x-forwarded-for is a header any hop, the caller included,
 * may write entries into, and a budget must never be charged to an address the
 * caller chose. Where the platform header is absent (local development, a
 * test) the first x-forwarded-for entry is used as before, then x-real-ip,
 * then "unknown" so the limiter still functions (callers in the same NAT will
 * share a bucket — acceptable for an abuse limiter).
 *
 * The studio PIN devices' trusted-network check has its own reader
 * (src/lib/trusted-ips.js) and is not this one.
 *
 * @param {Request} request
 * @returns {string}
 */
export function getClientIp(request) {
  return firstEntry(request.headers.get('x-vercel-forwarded-for'))
    || firstEntry(request.headers.get('x-forwarded-for'))
    || request.headers.get('x-real-ip')
    || 'unknown'
}

/**
 * @typedef {Object} RateLimitResult
 * @property {boolean} allowed       Whether this request is within the limit
 * @property {number}  remaining     Requests left in the current window (>= 0)
 * @property {Date}    resetAt       When the current window ends
 * @property {number}  retryAfterSec Seconds until the current window ends (for Retry-After)
 */

/**
 * Increment the bucket for `key` in the current fixed window and return whether
 * we're still under `max`. Window boundaries are aligned to multiples of
 * `windowMs` since the unix epoch — every IP sees the same window edges, which
 * keeps the math trivial and the bucket count bounded.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} db  Service-role Supabase client
 * @param {string} key   Bucket key, e.g. `"book:1.2.3.4"`. Caller is responsible for prefixing.
 * @param {{ max: number, windowMs: number, failClosed?: boolean }} opts
 *   `failClosed` refuses when the bucket cannot be read; the default lets the request through.
 * @returns {Promise<RateLimitResult>}
 */
export async function checkRateLimit(db, key, { max, windowMs, failClosed = false }) {
  const now = Date.now()
  const windowStartMs = Math.floor(now / windowMs) * windowMs
  const windowStart = new Date(windowStartMs)
  const resetAt = new Date(windowStartMs + windowMs)
  const retryAfterSec = Math.max(1, Math.ceil((resetAt.getTime() - now) / 1000))
  const unread = failClosed
    ? { allowed: false, remaining: 0, resetAt, retryAfterSec }
    : { allowed: true, remaining: max, resetAt, retryAfterSec }
  const failing = failClosed ? 'failing closed' : 'failing open'

  try {
    const { data, error } = await db.rpc('rate_limit_hit', {
      p_key: key,
      p_window_start: windowStart.toISOString(),
      p_window_ms: windowMs,
    })

    if (error) {
      // Fail open (unless asked otherwise) — log loudly so we know if the limiter is broken.
      console.error(`[rate-limit] RPC error, ${failing}:`, error.message)
      return unread
    }

    const count = typeof data === 'number' ? data : Number(data)
    const remaining = Math.max(0, max - count)
    const allowed = count <= max

    return { allowed, remaining, resetAt, retryAfterSec }
  } catch (err) {
    console.error(`[rate-limit] threw, ${failing}:`, err?.message || err)
    return unread
  }
}

/**
 * Read the bucket for `key` in the current window WITHOUT spending from it.
 *
 * UNSUB-RL.1 — `checkRateLimit` fuses "read the budget" with "spend from the
 * budget", which is wrong wherever the decision to charge a caller depends on
 * something we only learn *after* the check. The consent token endpoints are
 * exactly that shape: whether a request counts against the anti-enumeration
 * budget depends on whether its token resolves, and resolving it costs a
 * query we must not run for a caller who is already over budget. So: peek
 * first, and charge later (via `checkRateLimit` on the same key) only if the
 * caller turned out to belong to the population being budgeted.
 *
 * Window boundaries are computed identically to `checkRateLimit`, so the two
 * always address the same row.
 *
 * Fail-open, for the same reason `checkRateLimit` is: a limiter outage must
 * not become an outage of the endpoint it protects — and on the unsubscribe
 * path, failing closed would mean silently dropping withdrawals of consent.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} db  Service-role Supabase client
 * @param {string} key
 * @param {{ max: number, windowMs: number }} opts
 * @returns {Promise<RateLimitResult>}
 */
export async function peekRateLimit(db, key, { max, windowMs }) {
  const now = Date.now()
  const windowStartMs = Math.floor(now / windowMs) * windowMs
  const windowStart = new Date(windowStartMs)
  const resetAt = new Date(windowStartMs + windowMs)
  const retryAfterSec = Math.max(1, Math.ceil((resetAt.getTime() - now) / 1000))

  try {
    const { data, error } = await db
      .from('rate_limit_buckets')
      .select('count')
      .eq('bucket_key', key)
      .eq('window_start', windowStart.toISOString())
      .maybeSingle()

    if (error) {
      console.error('[rate-limit] peek error, failing open:', error.message)
      return { allowed: true, remaining: max, resetAt, retryAfterSec }
    }

    const count = Number(data?.count ?? 0)
    // Same comparison as checkRateLimit: a bucket sitting exactly ON max has
    // had its last allowed request, so the NEXT one is the first refusal.
    return { allowed: count <= max, remaining: Math.max(0, max - count), resetAt, retryAfterSec }
  } catch (err) {
    console.error('[rate-limit] peek threw, failing open:', err?.message || err)
    return { allowed: true, remaining: max, resetAt, retryAfterSec }
  }
}

/**
 * Build a 429 NextResponse with the standard headers. Use when checkRateLimit
 * returns { allowed: false }.
 *
 * @param {RateLimitResult} result
 * @param {string} [message]
 * @returns {NextResponse}
 */
export function rateLimitResponse(result, message = 'Too many requests. Please try again shortly.') {
  return NextResponse.json(
    { success: false, error: message },
    {
      status: 429,
      headers: {
        'Retry-After': String(result.retryAfterSec),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.floor(result.resetAt.getTime() / 1000)),
      },
    }
  )
}
