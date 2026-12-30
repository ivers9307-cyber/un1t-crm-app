// GET /api/cron/renewal-prices — RENEWPRICE.1, once a day at 09:40 UTC,
// clear of the un1t.online sync and inside staff hours. At each un1t.online studio with the "Change price
// after first payment" automation on, sets what a new member of a chosen
// membership pays from their next renewal (src/lib/renewal-price-sweep.js). Its
// own job because the un1t.online sync may never reach the write modules
// (tests/un1t-online-write-guard.test.js).
//
// The run fails (no heartbeat) only when every switched-on studio failed. One
// refused member is a count, and managers are told.

import { defineCron } from '@/lib/define-cron'
import { locationsWithSource } from '@/lib/membership/locations-for-source'
import { sweepRenewalPrices } from '@/lib/renewal-price-sweep'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const CRON_NAME = 'renewal-prices'
// Stop starting members here, leaving room under maxDuration for one in flight.
const BUDGET_MS = 180_000

export const GET = defineCron({ heartbeat: CRON_NAME }, async ({ db }) => {
  const { eligible, error } = await locationsWithSource(db, 'un1t_online', { module: CRON_NAME })
  if (error) return { ok: false, body: { error: 'Could not list locations' } }

  const deadlineMs = Date.now() + BUDGET_MS
  const totals = { studios: 0, studios_failed: 0, found: 0, done: 0, waiting: 0, refused: 0, skipped: 0, deferred: 0 }
  for (const { id: locationId } of eligible) {
    let r
    try {
      r = await sweepRenewalPrices(db, locationId, { deadlineMs })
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
    for (const k of ['found', 'done', 'waiting', 'refused', 'skipped', 'deferred']) totals[k] += r[k] ?? 0
  }
  return { ok: totals.studios === 0 || totals.studios_failed < totals.studios, body: totals, outcome: totals }
})
