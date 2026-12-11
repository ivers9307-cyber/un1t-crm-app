// STALEWATCH.1 — the in-CRM watchdog: one alert per newly stale job, cleared on
// recovery, acknowledged jobs quiet, one digest a day.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/postmark', () => ({ sendTransactionalEmail: vi.fn() }))
vi.mock('@/lib/push', () => ({ sendPush: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const {
  planWatchdog, runStaleJobWatchdog, newlyStaleMessage, digestMessage, formatAge, alertMasters,
  missingHeartbeatRows, CRON_HEALTH_READ_CAP,
} = await import('./stale-job-watchdog.js')
const { STAMPED_HEARTBEATS } = await import('./stamped-heartbeats.js')
const { sendTransactionalEmail } = await import('@/lib/postmark')
const { sendPush } = await import('@/lib/push')

const row = (name, extra = {}) => ({
  name, last_ok_at: '2026-11-10T00:00:00Z', stale_seconds: 3 * 86400, max_allowed_seconds: 3600,
  is_stale: true, is_acknowledged: false, acknowledged_until: null, acknowledged_note: null, stale_alerted_at: null, ...extra,
})

function fakeDb({ rows = [], readError = null, claimWon = true } = {}) {
  const writes = []
  return {
    writes,
    from(table) {
      const q = { table, ops: [] }
      q.select = (...a) => { q.ops.push(['select', ...a]); return q }
      q.order = async () => (table === 'cron_health' ? { data: rows, error: readError } : { data: [], error: null })
      q.update = (p) => { q.patch = p; return q }
      q.in = async (col, names) => { writes.push({ table, patch: q.patch, names }); return { error: null } }
      q.upsert = (rowsIn) => { writes.push({ table, upsert: rowsIn }); return { select: async () => ({ data: claimWon ? [{ scope: 'none' }] : [], error: null }) } }
      return q
    },
  }
}
// 09:00 Dublin (GMT in November) and 06:00 Dublin.
const NINE = Date.parse('2026-11-16T09:00:00Z')
const SIX = Date.parse('2026-11-16T06:00:00Z')

beforeEach(() => vi.clearAllMocks())

describe('planWatchdog', () => {
  it('a stale, unacknowledged, unalerted job is newly stale', () => {
    expect(planWatchdog([row('a')]).newlyStale.map((r) => r.name)).toEqual(['a'])
  })
  it('an acknowledged job, or one already alerted for this episode, is not', () => {
    const p = planWatchdog([row('a', { is_acknowledged: true }), row('b', { stale_alerted_at: '2026-11-12T00:00:00Z' })])
    expect(p.newlyStale).toEqual([])
    expect(p.stillStale).toHaveLength(2)
  })
  it('an alert older than the last success is a new episode', () => {
    expect(planWatchdog([row('a', { stale_alerted_at: '2026-11-01T00:00:00Z' })]).newlyStale).toHaveLength(1)
  })
  it('a recovered job with an alert on it is cleared', () => {
    expect(planWatchdog([row('a', { is_stale: false, stale_alerted_at: '2026-11-12T00:00:00Z' })]).recovered.map((r) => r.name)).toEqual(['a'])
  })
})

describe('messages', () => {
  it('names the jobs and their age', () => {
    expect(formatAge(3 * 86400)).toBe('3d')
    expect(newlyStaleMessage([row('instagram-feed-sync')]).subject).toBe('Background job stale: instagram-feed-sync')
    const d = digestMessage([row('a', { stale_seconds: 7200 }), row('b', { is_acknowledged: true, acknowledged_until: '2026-11-20T00:00:00Z', acknowledged_note: 'token' })])
    expect(d.subject).toBe('Background jobs: 2 still stale (1 not acknowledged)')
    expect(d.htmlBody).toMatch(/acknowledged until 2026-11-20: token/)
  })
  it('escapes a job name in the email', () => {
    expect(newlyStaleMessage([row('<x>')]).htmlBody).toContain('&lt;x&gt;')
  })
  it('a digest of stale jobs alone reads exactly as it always has', () => {
    expect(digestMessage([row('a', { stale_seconds: 7200 })])).toEqual({
      subject: 'Background jobs: 1 still stale (1 not acknowledged)',
      htmlBody: '<p>Background jobs still not succeeding, longest first:</p><ul><li><strong>a</strong>: stale for 2h</li></ul>',
      pushBody: '1 background job still stale, 1 not acknowledged.',
    })
  })
})

describe('missingHeartbeatRows (HBROW.1)', () => {
  it('names each listed row the table does not hold, and ignores rows not on the list', () => {
    expect(missingHeartbeatRows([{ name: 'a' }, { name: 'z' }], ['a', 'b'])).toEqual(['b'])
  })
  it('is empty when every listed row is there', () => {
    expect(missingHeartbeatRows([{ name: 'b' }, { name: 'a' }], ['a', 'b'])).toEqual([])
  })
})

describe('digestMessage with jobs that have no heartbeat row (HBROW.1)', () => {
  it('names one, in the singular, and says it needs a migration that seeds its row', () => {
    const d = digestMessage([], ['mia-purchase-intents'])
    expect(d.subject).toBe('Background job with no heartbeat row: mia-purchase-intents')
    expect(d.htmlBody).toContain('<strong>mia-purchase-intents</strong>')
    expect(d.htmlBody).toContain('This background job has no heartbeat row, so nothing would notice if it stopped')
    expect(d.htmlBody).toContain('It needs a migration that seeds its row (write one if none exists) applied to the live database')
    expect(d.pushBody).toBe('mia-purchase-intents has no heartbeat row, so nothing would notice if it stopped.')
  })
  it('counts several, in the plural', () => {
    const d = digestMessage([], ['b', 'c'])
    expect(d.subject).toBe('Background jobs: 2 with no heartbeat row')
    expect(d.htmlBody).toContain('These background jobs have no heartbeat row, so nothing would notice if they stopped')
    expect(d.htmlBody).toContain('Each needs a migration that seeds its row (write one if none exists) applied to the live database')
    expect(d.pushBody).toBe('2 background jobs have no heartbeat row, so nothing would notice if they stopped.')
  })
  it('puts stale jobs and jobs with no row in one message', () => {
    const d = digestMessage([row('a')], ['b', 'c'])
    expect(d.subject).toBe('Background jobs: 1 still stale (1 not acknowledged), 2 with no heartbeat row')
    expect(d.htmlBody).toContain('<strong>a</strong>: stale for 3d')
    expect(d.htmlBody).toContain('<strong>c</strong>')
    expect(d.pushBody).toBe('1 background job still stale, 1 not acknowledged; 2 with no heartbeat row.')
  })
  it('escapes the name of a job with no row', () => {
    expect(digestMessage([], ['<x>']).htmlBody).toContain('&lt;x&gt;')
  })
})

describe('runStaleJobWatchdog', () => {
  it('alerts once, records one error event per job, and marks the episode', async () => {
    const db = fakeDb({ rows: [row('a'), row('b')] })
    const alert = vi.fn(async () => true)
    const recordError = vi.fn()
    const r = await runStaleJobWatchdog(db, { nowMs: SIX, alert, recordError })
    expect(r).toMatchObject({ ok: true, newlyStale: ['a', 'b'], alerted: true, digest: 'not_due' })
    expect(alert).toHaveBeenCalledTimes(1)
    expect(recordError).toHaveBeenCalledTimes(2)
    expect(recordError.mock.calls[0][0]).toMatchObject({ route_type: 'cron_stale', route_path: 'cron:a' })
    expect(db.writes).toContainEqual(expect.objectContaining({ table: 'cron_heartbeats', patch: { stale_alerted_at: new Date(SIX).toISOString() }, names: ['a', 'b'] }))
  })

  it('an undelivered alert is not marked, so the next tick tries again', async () => {
    const db = fakeDb({ rows: [row('a')] })
    await runStaleJobWatchdog(db, { nowMs: SIX, alert: async () => false, recordError: vi.fn() })
    expect(db.writes.filter((w) => w.patch?.stale_alerted_at)).toHaveLength(0)
  })

  it('clears a recovered job and never alerts on itself', async () => {
    const db = fakeDb({ rows: [row('a', { is_stale: false, stale_alerted_at: '2026-11-12T00:00:00Z' }), row('stale-job-watchdog')] })
    const alert = vi.fn(async () => true)
    const r = await runStaleJobWatchdog(db, { nowMs: SIX, alert, recordError: vi.fn() })
    expect(r.recovered).toEqual(['a'])
    expect(alert).not.toHaveBeenCalled()
    expect(db.writes).toContainEqual(expect.objectContaining({ patch: { stale_alerted_at: null }, names: ['a'] }))
  })

  it('sends one digest after 08:00 Dublin when something is still stale', async () => {
    const db = fakeDb({ rows: [row('a', { stale_alerted_at: '2026-11-12T00:00:00Z' })] })
    const alert = vi.fn(async () => true)
    const r = await runStaleJobWatchdog(db, { nowMs: NINE, alert, recordError: vi.fn(), stampedNames: [] })
    expect(r.digest).toBe('sent')
    expect(alert.mock.calls[0][1].subject).toMatch(/still stale/)
    expect(db.writes.find((w) => w.upsert)?.upsert[0]).toMatchObject({ cron_name: 'stale-job-watchdog-digest', scope: 'none', slot_day: '2026-11-16' })
  })

  it('a digest already sent today is not sent again; nothing stale sends nothing', async () => {
    const alert = vi.fn(async () => true)
    expect((await runStaleJobWatchdog(fakeDb({ rows: [row('a', { stale_alerted_at: '2026-11-12T00:00:00Z' })], claimWon: false }), { nowMs: NINE, alert, recordError: vi.fn(), stampedNames: [] })).digest).toBe('already_sent')
    expect((await runStaleJobWatchdog(fakeDb({ rows: [row('a', { is_stale: false })] }), { nowMs: NINE, alert, recordError: vi.fn(), stampedNames: ['a'] })).digest).toBe('nothing_stale')
    expect(alert).not.toHaveBeenCalled()
  })

  it('an unreadable cron_health judges nothing', async () => {
    expect(await runStaleJobWatchdog(fakeDb({ readError: { message: 'down' } }), { nowMs: SIX })).toEqual({ ok: false })
  })
})

describe('runStaleJobWatchdog — a stamped row missing from cron_heartbeats (HBROW.1)', () => {
  const fresh = (name) => row(name, { is_stale: false })

  it('names it in the 08:00 digest, with one error event per name for Sentinel', async () => {
    const alert = vi.fn(async () => true)
    const recordError = vi.fn()
    const r = await runStaleJobWatchdog(fakeDb({ rows: [fresh('a')] }), { nowMs: NINE, alert, recordError, stampedNames: ['a', 'b'] })
    expect(r).toMatchObject({ ok: true, digest: 'sent', missing: ['b'] })
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert.mock.calls[0][1].subject).toBe('Background job with no heartbeat row: b')
    expect(recordError).toHaveBeenCalledTimes(1)
    expect(recordError.mock.calls[0][0]).toMatchObject({ route_type: 'cron_unseeded', route_path: 'cron:b', name: 'cron_unseeded' })
  })

  it('a missing row before 08:00 alerts nobody', async () => {
    const alert = vi.fn(async () => true)
    const recordError = vi.fn()
    const r = await runStaleJobWatchdog(fakeDb({ rows: [fresh('a')] }), { nowMs: SIX, alert, recordError, stampedNames: ['a', 'b'] })
    expect(r).toMatchObject({ digest: 'not_due', missing: ['b'] })
    expect(alert).not.toHaveBeenCalled()
    expect(recordError).not.toHaveBeenCalled()
  })

  it('once the day’s digest has gone, it is not sent again', async () => {
    const alert = vi.fn(async () => true)
    const recordError = vi.fn()
    const r = await runStaleJobWatchdog(fakeDb({ rows: [fresh('a')], claimWon: false }), { nowMs: NINE, alert, recordError, stampedNames: ['a', 'b'] })
    expect(r.digest).toBe('already_sent')
    expect(alert).not.toHaveBeenCalled()
    expect(recordError).not.toHaveBeenCalled()
  })

  it('records the error events even when the digest reaches nobody', async () => {
    const recordError = vi.fn()
    const r = await runStaleJobWatchdog(fakeDb({ rows: [] }), { nowMs: NINE, alert: async () => false, recordError, stampedNames: ['b'] })
    expect(r.digest).toBe('undelivered')
    expect(recordError).toHaveBeenCalledTimes(1)
  })

  it('judges the watchdog’s own row like any other', async () => {
    const run = (rows) => runStaleJobWatchdog(fakeDb({ rows }), { nowMs: SIX, alert: vi.fn(), recordError: vi.fn(), stampedNames: ['stale-job-watchdog'] })
    expect((await run([fresh('stale-job-watchdog')])).missing).toEqual([])
    expect((await run([])).missing).toEqual(['stale-job-watchdog'])
  })

  it('a full page judges no row missing: a row cut off by the read cap is not a missing row', async () => {
    const rows = Array.from({ length: CRON_HEALTH_READ_CAP }, (_, i) => fresh(`job-${i}`))
    const alert = vi.fn(async () => true)
    const r = await runStaleJobWatchdog(fakeDb({ rows }), { nowMs: NINE, alert, recordError: vi.fn(), stampedNames: ['x'] })
    expect(r).toMatchObject({ missing: [], digest: 'nothing_stale' })
    expect(alert).not.toHaveBeenCalled()
  })

  it('judges STAMPED_HEARTBEATS when no list is given', async () => {
    const [left, ...rest] = STAMPED_HEARTBEATS
    const r = await runStaleJobWatchdog(fakeDb({ rows: rest.map(fresh) }), { nowMs: SIX, alert: vi.fn(), recordError: vi.fn() })
    expect(r.missing).toEqual([left])
  })
})

describe('alertMasters', () => {
  function mastersDb(masters, error = null) {
    const q = {}
    q.from = () => q; q.select = () => q; q.eq = () => q
    q.is = async () => ({ data: masters, error })
    return q
  }
  it('emails and pushes every active master', async () => {
    sendPush.mockResolvedValue({ sent: 1 })
    expect(await alertMasters(mastersDb([{ id: 'm1', email: 'm1@example.test' }]), { subject: 's', htmlBody: 'h', pushBody: 'p' })).toBe(true)
    expect(sendPush).toHaveBeenCalledWith(['m1'], expect.objectContaining({ title: 's' }))
    expect(sendTransactionalEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'm1@example.test', tag: 'ops-alert' }))
  })
  it('unreadable masters reach nobody', async () => {
    expect(await alertMasters(mastersDb(null, { message: 'down' }), { subject: 's', htmlBody: 'h' })).toBe(false)
  })
})
