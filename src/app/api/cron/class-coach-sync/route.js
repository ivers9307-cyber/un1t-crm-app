// GET /api/cron/class-coach-sync — CLASSCOACH.2, every 15 minutes, 7 minutes
// after the un1t.online sync. At each un1t.online studio that switched it on,
// sets the coach on upcoming classes from the published roster
// (src/lib/class-coach-sync.js). It is its own job because the un1t.online sync
// may never reach the write modules (tests/un1t-online-write-guard.test.js).
//
// The run fails (no heartbeat) only when every switched-on studio failed. One
// refused class is a count.

import { defineCron } from '@/lib/define-cron'
import { locationsWithSource } from '@/lib/membership/locations-for-source'
import { syncClassCoaches } from '@/lib/class-coach-sync'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const CRON_NAME = 'class-coach-sync'
// Stop starting classes here, leaving room under maxDuration for one in flight.
const BUDGET_MS = 180_000

export const GET = defineCron({ heartbeat: CRON_NAME }, async ({ db }) => {
  const { eligible, error } = await locationsWithSource(db, 'un1t_online', { module: CRON_NAME })
  if (error) return { ok: false, body: { error: 'Could not list locations' } }

  const deadlineMs = Date.now() + BUDGET_MS
  const totals = { studios: 0, studios_failed: 0, matched: 0, set: 0, manual: 0, failed: 0, deferred: 0 }
  for (const { id: locationId } of eligible) {
    let r
    try {
      r = await syncClassCoaches(db, locationId, { deadlineMs })
    } catch (err) {
      logError(CRON_NAME, 'studio threw', { locationId, errName: err?.name ?? null, code: err?.code ?? null })
      r = { ok: false }
    }
    if (r.off) continue
    totals.studios++
    if (!r.ok) {
      totals.studios_failed++
      logWarn(CRON_NAME, 'studio did not complete', { locationId, reason: r.reason ?? 'threw' })
    }
    for (const k of ['matched', 'set', 'manual', 'failed', 'deferred']) totals[k] += r[k] ?? 0
  }
  return { ok: totals.studios === 0 || totals.studios_failed < totals.studios, body: totals, outcome: totals }
})
