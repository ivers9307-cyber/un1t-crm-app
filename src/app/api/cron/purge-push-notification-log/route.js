import { defineCron } from '@/lib/define-cron'
import { logError, logInfo } from '@/lib/log'
import { PUSH_HISTORY_TABLE, PUSH_HISTORY_DAYS, pushHistoryCutoff } from '@/lib/push-history'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * How long a sent push stays in a person's history: PUSH_HISTORY_DAYS, the
 * one number the read route (GET /api/mobile/notifications) shows by too.
 */
export const RETENTION_DAYS = PUSH_HISTORY_DAYS
/**
 * Rows per page. The candidate read is `select id` only, so a page is a few KB;
 * 500 keeps each DELETE's `IN (…)` list short.
 */
export const PURGE_PAGE_SIZE = 500
/** Runaway guard: 10,000 rows per tick; any backlog drains over the next days. */
const MAX_PAGES = 20

const TABLE = PUSH_HISTORY_TABLE

/** ISO cutoff: any push sent before this is past retention. */
export function retentionCutoff(nowMs = Date.now()) {
  return pushHistoryCutoff(nowMs)
}

/**
 * GET /api/cron/purge-push-notification-log — PUSH-HISTORY.1 retention.
 *
 * public.push_notification_log (mig 915) holds one row per person per push
 * they were sent, for the phone's Notifications screen. A row holds what the
 * push showed, which can be a customer's name or the start of a message, so it
 * does not grow for ever: a row is deleted RETENTION_DAYS after `created_at`.
 * The read route asks for nothing older either, so a run that is late shows
 * nobody an older push.
 *
 * PAGING: delete-as-you-go, the same shape as purge-mcp-tool-calls. Each
 * iteration reads the OLDEST PURGE_PAGE_SIZE ids past the cutoff with
 * .range(0, n-1) ordered by created_at; once that page is deleted the next
 * oldest rows move into range 0, so the cursor never advances and never skips.
 * A short page ends the run; MAX_PAGES bounds it. The cutoff predicate rides
 * along on every delete as belt and braces.
 *
 * FAILURE: a failed scan or delete answers 500 (detail in the log only) and
 * does NOT stamp the heartbeat. An idle run (nothing past retention) DOES
 * stamp: the cron ran and was right to do nothing.
 *
 * defineCron owns the CRON_SECRET check and the heartbeat stamp. Heartbeat
 * row ships with mig 916, applied right after this code deploys; vercel.json
 * 04:43 UTC.
 */
export const GET = defineCron({ heartbeat: 'purge-push-notification-log' }, async ({ db }) => {
  const cutoff = retentionCutoff(Date.now())

  let deleted = 0
  let pages = 0
  let capReached = false

  for (;;) {
    if (pages >= MAX_PAGES) { capReached = true; break }

    const { data: rows, error: scanErr } = await db.from(TABLE)
      .select('id')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true })
      .range(0, PURGE_PAGE_SIZE - 1)
    if (scanErr) {
      return fail('candidate scan failed', scanErr, { cutoff, deleted, pages })
    }
    const ids = (rows || []).map(r => r?.id).filter(id => id !== null && id !== undefined)
    if (ids.length === 0) break
    pages += 1

    // `.select('id')` so the count is rows REMOVED, not rows requested; a
    // delete that removes nothing ends the loop instead of re-reading the same
    // page MAX_PAGES times and reporting deletions that never happened.
    const { data: gone, error: delErr } = await db.from(TABLE)
      .delete()
      .lt('created_at', cutoff)
      .in('id', ids)
      .select('id')
    if (delErr) {
      return fail('delete failed', delErr, { cutoff, deleted, pages })
    }
    const removed = Array.isArray(gone) ? gone.length : 0
    deleted += removed
    if (removed === 0) break

    if (ids.length < PURGE_PAGE_SIZE) break
  }

  const outcome = { cutoff, deleted }
  logInfo('cron.purge-push-notification-log', 'run complete', { ...outcome, retention_days: RETENTION_DAYS, pages, cap_reached: capReached })
  return { body: { data: { ...outcome, retention_days: RETENTION_DAYS, pages, cap_reached: capReached } }, outcome }
})

function fail(what, err, progress) {
  logError('cron.purge-push-notification-log', `${what} — not stamping`, { err: err.message, ...progress })
  return { ok: false, body: { error: `purge failed: ${what}`, data: progress } }
}
