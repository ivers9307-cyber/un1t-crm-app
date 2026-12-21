// HOSTSTATS.1 — the page-view retention arm: rows older than 180 days go,
// delete-as-you-go, with the arm's own heartbeat stamped only on a clean run.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

const { stampHeartbeat } = await import('@/lib/cron-heartbeat')
const { purgeEventPageViews, runEventPageViewsPurgeArm, EVENT_PAGE_VIEWS_RETENTION_DAYS, PURGE_PAGE } = await import('./event-page-views-purge')
const { PURGE_EVENT_PAGE_VIEWS_HEARTBEAT } = await import('@/lib/cron-arm-health')

const NOW = Date.parse('2026-11-08T03:45:00Z')
const DAY = 86_400_000
const ids = (n, prefix) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }))

function dbWith(pages, { deleteError = null, selectError = null, stepPages = [], stepSelectError = null, stepDeleteError = null } = {}) {
  let reads = 0
  let stepReads = 0
  return fakeDb((q) => {
    if (q.table === 'event_funnel_steps') {
      if (q.action === 'select') {
        if (stepSelectError) return { data: null, error: stepSelectError }
        const page = stepPages[stepReads] || []
        stepReads += 1
        return { data: page, error: null }
      }
      return { data: null, error: q.action === 'delete' ? stepDeleteError : null }
    }
    if (q.table !== 'event_page_views') return { data: null, error: null }
    if (q.action === 'select') {
      if (selectError) return { data: null, error: selectError }
      const page = pages[reads] || []
      reads += 1
      return { data: page, error: null }
    }
    if (q.action === 'delete') return deleteError ? { data: null, error: deleteError } : { data: null, error: null }
    return { data: null, error: null }
  })
}

beforeEach(() => vi.clearAllMocks())

describe('purgeEventPageViews', () => {
  it('cutoff is 180 days before now; deletes page by page and stops on a short page', async () => {
    expect(EVENT_PAGE_VIEWS_RETENTION_DAYS).toBe(180)
    const db = dbWith([ids(PURGE_PAGE, 'a'), ids(3, 'b')])
    const r = await purgeEventPageViews(db, { nowMs: NOW })
    expect(r).toEqual({ ok: true, deleted: PURGE_PAGE + 3, pages: 2, steps_deleted: 0, cutoff: new Date(NOW - 180 * DAY).toISOString() })
    const selects = db.queries.filter((q) => q.table === 'event_page_views' && q.action === 'select')
    expect(selects.length).toBe(2)
    expect(selects[0].ops).toEqual(expect.arrayContaining([['lt', 'created_at', r.cutoff], ['order', 'created_at', { ascending: true }], ['range', 0, PURGE_PAGE - 1]]))
    const deletes = db.queries.filter((q) => q.table === 'event_page_views' && q.action === 'delete')
    expect(deletes.length).toBe(2)
    expect(deletes[1].ops).toEqual(expect.arrayContaining([['in', 'id', ['b0', 'b1', 'b2']], ['lt', 'created_at', r.cutoff]]))
  })
  // EVENTFUNNEL.1
  it('purges event_funnel_steps on the same cutoff, in the same paged way, after the views', async () => {
    const db = dbWith([ids(2, 'v')], { stepPages: [ids(PURGE_PAGE, 's'), ids(1, 't')] })
    const r = await purgeEventPageViews(db, { nowMs: NOW })
    expect(r).toEqual({ ok: true, deleted: 2, pages: 1, steps_deleted: PURGE_PAGE + 1, cutoff: new Date(NOW - 180 * DAY).toISOString() })
    const selects = db.queries.filter((q) => q.table === 'event_funnel_steps' && q.action === 'select')
    expect(selects.length).toBe(2)
    expect(selects[0].ops).toEqual(expect.arrayContaining([['lt', 'created_at', r.cutoff], ['order', 'created_at', { ascending: true }], ['range', 0, PURGE_PAGE - 1]]))
    const deletes = db.queries.filter((q) => q.table === 'event_funnel_steps' && q.action === 'delete')
    expect(deletes[1].ops).toEqual(expect.arrayContaining([['in', 'id', ['t0']], ['lt', 'created_at', r.cutoff]]))
    const order = db.queries.map((q) => q.table)
    expect(order.lastIndexOf('event_page_views')).toBeLessThan(order.indexOf('event_funnel_steps'))
  })
  it('a failed steps read or delete fails the run, with what the views purge had already done', async () => {
    expect(await purgeEventPageViews(dbWith([ids(2, 'v')], { stepSelectError: { message: 'boom' } }), { nowMs: NOW })).toMatchObject({ ok: false, deleted: 2, pages: 1, steps_deleted: 0, error: { message: 'boom' } })
    expect(await purgeEventPageViews(dbWith([[]], { stepPages: [ids(2, 's')], stepDeleteError: { message: 'nope' } }), { nowMs: NOW })).toMatchObject({ ok: false, deleted: 0, steps_deleted: 0, error: { message: 'nope' } })
  })
  it('a failed views purge does not go on to the steps', async () => {
    const db = dbWith([], { selectError: { message: 'boom' } })
    await purgeEventPageViews(db, { nowMs: NOW })
    expect(db.queries.some((q) => q.table === 'event_funnel_steps')).toBe(false)
  })
  it('nothing to purge → deleted 0, one read, no delete', async () => {
    const db = dbWith([[]])
    const r = await purgeEventPageViews(db, { nowMs: NOW })
    expect(r).toMatchObject({ ok: true, deleted: 0, pages: 0 })
    expect(db.queries.filter((q) => q.action === 'delete').length).toBe(0)
  })
  it('a failed read or delete is ok:false with what was deleted so far', async () => {
    expect(await purgeEventPageViews(dbWith([], { selectError: { message: 'boom' } }), { nowMs: NOW })).toMatchObject({ ok: false, deleted: 0, error: { message: 'boom' } })
    expect(await purgeEventPageViews(dbWith([ids(2, 'a')], { deleteError: { message: 'nope' } }), { nowMs: NOW })).toMatchObject({ ok: false, deleted: 0, error: { message: 'nope' } })
  })
  it('is bounded at 20 pages', async () => {
    const db = dbWith(Array.from({ length: 25 }, (_, i) => ids(PURGE_PAGE, `p${i}-`)))
    const r = await purgeEventPageViews(db, { nowMs: NOW })
    expect(r).toMatchObject({ ok: true, pages: 20, deleted: 20 * PURGE_PAGE, capped: true })
  })
})

describe('runEventPageViewsPurgeArm', () => {
  it('stamps its own row with the outcome on a clean run (an idle one included)', async () => {
    const r = await runEventPageViewsPurgeArm(dbWith([[]]), { nowMs: NOW })
    expect(r.ok).toBe(true)
    expect(stampHeartbeat).toHaveBeenCalledWith(PURGE_EVENT_PAGE_VIEWS_HEARTBEAT, expect.objectContaining({ deleted: 0, pages: 0, cutoff: r.cutoff }))
    expect(PURGE_EVENT_PAGE_VIEWS_HEARTBEAT).toBe('purge-event-page-views')
  })
  it('a steps purge that failed leaves the row unstamped; a clean one stamps the same keys as before', async () => {
    const bad = await runEventPageViewsPurgeArm(dbWith([[]], { stepSelectError: { message: 'boom' } }), { nowMs: NOW })
    expect(bad.ok).toBe(false)
    expect(stampHeartbeat).not.toHaveBeenCalled()
    const r = await runEventPageViewsPurgeArm(dbWith([ids(1, 'v')], { stepPages: [ids(4, 's')] }), { nowMs: NOW })
    expect(stampHeartbeat).toHaveBeenCalledWith(PURGE_EVENT_PAGE_VIEWS_HEARTBEAT, { deleted: 1, pages: 1, cutoff: r.cutoff, capped: false })
  })
  it('does not stamp on a failed run, and a failed stamp does not change the result', async () => {
    const bad = await runEventPageViewsPurgeArm(dbWith([], { selectError: { message: 'boom' } }), { nowMs: NOW })
    expect(bad.ok).toBe(false)
    expect(stampHeartbeat).not.toHaveBeenCalled()
    stampHeartbeat.mockRejectedValueOnce(new Error('hb down'))
    const r = await runEventPageViewsPurgeArm(dbWith([[]]), { nowMs: NOW })
    expect(r.ok).toBe(true)
  })
})
