import { defineCron } from '@/lib/define-cron'
import { logError, logInfo } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** How long a record of one of Mia's turns is kept (the owner's call, 8 Dec 2026). */
export const RETENTION_DAYS = 180
/**
 * Rows per page. The candidate read is `select id` only, so a page is a few KB;
 * 500 keeps each DELETE's `IN (…)` list short.
 */
export const PURGE_PAGE_SIZE = 500
/** Runaway guard: 10,000 rows per tick; any backlog drains over the next days. */
const MAX_PAGES = 20

const TABLE = 'agent_decisions'

/** ISO cutoff: any turn recorded before this is past retention. */
export function retentionCutoff(nowMs = Date.now()) {
  return new Date(nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/**
 * GET /api/cron/purge-agent-decisions — MIAMEASURE.1 turn-record retention.
 *
 * public.agent_decisions (mig 436) holds one row for each of Mia's turns:
 * whether she replied, why, which tools she called, and (MIAMEASURE.1) what
 * the turn cost. It is a record of conversations with customers and it was
 * kept for ever. A row is now deleted RETENTION_DAYS after `created_at`.
 *
 * Nothing reads further back than that: the consultation and trial-used
 * lookbacks are days, the analytics page at most 90 days, the staff trace the
 * newest ten rows of a thread.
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
 * row ships with mig 905, applied right after this code deploys; vercel.json
 * 04:55 UTC.
 */
export const GET = defineCron({ heartbeat: 'purge-agent-decisions' }, async ({ db }) => {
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
  logInfo('cron.purge-agent-decisions', 'run complete', { ...outcome, retention_days: RETENTION_DAYS, pages, cap_reached: capReached })
  return { body: { data: { ...outcome, retention_days: RETENTION_DAYS, pages, cap_reached: capReached } }, outcome }
})

function fail(what, err, progress) {
  logError('cron.purge-agent-decisions', `${what} — not stamping`, { err: err.message, ...progress })
  return { ok: false, body: { error: `purge failed: ${what}`, data: progress } }
}
