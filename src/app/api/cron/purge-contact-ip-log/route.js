import { defineCron } from '@/lib/define-cron'
import { logError, logInfo } from '@/lib/log'
import { IP_LOG_RETENTION_DAYS } from '@/lib/contact-ip-log'
import { purgeStaffArrivals } from '@/lib/staff-arrivals-purge'
import { purgeStaffNotifications } from '@/lib/staff-notifications/purge'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * Rows per page. The candidate read is `select id` only, so a page is a few KB;
 * 500 keeps each DELETE's `IN (…)` list short.
 */
export const PURGE_PAGE_SIZE = 500
/** Runaway guard: 10,000 rows per tick; any backlog drains over the next days. */
const MAX_PAGES = 20

const TABLE = 'contact_ip_log'

/** ISO cutoff: any address recorded before this is past retention. */
export function retentionCutoff(nowMs = Date.now()) {
  return new Date(nowMs - IP_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/**
 * GET /api/cron/purge-contact-ip-log — IPLOG.1 retention of the contact IP log.
 *
 * public.contact_ip_log (mig 915) holds the address a person used each time
 * they sent a public form, started a payment or changed their preferences. An
 * address is personal data, kept for the reason it was taken (to see who did
 * what, and to look into a dispute or abuse) and no longer: a row is deleted
 * IP_LOG_RETENTION_DAYS after `created_at` (the owner's call, 14 Dec 2026).
 * The contact page shows the newest rows only, so nothing reads further back.
 *
 * PAGING: delete-as-you-go, the same shape as purge-agent-decisions. Each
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
 * ARM: purgeStaffArrivals (src/lib/staff-arrivals-purge.js) runs on this
 * schedule with its own heartbeat row, whatever happened to the purge above.
 *
 * ARM: purgeStaffNotifications (src/lib/staff-notifications/purge.js), the same way.
 *
 * defineCron owns the CRON_SECRET check and the heartbeat stamp. Heartbeat
 * row ships with mig 916, applied right after this code deploys; vercel.json
 * 05:05 UTC.
 */
export const GET = defineCron({ heartbeat: 'purge-contact-ip-log' }, async ({ db }) => {
  const result = await purgeContactIpLog(db)
  const arms = []
  try {
    const arrivals = await purgeStaffArrivals(db)
    if (arrivals.ok) arms.push({ heartbeat: 'purge-staff-arrivals', outcome: arrivals.outcome })
  } catch (err) {
    logError('cron.purge-contact-ip-log', 'staff arrivals purge threw; not stamping its row', { err: err?.message })
  }
  try {
    const old = await purgeStaffNotifications(db)
    if (old.ok) arms.push({ heartbeat: 'purge-staff-notifications', outcome: old.outcome })
  } catch (err) {
    logError('cron.purge-contact-ip-log', 'staff notifications purge threw; not stamping its row', { err: err?.message })
  }
  return { ...result, arms }
})

async function purgeContactIpLog(db) {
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
  logInfo('cron.purge-contact-ip-log', 'run complete', { ...outcome, retention_days: IP_LOG_RETENTION_DAYS, pages, cap_reached: capReached })
  return { body: { data: { ...outcome, retention_days: IP_LOG_RETENTION_DAYS, pages, cap_reached: capReached } }, outcome }
}

function fail(what, err, progress) {
  logError('cron.purge-contact-ip-log', `${what} — not stamping`, { err: err.message, ...progress })
  return { ok: false, body: { error: `purge failed: ${what}`, data: progress } }
}
