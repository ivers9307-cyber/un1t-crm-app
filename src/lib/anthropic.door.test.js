// AIDOOR.1 — the one door to Claude: a time limit, an optional retry, and a
// record of every call that failed for good.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./usage.js', () => ({
  recordUsage: vi.fn(async () => {}),
  recordMeterUsage: vi.fn(async () => {}),
}))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

import {
  anthropicMessages, ANTHROPIC_DEFAULT_TIMEOUT_MS, ANTHROPIC_ERROR_METER,
} from './anthropic.js'
import { recordUsage, recordMeterUsage } from './usage.js'
import { logError } from '@/lib/log'

const BODY = { model: 'claude-test-model', max_tokens: 1, messages: [{ role: 'user', content: 'a private sentence' }] }
const ok = () => new Response(JSON.stringify({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 })
const fail = (status, { retryAfter, requestId, text = 'the error body' } = {}) => new Response(text, {
  status,
  headers: { ...(retryAfter ? { 'retry-after': retryAfter } : {}), ...(requestId ? { 'request-id': requestId } : {}) },
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// Runs a call to its end while moving the fake clock past every wait.
async function settle(promise) {
  const guarded = promise.then((v) => ({ v }), (e) => ({ e }))
  await vi.runAllTimersAsync()
  const out = await guarded
  if (out.e) throw out.e
  return out.v
}

describe('the time limit', () => {
  it('a call with no signal of its own gets the default limit', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const fetchMock = vi.fn(async () => ok())
    vi.stubGlobal('fetch', fetchMock)

    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))

    expect(timeout).toHaveBeenCalledWith(ANTHROPIC_DEFAULT_TIMEOUT_MS)
    expect(fetchMock.mock.calls[0][1].signal).toBe(timeout.mock.results[0].value)
    expect(ANTHROPIC_DEFAULT_TIMEOUT_MS).toBe(120_000)
  })

  it('takes a caller\'s own limit', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    vi.stubGlobal('fetch', vi.fn(async () => ok()))
    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', timeoutMs: 5000 }))
    expect(timeout).toHaveBeenCalledWith(5000)
  })

  it('a caller\'s own signal is used as given, with no second limit', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const fetchMock = vi.fn(async () => ok())
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()

    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', signal: controller.signal }))

    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal)
    expect(timeout).not.toHaveBeenCalled()
  })
})

describe('the retry is off unless asked for', () => {
  it('an overloaded answer is returned after one call', async () => {
    const fetchMock = vi.fn(async () => fail(529))
    vi.stubGlobal('fetch', fetchMock)
    const { res, data } = await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(res.status).toBe(529)
    expect(data).toBeNull()
  })

  it('a thrown fetch is rethrown after one call', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('fetch failed') })
    vi.stubGlobal('fetch', fetchMock)
    await expect(settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))).rejects.toThrow('fetch failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('the retry, when asked for', () => {
  it('tries an overloaded answer again and returns the success', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(529)).mockResolvedValueOnce(fail(503)).mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', fetchMock)

    const { res, data } = await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: true }))

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(res.ok).toBe(true)
    expect(data.usage).toBeTruthy()
    expect(recordUsage).toHaveBeenCalledTimes(1)
    // A call that succeeded in the end is not a failure.
    expect(recordMeterUsage).not.toHaveBeenCalled()
  })

  it('tries a dropped connection again', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', fetchMock)
    const { res } = await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: true }))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(res.ok).toBe(true)
  })

  it('never re-sends a request the API refused as written', async () => {
    for (const status of [400, 401, 404, 413]) {
      const fetchMock = vi.fn(async () => fail(status))
      vi.stubGlobal('fetch', fetchMock)
      const { res } = await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: true }))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(res.status).toBe(status)
    }
  })

  it('stops at the number of attempts and hands back the last answer, body unread', async () => {
    const fetchMock = vi.fn(async () => fail(529, { text: 'still overloaded' }))
    vi.stubGlobal('fetch', fetchMock)
    const { res, data } = await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: { attempts: 2 } }))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(data).toBeNull()
    expect(await res.text()).toBe('still overloaded')
  })

  it('waits as long as the API asks before the next try', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(429, { retryAfter: '3' })).mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', fetchMock)
    const call = anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: true })

    await vi.advanceTimersByTimeAsync(2900)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await call
  })

  it('a caller that aborted its own signal is not retried', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => { controller.abort(); throw new DOMException('aborted', 'AbortError') })
    vi.stubGlobal('fetch', fetchMock)
    await expect(settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: true, signal: controller.signal }))).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('caps the attempts however many are asked for', async () => {
    const fetchMock = vi.fn(async () => fail(500))
    vi.stubGlobal('fetch', fetchMock)
    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: { attempts: 99 } }))
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })
})

describe('every call that fails for good leaves a record', () => {
  it('a refused call writes one log line and one row on the failure meter', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(404, { requestId: 'req_123' })))

    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'some_feature', locationId: 'loc-1', organizationId: 'org-1' }))

    expect(recordMeterUsage).toHaveBeenCalledTimes(1)
    expect(recordMeterUsage).toHaveBeenCalledWith({
      organizationId: 'org-1',
      locationId: 'loc-1',
      meter: ANTHROPIC_ERROR_METER,
      source: 'some_feature',
      quantity: 1,
      costCents: 0,
      meta: { model: 'claude-test-model', kind: 'http', status: 404, request_id: 'req_123', attempts: 1 },
    })
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith('anthropic', 'Claude API call failed', expect.objectContaining({
      source: 'some_feature', model: 'claude-test-model', kind: 'http', status: 404, requestId: 'req_123',
    }))
    expect(recordUsage).not.toHaveBeenCalled()
  })

  it('a retried call that never succeeds is one failure, not one per attempt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(529)))
    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test', retry: true }))
    expect(recordMeterUsage).toHaveBeenCalledTimes(1)
    expect(recordMeterUsage.mock.calls[0][0].meta).toMatchObject({ status: 529, attempts: 3 })
  })

  it('a thrown call is recorded with its kind and rethrown unchanged', async () => {
    const boom = new TypeError('fetch failed')
    vi.stubGlobal('fetch', vi.fn(async () => { throw boom }))
    await expect(settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))).rejects.toBe(boom)
    expect(recordMeterUsage.mock.calls[0][0]).toMatchObject({ meter: ANTHROPIC_ERROR_METER, meta: { kind: 'network', status: null } })
  })

  it('a call cut off by the time limit is recorded as a timeout', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError') }))
    await expect(settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))).rejects.toThrow()
    expect(recordMeterUsage.mock.calls[0][0].meta.kind).toBe('timeout')
  })

  it('the record holds neither the request nor the error body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(400, { text: 'echo: a private sentence' })))
    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))
    const written = JSON.stringify([recordMeterUsage.mock.calls, logError.mock.calls])
    expect(written).not.toContain('a private sentence')
  })

  it('a call with no source is still recorded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(500)))
    await settle(anthropicMessages(BODY, { apiKey: 'k' }))
    expect(recordMeterUsage.mock.calls[0][0].source).toBe('unknown')
  })

  it('a record that cannot be written never replaces the answer', async () => {
    recordMeterUsage.mockRejectedValueOnce(new Error('ledger down'))
    vi.stubGlobal('fetch', vi.fn(async () => fail(529)))
    const { res } = await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))
    expect(res.status).toBe(529)
  })

  it('a success records no failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok()))
    await settle(anthropicMessages(BODY, { apiKey: 'k', source: 'test' }))
    expect(recordMeterUsage).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })
})
