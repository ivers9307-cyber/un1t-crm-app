// SAAS4-M1 — the single Anthropic Messages API entry point.
//
// Every server-side Claude call goes through anthropicMessages() so
// token usage is metered per tenant (usage_events, mig 411) without
// each call site re-implementing capture. This wraps the repo's
// existing raw-fetch convention (no SDK dependency — deliberate; see
// CLAUDE.md: Mia stays on the Anthropic Messages API): same URL, same
// headers, same error semantics.
//
// Contract: returns { res, data }.
//   - res: the fetch Response, untouched — callers keep their existing
//     branching on res.ok / res.status / res.text().
//   - data: the parsed JSON body when res.ok (null if the body wasn't
//     JSON); always null when !res.ok (the error body is left on res
//     for the caller to read).
// Network errors propagate unchanged. Usage recording is awaited but
// wrapped, so it can never break the reply path.
//
// AIDOOR.1 — three things every caller now gets, none of which changes that
// contract:
//   - A time limit. A call with no `signal` of its own is cut off after
//     ANTHROPIC_DEFAULT_TIMEOUT_MS (or meta.timeoutMs). Before, such a call
//     waited for as long as the function lived, and a hung connection took
//     the whole request with it. A caller's own signal is used as given.
//   - An optional retry (meta.retry, OFF by default): a rate limit, a server
//     error or a dropped connection is tried again, spaced out, obeying the
//     wait the API asks for. A request the API refused as written (any other
//     4xx) is never re-sent. Mia keeps her own loop and never passes it
//     (anthropic-retry.js says why).
//   - A record of every failure. A call that ends in a non-2xx or a throw
//     writes one log line and one usage_events row on the ANTHROPIC_ERROR_METER
//     meter (quantity 1, no cost, so no spend cap or allowance moves: every
//     reader of the ledger filters on the token meter). Before, a failed call
//     left nothing: a feature pinned to a retired model answered 404 for six
//     months and no table knew. The row carries the status and the API's
//     request id, never the request or the error body.

import { recordUsage, recordMeterUsage } from './usage.js'
import { isRetryableStatus, retryAfterMs, backoffMs, RETRY_MAX_ATTEMPTS } from './anthropic-retry.js'
import { logError } from '@/lib/log'

export const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages'
export const ANTHROPIC_VERSION = '2023-06-01'
export const ANTHROPIC_DEFAULT_TIMEOUT_MS = 120_000
export const ANTHROPIC_ERROR_METER = 'anthropic_error'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// meta.retry: true → the default number of attempts; { attempts: n } → n
// (1 to 5); anything else → one attempt, no retry.
function attemptsFor(retry) {
  if (retry === true) return RETRY_MAX_ATTEMPTS
  const n = Number(retry?.attempts)
  if (Number.isInteger(n) && n >= 1) return Math.min(n, 5)
  return 1
}

function failureKind(err) {
  if (err?.name === 'TimeoutError') return 'timeout'
  if (err?.name === 'AbortError') return 'aborted'
  return 'network'
}

// One log line and one ledger row for a call that failed for good. Never
// throws: recording a failure must not replace the failure the caller is
// about to handle.
async function recordFailure(body, meta, { kind, status = null, requestId = null, message = null, attempts }) {
  const model = body?.model || null
  try {
    logError('anthropic', 'Claude API call failed', {
      source: meta.source || null, model, kind, status, requestId, attempts, ...(message ? { message } : {}),
    })
    await recordMeterUsage({
      organizationId: meta.organizationId ?? null,
      locationId: meta.locationId ?? null,
      meter: ANTHROPIC_ERROR_METER,
      source: meta.source || 'unknown',
      quantity: 1,
      costCents: 0,
      meta: { model, kind, status, request_id: requestId, attempts },
    })
  } catch {
    /* recording a failure must never break the call */
  }
}

/**
 * @param {object} body - the Messages API request body (model, max_tokens, system, messages, tools, ...)
 * @param {{ apiKey?: string, locationId?: string|null, organizationId?: string|null,
 *           source: string, signal?: AbortSignal, timeoutMs?: number,
 *           retry?: boolean | { attempts?: number } }} meta
 *   source: stable call-site key ('mia_auto_reply' | 'invoice_ocr'
 *   | 'followups' | 'approval_suggest' | 'hunt_scoring' | 'flow_agent' | 'hyrox_generation'
 *   | 'campaign_copy_assist').
 *   signal: the caller's own abort signal; without one the call is cut off after
 *   timeoutMs (default ANTHROPIC_DEFAULT_TIMEOUT_MS), per attempt.
 *   retry: off by default. See the header.
 */
export async function anthropicMessages(body, meta = {}) {
  const apiKey = meta.apiKey || process.env.ANTHROPIC_API_KEY
  const attempts = attemptsFor(meta.retry)
  const payload = JSON.stringify(body)

  for (let attempt = 1; ; attempt++) {
    const last = attempt >= attempts
    let res
    try {
      res = await fetch(ANTHROPIC_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        body: payload,
        signal: meta.signal || AbortSignal.timeout(meta.timeoutMs ?? ANTHROPIC_DEFAULT_TIMEOUT_MS),
      })
    } catch (err) {
      // A caller that aborted its own signal has stopped waiting: never retry.
      if (last || meta.signal?.aborted) {
        await recordFailure(body, meta, { kind: failureKind(err), message: err?.message || String(err), attempts: attempt })
        throw err
      }
      await sleep(backoffMs(attempt))
      continue
    }

    if (!res.ok) {
      if (last || !isRetryableStatus(res.status)) {
        await recordFailure(body, meta, {
          kind: 'http', status: res.status, requestId: res.headers?.get?.('request-id') || null, attempts: attempt,
        })
        return { res, data: null }
      }
      const wait = retryAfterMs(res) ?? backoffMs(attempt)
      // This response is dropped: free its connection before waiting.
      try { await res.body?.cancel?.() } catch { /* nothing to free */ }
      await sleep(wait)
      continue
    }

    // On OK the body is consumed here — callers read `data`, never the
    // body again. On !ok the body is untouched so callers keep their
    // existing res.text() error handling.
    const data = await res.json().catch(() => null)

    if (data?.usage) {
      // MIA-REVIEW.2 — awaited, not fire-and-forget. Vercel gives no guarantee
      // that an unawaited promise completes once the response resolves, and the
      // AI hard cap + wallet gate both read usage_events — a dropped write
      // under-meters spend invisibly (both gates fail open). The "never breaks
      // the reply" property comes from the try/catch, not from not-awaiting;
      // recordUsage is one insert and swallows its own errors.
      try {
        await recordUsage({
          locationId: meta.locationId ?? null,
          organizationId: meta.organizationId ?? null,
          source: meta.source,
          model: body?.model,
          usage: data.usage,
        })
      } catch {
        /* metering must never break the call */
      }
    }

    return { res, data }
  }
}
