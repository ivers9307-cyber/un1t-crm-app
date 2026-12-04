import { defineCron } from '@/lib/define-cron'
import { logError, logInfo } from '@/lib/log'
import { BRIEF_STATUSES, CRON_BUDGET_MS } from '@/lib/studio-agents/constants'
import { pushBriefReady } from '@/lib/studio-agents/brief-push'
import { BRIEF_VISIBLE_STATUSES } from '@/lib/studio-agents/briefs'
import { deliverBrief } from '@/lib/studio-agents/deliver'
import { runAgentJob } from '@/lib/studio-agents/run-job'
import {
  claimManualRun, claimRetry, claimScheduledRun, clearStaleRequests, finishRun, readDueWork, readJobNow, recordMiss,
  requestIsLive, sweepStaleRuns,
} from '@/lib/studio-agents/schedule'
import { agentAccessOn } from '@/lib/studio-agents/tool-door'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const MODULE = 'cron.run-agent-jobs'

const NOTHING_SPENT = Object.freeze({ model: null, input_tokens: 0, output_tokens: 0, cost_cents: 0 })

/**
 * A retry of a run whose brief was built and never delivered: the stored
 * brief, with the status it had, and no model call. The organisation's Agent
 * access switch is read again, as a full run would read it.
 */
async function storedBrief(db, run, studio) {
  if (!(await agentAccessOn(db, studio.organization_id))) {
    return { ...NOTHING_SPENT, status: 'skipped_off', error_code: 'agent_access_off', doc: null }
  }
  return { ...NOTHING_SPENT, status: run.brief_status, error_code: null, doc: run.result }
}

/**
 * One run, from its claim to its stamp. Never throws.
 * @param {'manual' | 'start' | 'retry'} mode
 */
async function runOne(db, entry, mode, counts) {
  const { agent, studio, state, today, existingRun } = entry
  let { job } = entry
  let run = null
  // What this attempt has produced so far, so a throw loses none of it.
  let outcome = null
  try {
    const nowMs = Date.now()

    // The pass read its work once, perhaps minutes ago. The job as it is NOW
    // decides: removed or switched off since, it is not run and gets no row.
    const live = await readJobNow(db, job.id)
    if (!live || live.removed_at || live.enabled !== true) {
      counts.skipped_off += 1
      return
    }
    if (mode === 'manual') {
      // Taken by another pass, withdrawn, or too old to run.
      if (!requestIsLive(live.run_requested_at, nowMs)) return
      job = { ...job, run_requested_at: live.run_requested_at, run_requested_by: live.run_requested_by }
    }

    // A manual run is dated today at the studio; a scheduled one by its
    // occurrence, which just after midnight can be yesterday's.
    if (mode === 'manual') run = await claimManualRun(db, { job, agent, localDate: today, nowMs })
    else if (mode === 'retry') run = await claimRetry(db, existingRun, nowMs)
    else run = await claimScheduledRun(db, { job, agent, localDate: state.localDate, nowMs })
    // Another pass holds it.
    if (!run) return

    if (mode === 'manual') counts.manual += 1
    else if (mode === 'retry') counts.retried += 1
    else counts.started += 1

    // A failed row that holds a brief is a brief that was not delivered:
    // send that one again. Asking the model again would cost again and could
    // send a different brief from the one already kept.
    const resend = mode === 'retry' && Boolean(run.result) && BRIEF_STATUSES.includes(run.brief_status)
    outcome = resend ? await storedBrief(db, run, studio) : await runAgentJob(db, { run, job, nowMs })
    // What the brief is, whatever becomes of its delivery.
    const briefStatus = outcome.doc ? outcome.status : null

    let final = outcome
    let delivery = null
    if (outcome.doc) {
      try {
        delivery = await deliverBrief(db, { run, doc: outcome.doc, job, studio })
      } catch (err) {
        // The brief exists and is kept; nobody was emailed.
        logError(MODULE, 'brief not delivered', { err, runId: run.id, jobId: job.id })
        final = { ...outcome, status: 'failed', error_code: 'delivery_failed' }
      }
      // Every send failed: nobody has the brief, so the next pass sends it
      // again. When some got through it is NOT retried (the others would be
      // emailed twice); the count is kept on the run instead.
      if (delivery && delivery.failed > 0 && delivery.emailed === 0) {
        logError(MODULE, 'brief not delivered: every send failed', { runId: run.id, jobId: job.id, failed: delivery.failed })
        final = { ...outcome, status: 'failed', error_code: 'delivery_failed' }
      }
    }

    const stamped = await finishRun(db, run.id, {
      ...final,
      brief_status: briefStatus,
      emailed: delivery?.emailed ?? null,
      skipped: delivery?.skipped ?? null,
      failedRecipients: delivery?.failed ?? null,
    }, { prior: run })
    if (final.status === 'failed') counts.failed += 1

    // MCPAGENT.4 — the push says "open the brief", so it waits for the stamp
    // and goes only for a row GET /api/briefs/[id] will serve. A run stamped
    // `failed` (every send failed, or the delivery threw) pushes nothing: its
    // delivery-only retry comes back through here and pushes when it ends in
    // a visible status. Not on a quiet empty day (the delivery step did not
    // run), and not when the row was not stamped. Once per run, by
    // pushBriefReady's own claim.
    if (stamped && outcome.doc && delivery?.attempted === true && BRIEF_VISIBLE_STATUSES.includes(final.status)) {
      try {
        await pushBriefReady(db, { run, doc: outcome.doc, job, studio })
      } catch (err) {
        // pushBriefReady never throws; this keeps a stamped, delivered run
        // out of the catch below whatever changes there.
        logError(MODULE, 'brief push failed', { err, runId: run.id, jobId: job.id })
      }
    }
  } catch (err) {
    counts.failed += 1
    logError(MODULE, 'job failed', { err, jobId: job.id, runId: run?.id ?? null, mode })
    if (run) {
      // Keep what this attempt spent and the brief it built. With neither, a
      // brief the row already held (a delivery-only retry that got no further
      // than this) stays, so the next attempt can still send it.
      const doc = outcome ? outcome.doc : run.result
      await finishRun(db, run.id, {
        ...NOTHING_SPENT,
        ...(outcome ? { model: outcome.model, input_tokens: outcome.input_tokens, output_tokens: outcome.output_tokens, cost_cents: outcome.cost_cents } : {}),
        status: 'failed',
        error_code: 'run_error',
        doc: doc ?? null,
        brief_status: outcome ? (outcome.doc ? outcome.status : null) : run.brief_status ?? null,
      }, { prior: run })
    }
  }
}

/**
 * GET /api/cron/run-agent-jobs — MCPAGENT.2, every 5 minutes.
 *
 * Runs each agent job that is due on its studio's clock, as that agent, then
 * emails the brief to the job's list and keeps it on the run
 * (docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md, 2.4). Once
 * the run is stamped with a status the Briefs page serves, the list is told
 * by push (MCPAGENT.4): never before the stamp, never for a failed run. The
 * rules for "due", the claim and the retry are in
 * src/lib/studio-agents/schedule.js.
 *
 * ONE PASS:
 *   1. runs that never finished (a timeout, a deploy) are marked failed, and
 *      run-now requests nobody took within the hour are cleared;
 *   2. the live enabled jobs of live enabled agents are read, with the
 *      scheduled run of each job's current occurrence (today's, or
 *      yesterday's for a late-evening job just after midnight);
 *   3. run-now requests first, as `manual` runs;
 *   4. then the schedule: a due job is claimed and run, a failed run inside
 *      its window is retried, a job more than 3 hours late is recorded as
 *      missed.
 *
 * A run is claimed immediately before it runs, never ahead of time, so a row
 * is `running` only while its run is; and the job is read again just before
 * the claim, so one removed or switched off since step 2 is not run
 * (`skipped_off`, no row). Once CRON_BUDGET_MS has gone no new run is
 * started: what was not reached stays unclaimed and the next pass takes it.
 *
 * A RETRY: the row's cost is the sum over its attempts. A failed run that
 * holds a brief (its delivery failed, or every send did) is retried by
 * sending that brief again, without the model. A run where only some sends
 * failed is not retried: the count is stored on it.
 *
 * FAILURE: one job failing is logged, stamped on its run and counted; the
 * pass goes on and is still a clean pass. The pass itself fails (500, no
 * heartbeat stamp) only when it could not read its work: the sweep, the
 * clearing of old run-now requests, or the job, agent, studio or run reads.
 *
 * defineCron owns the secret check and the heartbeat stamp. The heartbeat row
 * ships with mig 890, applied right after this code deploys.
 */
export const GET = defineCron({ heartbeat: 'run-agent-jobs' }, async ({ db }) => {
  const startedMs = Date.now()
  const counts = { started: 0, retried: 0, missed: 0, manual: 0, failed: 0, skipped_budget: 0, skipped_off: 0, expired_requests: 0 }

  let work
  try {
    await sweepStaleRuns(db, startedMs)
    counts.expired_requests = await clearStaleRequests(db, startedMs)
    work = await readDueWork(db, startedMs)
  } catch (err) {
    logError(MODULE, 'the pass could not read its work; not stamping', { err })
    return { ok: false, body: { error: 'run-agent-jobs: could not read the jobs' } }
  }

  const queue = [
    ...work.filter((e) => requestIsLive(e.job.run_requested_at, startedMs)).map((entry) => ({ entry, mode: 'manual' })),
    ...work.filter((e) => e.decision === 'start' || e.decision === 'retry').map((entry) => ({ entry, mode: entry.decision })),
  ]

  // A miss is one small insert: recorded whatever the budget.
  for (const entry of work.filter((e) => e.decision === 'miss')) {
    try {
      const { job, agent, state } = entry
      if (await recordMiss(db, { job, agent, localDate: state.localDate, nowMs: Date.now() })) counts.missed += 1
    } catch (err) {
      counts.failed += 1
      logError(MODULE, 'missed run not recorded', { err, jobId: entry.job.id })
    }
  }

  for (const { entry, mode } of queue) {
    if (Date.now() - startedMs >= CRON_BUDGET_MS) {
      counts.skipped_budget += 1
      continue
    }
    await runOne(db, entry, mode, counts)
  }

  logInfo(MODULE, 'pass complete', { ...counts, jobs: work.length, elapsed_ms: Date.now() - startedMs })
  return { body: { data: counts }, outcome: counts }
})
