// RETAIN.2 — the daily member record walks every active studio, asks which
// membership platform it has, and has writeMemberDay record the studio's day.
// A failed locations read, or a tick where nothing could be written, is a 500
// with no heartbeat; one studio failing among others is still a stamped run
// that answers success: false.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ db: null, clients: 0, sources: new Map(), throws: new Set() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => { h.clients++; return h.db } }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/membership/state-for-page', () => ({
  membershipStateForPage: vi.fn(async (_db, id) => {
    if (h.throws.has(id)) throw new Error('secret_table: boom')
    const source = h.sources.get(id)
    if (source === undefined) return { source: null, state: 'unknown', readError: 'MEMBERSHIP_SOURCE_UNREADABLE' }
    return { source, state: 'configured' }
  }),
}))
vi.mock('@/lib/retention/member-day-write', () => ({ writeMemberDay: vi.fn() }))

import { GET } from './route.js'
import { stampHeartbeat } from '@/lib/cron-heartbeat'
import { writeMemberDay } from '@/lib/retention/member-day-write'
import { logError, logWarn } from '@/lib/log'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'
const ZONE = 'Test/Zone'

const req = (auth = 'Bearer test-secret') => ({ headers: { get: (k) => (k.toLowerCase() === 'authorization' ? auth : null) } })
const dbOf = (rows, error = null) => {
  const calls = []
  const chain = {
    select: (c) => { calls.push(['select', c]); return chain },
    eq: (...a) => { calls.push(['eq', ...a]); return chain },
    order: (...a) => { calls.push(['order', ...a]); return chain },
    then: (res, rej) => Promise.resolve({ data: error ? null : rows, error }).then(res, rej),
  }
  return { calls, from: (t) => { calls.push(['from', t]); return chain } }
}
const okDay = { status: 'ok', members: 10, with_unknown: 1, unrecognised: 0, changes: 2 }
const estate = (ids, sources) => {
  h.db = dbOf(ids.map((id) => ({ id, timezone: ZONE })))
  ids.forEach((id, i) => { if (sources[i] !== undefined) h.sources.set(id, sources[i]) })
}
const written = () => writeMemberDay.mock.calls.map(([, loc]) => loc.id)

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret'
  vi.clearAllMocks()
  h.clients = 0
  h.sources = new Map()
  h.throws = new Set()
  writeMemberDay.mockResolvedValue(okDay)
})

describe('GET /api/cron/member-days', () => {
  it('401 without the cron secret: nothing read, written or stamped', async () => {
    estate([A], ['glofox'])
    const res = await GET(req('Bearer wrong'))
    expect(res.status).toBe(401)
    expect(h.clients).toBe(0)
    expect(writeMemberDay).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('reads the active studios in a fixed order', async () => {
    estate([A], ['glofox'])
    await GET(req())
    expect(h.db.calls).toEqual([
      ['from', 'locations'], ['select', 'id, timezone'], ['eq', 'active', true], ['order', 'id'],
    ])
  })

  it('a failed locations read answers a fixed 500, logs, and does not stamp', async () => {
    h.db = dbOf(null, { message: 'relation secret_locations down' })
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'could not list locations' })
    expect(logWarn).toHaveBeenCalled()
    expect(writeMemberDay).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a clean run of two studios is 200, success, stamped once under its own name', async () => {
    estate([A, B], ['glofox', 'un1t_online'])
    const res = await GET(req())
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out).toMatchObject({ success: true, studios_ok: 2, studios_failed: 0, skipped_no_source: 0, skipped_unknown: 0 })
    expect(out.studios).toEqual([
      { location_id: A, status: 'ok', members: 10, with_unknown: 1, unrecognised: 0, changes: 2 },
      { location_id: B, status: 'ok', members: 10, with_unknown: 1, unrecognised: 0, changes: 2 },
    ])
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
    expect(stampHeartbeat.mock.calls[0][0]).toBe('member-days')
    expect(stampHeartbeat.mock.calls[0][1]).toEqual({ studios_ok: 2, studios_failed: 0, skipped_unknown: 0 })
  })

  it('writeMemberDay is handed exactly { id, timezone, source } and the db, and no day', async () => {
    estate([A], ['glofox'])
    await GET(req())
    expect(writeMemberDay).toHaveBeenCalledTimes(1)
    expect(writeMemberDay.mock.calls[0]).toEqual([h.db, { id: A, timezone: ZONE, source: 'glofox' }])
  })

  it('one of two failing is 200 with success false, and still stamps exactly once', async () => {
    estate([A, B], ['glofox', 'un1t_online'])
    writeMemberDay.mockResolvedValueOnce(okDay).mockResolvedValueOnce({ status: 'failed' })
    const res = await GET(req())
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out).toMatchObject({ success: false, studios_ok: 1, studios_failed: 1 })
    expect(out.studios[1]).toEqual({ location_id: B, status: 'failed' })
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
    expect(stampHeartbeat.mock.calls[0][0]).toBe('member-days')
  })

  it('every tried studio failing is 500 and does not stamp', async () => {
    estate([A, B], ['glofox', 'un1t_online'])
    writeMemberDay.mockResolvedValue({ status: 'failed' })
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({
      success: false, error: 'every studio failed', studios_failed: 2, skipped_unknown: 0, skipped_no_source: 0,
      studios: [{ location_id: A, status: 'failed' }, { location_id: B, status: 'failed' }],
    })
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a studio with no member read (skipped) is counted and has no result', async () => {
    estate([A, B], ['glofox', 'none'])
    writeMemberDay.mockImplementation(async (_db, loc) => (loc.source === 'none' ? { status: 'skipped' } : okDay))
    const out = await (await GET(req())).json()
    expect(out).toMatchObject({ success: true, studios_ok: 1, skipped_no_source: 1 })
    expect(out.studios.map((s) => s.location_id)).toEqual([A])
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('an unreadable source is logged, counted, never handed to writeMemberDay; the rest still stamp', async () => {
    estate([A, B], ['glofox', undefined])
    const out = await (await GET(req())).json()
    expect(written()).toEqual([A])
    expect(out).toMatchObject({ success: true, studios_ok: 1, skipped_unknown: 1 })
    expect(logError).toHaveBeenCalledWith('member-days', expect.any(String), expect.objectContaining({ locationId: B, readError: 'MEMBERSHIP_SOURCE_UNREADABLE' }))
    expect(stampHeartbeat.mock.calls[0][0]).toBe('member-days')
  })

  it('every source unreadable is 500 and does not stamp', async () => {
    estate([A, B], [undefined, undefined])
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'membership source unreadable for every eligible studio', skipped_unknown: 2 })
    expect(writeMemberDay).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('no studio with a membership platform at all is a clean, stamped run', async () => {
    estate([A, B], ['none', 'none'])
    writeMemberDay.mockResolvedValue({ status: 'skipped' })
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, studios_ok: 0, studios_failed: 0, skipped_no_source: 2, studios: [] })
    expect(stampHeartbeat.mock.calls[0][0]).toBe('member-days')
  })

  it('a throw from the source read is one failed studio; the error text stays out of the response', async () => {
    estate([A, B, C], ['glofox', 'glofox', 'glofox'])
    h.throws.add(B)
    const res = await GET(req())
    const out = await res.json()
    expect(res.status).toBe(200)
    expect(out).toMatchObject({ success: false, studios_ok: 2, studios_failed: 1 })
    expect(out.studios.find((s) => s.location_id === B)).toEqual({ location_id: B, status: 'failed' })
    expect(written()).toEqual([A, C])
    expect(logError).toHaveBeenCalledWith('member-days', expect.any(String), expect.objectContaining({ locationId: B }))
    expect(JSON.stringify(out)).not.toContain('boom')
    expect(JSON.stringify(out)).not.toContain('secret_table')
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('the response holds no name key anywhere', async () => {
    h.db = dbOf([{ id: A, name: 'Some Studio', timezone: ZONE }])
    h.sources.set(A, 'glofox')
    const out = await (await GET(req())).json()
    const keys = []
    const walk = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x) } }
    walk(out)
    expect(keys.filter((k) => /name/i.test(k))).toEqual([])
    expect(JSON.stringify(out)).not.toContain('Some Studio')
  })
})
