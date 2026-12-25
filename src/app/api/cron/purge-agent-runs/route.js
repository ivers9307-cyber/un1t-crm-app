import { defineCron } from '@/lib/define-cron'
import { logError, logInfo } from '@/lib/log'
import { purgeAgentDecisions } from '@/lib/agent/purge-agent-decisions'
import { RUN_RETENTION_DAYS } from '@/lib/studio-agents/constants'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** How long an agent run is kept. The MCPAGENT.2 spec (2.1) promises 90 days. */
export const RETENTION_DAYS = RUN_RETENTION_DAYS
/**
 * Rows per page. The candidate read is `select id` only, so a page is a few KB;
 * 500 keeps each DELETE's `IN (…)` list short.
 */
export const PURGE_PAGE_SIZE = 500
/** Runaway guard: 10,000 rows per tick; any backlog drains over the next days. */
const MAX_PAGES = 20

const TABLE = 'agent_runs'

/** ISO cutoff: any run started before this is past retention. */
export function retentionCutoff(nowMs = Date.now()) {
  return new Date(nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/**
 * GET /api/cron/purge-agent-runs — MCPAGENT.2 run retention.
 *
 * public.agent_runs (mig 889) holds one row per run of an agent job. Its
 * `result` is the stored brief, which carries member names, so a run does not
 * live for ever: it is deleted RETENTION_DAYS after `started_at`. Its
 * agent_tool_calls rows go with it (ON DELETE CASCADE). Jobs, their lists and
 * agents are never deleted here.
 *
 * A scheduled run's row is also the day's claim (unique on job and local
 * date). Deleting one 90 days on frees nothing that matters: the cron only
 * ever claims today's date at the studio.
 *
 * PAGING: delete-as-you-go, the same shape as purge-mcp-tool-calls. Each
 * iteration reads the OLDEST PURGE_PAGE_SIZE ids past the cutoff with
 * .range(0, n-1) ordered by started_at; once that page is deleted the next
 * oldest rows move into range 0, so the cursor never advances and never skips.
 * A short page ends the run; MAX_PAGES bounds it. The cutoff predicate rides
 * along on every delete as belt and braces.
 *
 * FAILURE: a failed scan or delete answers 500 (detail in the log only) and
 * does NOT stamp the heartbeat: a purge that silently is not purging shows up
 * only as a table that keeps growing. An idle run (nothing past retention)
 * DOES stamp: the cron ran and was right to do nothing.
 *
 * ARM: purgeAgentDecisions (src/lib/agent/purge-agent-decisions.js) runs on this
 * schedule with its own heartbeat row, whatever happened to the purge above
 * (CRONLIMIT.1: Vercel allows 100 cron jobs a project).
 *
 * defineCron owns the CRON_SECRET check and the heartbeat stamp. Heartbeat
 * row ships with mig 890, applied right after this code deploys; vercel.json
 * 04:45 UTC.
 */
export const GET = defineCron({ heartbeat: 'purge-agent-runs' }, async ({ db }) => {
  const result = await purgeAgentRuns(db)
  const arms = []
  try {
    const decisions = await purgeAgentDecisions(db)
    if (decisions.ok) arms.push({ heartbeat: 'purge-agent-decisions', outcome: decisions.outcome })
  } catch (err) {
    logError('cron.purge-agent-runs', 'agent_decisions purge threw — not stamping its row', { err: err?.message })
  }
  return { ...result, arms }
})

async function purgeAgentRuns(db) {
  const cutoff = retentionCutoff(Date.now())

  let deleted = 0
  let pages = 0
  let capReached = false

  for (;;) {
    if (pages >= MAX_PAGES) { capReached = true; break }

    const { data: rows, error: scanErr } = await db.from(TABLE)
      .select('id')
      .lt('started_at', cutoff)
      .order('started_at', { ascending: true })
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
      .lt('started_at', cutoff)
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
  logInfo('cron.purge-agent-runs', 'run complete', { ...outcome, retention_days: RETENTION_DAYS, pages, cap_reached: capReached })
  return { body: { data: { ...outcome, retention_days: RETENTION_DAYS, pages, cap_reached: capReached } }, outcome }
}

function fail(what, err, progress) {
  logError('cron.purge-agent-runs', `${what} — not stamping`, { err: err.message, ...progress })
  return { ok: false, body: { error: `purge failed: ${what}`, data: progress } }
}
