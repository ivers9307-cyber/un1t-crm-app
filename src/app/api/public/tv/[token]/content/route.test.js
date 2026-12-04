// TVDATE.1 — the public TV feed answers today's dated image when one is in
// force, and is otherwise exactly what it was.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { makeFakeDb } from '@/lib/tv-admin.test-helpers'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  peekRateLimit: vi.fn(async () => ({ allowed: true })),
  getClientIp: vi.fn(() => '1.2.3.4'),
  rateLimitResponse: vi.fn(),
}))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn(async () => ({ logoUrl: null, companyName: 'Gym' })),
}))
vi.mock('@/lib/tv-board-zone', () => ({ boardZoneForLocation: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { GET } from './route.js'
import { createServerClient } from '@/lib/supabase'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { logError } from '@/lib/log'
import { checkRateLimit, peekRateLimit, rateLimitResponse } from '@/lib/rate-limit'

const DISPLAY = { id: 'disp-1', label: 'Lobby', location_id: 'loc-1', active: true, rotation: 0 }
const PUSHED = {
  source_type: 'storage', source_ref: 'loc-1/pushed.png', label: 'Pushed',
  pushed_at: '2026-12-01T09:00:00Z', triggered_by: 'user-1', template_values: null,
}

function dbWith({ scheduled = null, scheduledError = null, pushed = PUSHED } = {}) {
  return makeFakeDb((call) => {
    if (call.table === 'tv_displays') return { data: DISPLAY, error: null }
    if (call.table === 'tv_content') return { data: pushed, error: null }
    if (call.table === 'tv_scheduled_content') {
      if (scheduledError) return { data: null, error: scheduledError }
      const day = call.filters.find((f) => f[1] === 'show_on')?.[2]
      const open = call.filters.some((f) => f[0] === 'is' && f[1] === 'overridden_at')
      const row = scheduled && scheduled.show_on === day && (!open || scheduled.overridden_at == null) ? scheduled : null
      return { data: row, error: null }
    }
    return { data: null, error: null }
  })
}

const dated = (over = {}) => ({
  id: 's1', tv_display_id: 'disp-1', show_on: '2026-12-01', source_ref: 'loc-1/dated.png',
  label: 'Dated', updated_at: '2026-11-30T12:00:00Z', overridden_at: null, ...over,
})

async function call(db) {
  createServerClient.mockReturnValue(db)
  const res = await GET({ headers: { get: () => null } }, { params: Promise.resolve({ token: 'tok' }) })
  return { res, body: await res.json() }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://sb.test'
  boardZoneForLocation.mockResolvedValue('Europe/Dublin')
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

describe('GET /api/public/tv/[token]/content', () => {
  it("answers today's dated image over a pushed row", async () => {
    const { body } = await call(dbWith({ scheduled: dated() }))
    expect(body.content.scheduled).toBe(true)
    expect(body.content.source_type).toBe('storage')
    expect(body.content.resolved_url.endsWith('loc-1/dated.png')).toBe(true)
    expect(body.content.pushed_at).toBe('2026-11-30T12:00:00Z')
    expect(body.content.triggered_by).toBe('scheduled')
    expect(body.content.show_on).toBe('2026-12-01')
    expect(body.content.label).toBe('Dated')
  })

  it('an overridden dated row is ignored', async () => {
    const { body } = await call(dbWith({ scheduled: dated({ overridden_at: '2026-12-01T10:00:00Z' }) }))
    expect(body.content.label).toBe('Pushed')
    expect(body.content.scheduled).toBeUndefined()
  })

  it('a dated row for tomorrow is ignored', async () => {
    const { body } = await call(dbWith({ scheduled: dated({ show_on: '2026-12-02' }) }))
    expect(body.content.label).toBe('Pushed')
  })

  it("uses the studio's date", async () => {
    boardZoneForLocation.mockResolvedValue('Asia/Dubai')
    vi.setSystemTime(new Date('2026-12-01T23:30:00Z'))
    const { body } = await call(dbWith({ scheduled: dated({ show_on: '2026-12-02' }) }))
    expect(body.content.scheduled).toBe(true)
  })

  it('resolves the studio zone once', async () => {
    await call(dbWith({ scheduled: dated() }))
    expect(boardZoneForLocation).toHaveBeenCalledTimes(1)
  })

  it('a failed schedule read falls back and logs', async () => {
    const { res, body } = await call(dbWith({ scheduledError: { message: 'boom' } }))
    expect(res.status).toBe(200)
    expect(body.content.label).toBe('Pushed')
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError.mock.calls[0][0]).toBe('tv')
  })

  it('a thrown schedule read falls back', async () => {
    const db = dbWith()
    const orig = db.from.bind(db)
    db.from = (t) => { if (t === 'tv_scheduled_content') throw new Error('kaboom'); return orig(t) }
    const { res, body } = await call(db)
    expect(res.status).toBe(200)
    expect(body.content.label).toBe('Pushed')
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('no dated row and no pushed row answers content null', async () => {
    const { res, body } = await call(dbWith({ pushed: null }))
    expect(res.status).toBe(200)
    expect(body.content).toBeNull()
  })

  it.each([
    ['template', 'tv_templates'],
    ['generated', 'hyrox_sessions'],
  ])('a winning dated image skips resolving a pushed %s', async (sourceType, table) => {
    const db = dbWith({ scheduled: dated(), pushed: { ...PUSHED, source_type: sourceType, source_ref: 'ref-1' } })
    const { body } = await call(db)
    expect(body.content.scheduled).toBe(true)
    expect(db.calls.some((c) => c.table === table)).toBe(false)
  })

  it.each([
    ['template', 'tv_templates'],
    ['generated', 'hyrox_sessions'],
  ])('with no dated image a pushed %s is still resolved', async (sourceType, table) => {
    const db = dbWith({ pushed: { ...PUSHED, source_type: sourceType, source_ref: 'ref-1' } })
    await call(db)
    expect(db.calls.filter((c) => c.table === table)).toHaveLength(1)
  })

  // The feed is public: it says how the content got there, never who put it there.
  it.each([
    ['manual:ba6c1c50-4af5-4636-88ec-cd8f7f7799eb', 'manual'],
    ['ba6c1c50-4af5-4636-88ec-cd8f7f7799eb', 'manual'],
    ['user-1', 'manual'],
    [null, 'manual'],
    ['cron:hyrox-publish', 'cron:hyrox-publish'],
  ])('a pushed row stamped %s is published as %s', async (stored, published) => {
    const { body } = await call(dbWith({ pushed: { ...PUSHED, triggered_by: stored } }))
    expect(body.content.triggered_by).toBe(published)
    expect(JSON.stringify(body)).not.toContain('ba6c1c50')
  })

  it('the non-dated content keeps its existing shape', async () => {
    const { body } = await call(dbWith())
    expect(Object.keys(body.content).sort()).toEqual(
      ['board', 'label', 'pushed_at', 'resolved_url', 'source_type', 'template', 'triggered_by'],
    )
  })
})

// TVDATE.1 — the short address /tv/<code> polls this feed with the CODE in
// place of the token, so the page never hands the token (which also opens the
// heart-rate and challenge boards) to the browser.
describe('GET /api/public/tv/[token]/content by short code', () => {
  const TOKEN = '0f6c1e2a-1111-4222-8333-944455556666'
  const BY_CODE = { ...DISPLAY, short_code: 'ABC234' }

  function codeDb({ display = BY_CODE, scheduled = null, readError = null } = {}) {
    return makeFakeDb((c) => {
      if (c.table === 'tv_displays') {
        if (readError) return { data: null, error: readError }
        const code = c.filters.find((f) => f[1] === 'short_code')?.[2]
        const token = c.filters.find((f) => f[1] === 'token')?.[2]
        const hit = (code && code === display.short_code) || (token && token === TOKEN)
        return hit ? { data: display, error: null } : { data: null, error: { code: 'PGRST116' } }
      }
      if (c.table === 'tv_content') return { data: PUSHED, error: null }
      if (c.table === 'tv_scheduled_content') {
        const day = c.filters.find((f) => f[1] === 'show_on')?.[2]
        return { data: scheduled && scheduled.show_on === day ? scheduled : null, error: null }
      }
      return { data: null, error: null }
    })
  }

  async function callWith(db, param) {
    createServerClient.mockReturnValue(db)
    const res = await GET({ headers: { get: () => null } }, { params: Promise.resolve({ token: param }) })
    return { res, body: await res.json() }
  }

  it('looks the display up by short_code when the segment is a code', async () => {
    const db = codeDb()
    const { res, body } = await callWith(db, 'abc234')
    expect(res.status).toBe(200)
    const lookup = db.calls.find((c) => c.table === 'tv_displays')
    expect(lookup.filters).toEqual([['eq', 'short_code', 'ABC234']])
    expect(body.content.label).toBe('Pushed')
  })

  it('the token path still looks up by token', async () => {
    const db = codeDb()
    const { res } = await callWith(db, TOKEN)
    expect(res.status).toBe(200)
    const lookup = db.calls.find((c) => c.table === 'tv_displays')
    expect(lookup.filters).toEqual([['eq', 'token', TOKEN]])
  })

  const limiterKeys = () => checkRateLimit.mock.calls.map((c) => [c[1], c[2]])
  const BACKSTOP = ['tv-code:1.2.3.4', { max: 600, windowMs: 60_000 }]
  const PER_CODE = (c) => [`tv-content:${c}:1.2.3.4`, { max: 240, windowMs: 60_000 }]

  // A fixed-window limiter that really counts, so a test can play a minute of
  // traffic from one IP against the real thresholds.
  function countingLimiter() {
    const buckets = new Map()
    checkRateLimit.mockImplementation(async (_db, key, { max }) => {
      const n = (buckets.get(key) || 0) + 1
      buckets.set(key, n)
      return { allowed: n <= max, retryAfterSec: 1 }
    })
    peekRateLimit.mockImplementation(async (_db, key, { max }) => ({ allowed: (buckets.get(key) || 0) <= max, retryAfterSec: 1 }))
    return buckets
  }
  // Valid codes ABC2x2 for x in the code alphabet; anything else is unknown.
  const VALID = 'ABCDEFGHJKMN'.split('').map((ch) => `ABC${ch}22`)
  function manyTvsDb() {
    return makeFakeDb((c) => {
      if (c.table === 'tv_displays') {
        const code = c.filters.find((f) => f[1] === 'short_code')?.[2]
        return VALID.includes(code) ? { data: { ...BY_CODE, short_code: code }, error: null } : { data: null, error: { code: 'PGRST116' } }
      }
      if (c.table === 'tv_content') return { data: PUSHED, error: null }
      return { data: null, error: null }
    })
  }

  it('a hit on the code path charges the backstop then the per-code limiter, and nothing else', async () => {
    const { res } = await callWith(codeDb(), 'ABC234')
    expect(res.status).toBe(200)
    expect(limiterKeys()).toEqual([BACKSTOP, PER_CODE('ABC234')])
    expect(peekRateLimit).not.toHaveBeenCalled()
  })

  it('a miss answers 404 and charges only the backstop and the per-code bucket', async () => {
    const { res } = await callWith(codeDb(), 'ZZZ999')
    expect(res.status).toBe(404)
    expect(limiterKeys()).toEqual([BACKSTOP, PER_CODE('ZZZ999')])
    expect(peekRateLimit).not.toHaveBeenCalled()
  })

  it('an exhausted backstop answers 429 with no lookup and no other charge', async () => {
    const db = codeDb()
    checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSec: 30 })
    rateLimitResponse.mockReturnValueOnce(new Response(JSON.stringify({ error: 'limited' }), { status: 429 }))
    const { res } = await callWith(db, 'ZZZ999')
    expect(res.status).toBe(429)
    expect(db.calls.find((c) => c.table === 'tv_displays')).toBeUndefined()
    expect(limiterKeys()).toEqual([BACKSTOP])
  })

  it('a legitimate burst (12 valid codes behind one IP, 10 polls each in a minute) is never refused', async () => {
    countingLimiter()
    try {
      const db = manyTvsDb()
      for (let poll = 0; poll < 10; poll++) {
        for (const c of VALID) {
          const { res } = await callWith(db, c)
          expect(res.status).toBe(200)
        }
      }
    } finally {
      checkRateLimit.mockImplementation(async () => ({ allowed: true }))
      peekRateLimit.mockImplementation(async () => ({ allowed: true }))
    }
  })

  it('40 wrong codes from one IP in a minute do not lock out a valid code from that IP', async () => {
    countingLimiter()
    try {
      const db = manyTvsDb()
      for (let i = 0; i < 40; i++) {
        const { res } = await callWith(db, `ZZZ${'23456789'[i % 8]}${'QRSTV'[i % 5]}9`)
        expect(res.status).toBe(404)
      }
      const { res } = await callWith(db, VALID[0])
      expect(res.status).toBe(200)
    } finally {
      checkRateLimit.mockImplementation(async () => ({ allowed: true }))
      peekRateLimit.mockImplementation(async () => ({ allowed: true }))
    }
  })

  // TVDATE.1 — a read error is 500, never 404: a TV that reloads (at midnight,
  // unattended) during a database blip must mount idle and keep polling, not
  // land on "Invalid display URL.". 404 is only "no such TV" or "inactive".
  const READ_ERROR = { code: '57014', message: 'statement timeout' }

  it('a read error on the code path answers 500 and is logged without code, token or IP', async () => {
    const { res, body } = await callWith(codeDb({ readError: READ_ERROR }), 'ABC234')
    expect(res.status).toBe(500)
    expect(body).toEqual({ error: 'lookup_failed' })
    expect(limiterKeys()).toEqual([BACKSTOP, PER_CODE('ABC234')])
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError.mock.calls[0][0]).toBe('tv')
    expect(JSON.stringify(logError.mock.calls[0])).not.toMatch(/ABC234|1\.2\.3\.4/)
  })

  it('a read error on the token path answers 500 and is logged without the token or IP', async () => {
    const { res, body } = await callWith(codeDb({ readError: READ_ERROR }), TOKEN)
    expect(res.status).toBe(500)
    expect(body).toEqual({ error: 'lookup_failed' })
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError.mock.calls[0][0]).toBe('tv')
    expect(JSON.stringify(logError.mock.calls[0])).not.toMatch(new RegExp(`${TOKEN}|1\\.2\\.3\\.4`))
  })

  it('no row is 404 on both paths', async () => {
    for (const param of ['ZZZ999', 'not-a-real-token']) {
      const { res, body } = await callWith(codeDb(), param)
      expect(res.status).toBe(404)
      expect(body).toEqual({ error: 'invalid_token' })
    }
  })

  it('an inactive TV is 404 on both paths', async () => {
    const db = codeDb({ display: { ...BY_CODE, active: false } })
    for (const param of ['ABC234', TOKEN]) {
      const { res } = await callWith(db, param)
      expect(res.status).toBe(404)
    }
    expect(logError).not.toHaveBeenCalled()
  })

  it('the per-code key uses the normalised code', async () => {
    await callWith(codeDb(), ' k7m3qp ')
    await callWith(codeDb(), 'K7M3QP')
    expect(limiterKeys().filter((k) => k[0].startsWith('tv-content:')).map((k) => k[0]))
      .toEqual(['tv-content:K7M3QP:1.2.3.4', 'tv-content:K7M3QP:1.2.3.4'])
  })

  it('the token path keeps exactly its one limiter and never touches the code-path backstop, even on a miss', async () => {
    await callWith(codeDb(), TOKEN)
    const { res } = await callWith(codeDb(), 'not-a-real-token')
    expect(res.status).toBe(404)
    expect(limiterKeys()).toEqual([
      [`tv-content:${TOKEN}:1.2.3.4`, { max: 240, windowMs: 60_000 }],
      ['tv-content:not-a-real-token:1.2.3.4', { max: 240, windowMs: 60_000 }],
    ])
    expect(peekRateLimit).not.toHaveBeenCalled()
  })

  it("serves today's dated image by code", async () => {
    const { body } = await callWith(codeDb({ scheduled: dated() }), 'ABC234')
    expect(body.content.scheduled).toBe(true)
    expect(body.content.label).toBe('Dated')
  })

  it('never includes the token in the response', async () => {
    const db = codeDb({ display: { ...BY_CODE, token: TOKEN } })
    for (const param of ['ABC234', TOKEN]) {
      const { body } = await callWith(db, param)
      expect(body.display).not.toHaveProperty('token')
      expect(body).not.toHaveProperty('token')
      expect(JSON.stringify(body)).not.toContain(TOKEN)
    }
  })
})
