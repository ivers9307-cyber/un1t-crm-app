// CHECKLIST.3 — Vercel cron, every 15 minutes.
//
// Sweeps checklist_instances where status='pending' AND
// deadline_at < now() and:
//   1. Flips status → 'incomplete' (concurrency-safe: only flips
//      from 'pending', so a coach completing the last item between
//      our SELECT and UPDATE wins).
//   2. Sends a personal push to the coach (notify_checklist_overdue).
//   3. Sends a compliance push to head_coach + owner + master at
//      the location (notify_checklist_compliance).
//   4. Logs a 'checklist.incomplete' audit event.
//
// Per-row error isolation — a push failure on one instance never
// stops the loop. Push delivery itself is best-effort; sendPush
// returns counts and never throws.
//
// C21 PUSHDONE.1 — the "claim" here is the business write (pending →
// incomplete), and it is the truth whatever the pushes do, so it is never
// undone and the pushes are not retried (nothing re-reads an incomplete
// instance, and a retry column for a feature with 0 instances on prod is not
// worth a migration). What changed: a push that reached nobody because
// something broke is no longer silent — it is counted in `push_failed` (in
// the response and the heartbeat's last_outcome) and logged with logWarn.
//
// COVERLOOP.1 — SECOND ARM: the swap cover sweep (src/lib/swap-cover-server.js
// runSwapCoverSweep). It re-pushes a studio's approvers about an unresolved
// swap at T-48h and T-12h, and closes a swap whose shift has started; outside
// 07:00-22:00 studio time it does nothing and a later tick tries again. It
// lives here rather than on a cron of its own because it is the same job in
// the same domain at the same grain: a coach-owed thing whose deadline passed,
// flipped with a status-guarded UPDATE, coach and managers pushed. vercel.json
// already carries 79 crons.
//
// The two arms are ISOLATED, in both directions. The checklist arm runs first
// (sweepChecklists) and whatever happens to it, an unreadable table or an
// unexpected throw, the swap arm still runs; the swap arm runs inside its own
// try/catch, so it can never cost the checklist sweep its response or its
// heartbeat. The 'checklist-sweep' heartbeat row's last_ok_at still means what
// it always meant: the CHECKLIST sweep succeeded. The swap arm's own health is
// `swap_cover` (its counts, null if it threw) and `swap_sweep_failed` (1 if it
// threw or reported errors): in the response, in that row's last_outcome, and
// as a logError.
//
// SWAPHB.1 — none of those three pages anybody: the health-check reads only
// cron_health.is_stale, never last_outcome. So the arm has a heartbeat row of
// its own, 'swap-cover-sweep' (mig 623), stamped ONLY when the arm ran and
// swap_sweep_failed is 0. An arm that fails on every tick now goes STALE and
// 503s the health-check. It is stamped on the checklist arm's 500 too, so a
// checklist outage never reads as a swap outage as well. A
// quiet-hours tick returns normally with errors: 0 and therefore stamps: the
// row does not go stale overnight.
//
// AVAIL.1 — THIRD ARM: availability notices (src/lib/availability-notify.js
// runAvailabilityNoticeSweep). A coach's availability save tells the roster
// builders at once inside 07:00-22:00 studio time; a save outside it (or an
// immediate push that did not land) is owed, and this arm sends it, folding a
// coach's overnight saves into one notice. Isolated like the swap arm, in
// both directions, with its own heartbeat row 'availability-notice-sweep'
// (mig 630), stamped ONLY when the arm ran and reported errors: 0. A quiet
// tick reports errors: 0 and stamps.
//
// CROSSGAP.1 — FOURTH ARM: double-booking notices owed to another studio's
// managers (src/lib/shift-clash-notices.js runClashNoticeSweep): a clash
// confirmed outside 07:00-22:00 there, or a save-time send that did not land.
// Isolated like arm 3; no heartbeat row of its own, so its counts ride in the
// 'checklist-sweep' row's outcome as clash_notices.
//
// defineCron owns the CRON_SECRET check, the error boundary and every stamp:
// the job returns the 'checklist-sweep' row's outcome, and lists in `arms`
// only the arm rows whose run was clean by the rules above (the wrapper stamps
// those even when the checklist arm failed). A failed checklist arm answers
// 500 with a fixed error and no 'checklist-sweep' stamp; the detail is logged.

import { defineCron } from '@/lib/define-cron'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'
import { logAuditEvent } from '@/lib/audit'
import { logWarn, logError } from '@/lib/log'
import { pushOutcome } from '@/lib/push-outcome'
import {
  COMPLIANCE_ROLES,
  listMissedItems,
  buildOverdueBody,
  isEligibleForSweep,
  markIncomplete,
} from '@/lib/checklist-sweep'
import { runSwapCoverSweep } from '@/lib/swap-cover-server'
import { runAvailabilityNoticeSweep } from '@/lib/availability-notify'
import { runClashNoticeSweep } from '@/lib/shift-clash-notices'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BATCH_LIMIT = 200

export const GET = defineCron({ heartbeat: 'checklist-sweep' }, async ({ db }) => {
  const stats = {
    found: 0,
    swept: 0,
    skipped: 0,
    push_overdue: 0,
    push_compliance: 0,
    push_failed: 0,
    errors: 0,
  }

  // Arm 1 — checklists. A throw is caught here ONLY so that arm 2 still runs;
  // it is still answered as a 500 below, with no heartbeat, as it always was.
  // sweepChecklists logs an unreadable table itself.
  let checklistFailed = false
  try {
    checklistFailed = await sweepChecklists(db, stats)
  } catch (e) {
    checklistFailed = true
    logError('cron-checklist-sweep', 'checklist sweep threw', { err: e?.message })
  }

  // Arm 2 — COVERLOOP.1 swap cover (see the header). runSwapCoverSweep does
  // not throw; the try/catch is for the day someone changes that.
  let swapCover = null
  let swapSweepFailed = 0
  try {
    swapCover = await runSwapCoverSweep(db)
    if ((swapCover?.errors || 0) > 0) swapSweepFailed = 1
  } catch (e) {
    // Not stats.errors++: `stats` is the CHECKLIST arm's.
    swapSweepFailed = 1
    logError('cron-checklist-sweep', 'swap cover sweep threw', { err: e?.message })
  }

  // SWAPHB.1 — the swap arm's own heartbeat (see the header), stamped by the
  // wrapper whatever the checklist arm did; a failed arm stamp is logged there,
  // never fatal, so neither arm's stamp can cost the other arm anything.
  const arms = []
  if (swapSweepFailed === 0 && swapCover) arms.push({ heartbeat: 'swap-cover-sweep', outcome: swapCover })

  // Arm 3 — AVAIL.1 availability notices. Same isolation as arm 2, and its
  // own heartbeat stamped on the checklist 500 too, for the same reason.
  let availabilityNotices = null
  let availabilitySweepFailed = 0
  try {
    availabilityNotices = await runAvailabilityNoticeSweep(db)
    if ((availabilityNotices?.errors || 0) > 0) availabilitySweepFailed = 1
  } catch (e) {
    availabilitySweepFailed = 1
    availabilityNotices = null
    logError('cron-checklist-sweep', 'availability notice sweep threw', { err: e?.message })
  }
  if (availabilitySweepFailed === 0 && availabilityNotices) {
    arms.push({ heartbeat: 'availability-notice-sweep', outcome: availabilityNotices })
  }
  // Arm 4 — CROSSGAP.1 double-booking notices owed to another studio's
  // managers (src/lib/shift-clash-notices.js). Isolated like arm 3; it has no
  // heartbeat of its own, so its counts ride in this row's outcome.
  let clashNotices = null
  try {
    clashNotices = await runClashNoticeSweep(db)
  } catch (e) {
    clashNotices = { errors: 1 }
    logError('cron-checklist-sweep', 'clash notice sweep threw', { err: e?.message })
  }
  const availabilityFields = { availability_notices: availabilityNotices, availability_sweep_failed: availabilitySweepFailed, clash_notices: clashNotices }

  if (checklistFailed) {
    return {
      ok: false,
      arms,
      body: { error: 'Checklist sweep failed', swap_cover: swapCover, swap_sweep_failed: swapSweepFailed, ...availabilityFields },
    }
  }

  // The swap arm's outcome still rides in this row's last_outcome as well, the
  // way other crons report theirs, so "stamped but the swap arm is failing" is
  // readable from cron_heartbeats and not only from a response nobody keeps.
  return {
    outcome: { ...stats, swap_cover: swapCover, swap_sweep_failed: swapSweepFailed, ...availabilityFields },
    arms,
    body: { stats, swap_cover: swapCover, swap_sweep_failed: swapSweepFailed, ...availabilityFields },
  }
})

// The checklist arm. Returns false on success, or true (logged) when the
// checklist_instances read failed (the route answers that as a 500).
async function sweepChecklists(db, stats) {
  const nowIso = new Date().toISOString()

  // Pull pending instances whose deadline has passed. The partial
  // index (mig 215) makes this cheap.
  const { data: expired, error } = await db
    .from('checklist_instances')
    .select(`
      id, profile_id, location_id, template_id, date,
      status, deadline_at, items, items_checked,
      locations:location_id ( id, name ),
      profiles:profile_id ( id, full_name, role )
    `)
    .eq('status', 'pending')
    .not('deadline_at', 'is', null)
    .lte('deadline_at', nowIso)
    .order('deadline_at', { ascending: true })
    .limit(BATCH_LIMIT)

  if (error) {
    logError('cron-checklist-sweep', 'checklist_instances read failed', { err: error.message })
    return true
  }
  stats.found = expired?.length || 0

  for (const row of expired || []) {
    // Defensive double-check — between SELECT and now the row
    // could have been completed by an in-flight tick. This is
    // also enforced server-side by markIncomplete's status='pending'
    // filter; this short-circuits before we spend a write at all.
    const eligibility = isEligibleForSweep(row, new Date())
    if (!eligibility.eligible) {
      stats.skipped++
      continue
    }

    // 1. Flip status. If the concurrent UPDATE lost (another
    //    process or the coach finishing the last item won), we
    //    bail — no notifications.
    const updated = await markIncomplete(db, row.id)
    if (!updated) {
      stats.skipped++
      continue
    }
    stats.swept++

    const missed = listMissedItems(row)
    const body = buildOverdueBody(missed)
    const total = (row.items || []).length
    const checked = Object.keys(row.items_checked || {}).length

    // 2. Personal push — coach themselves.
    try {
      const r = await sendPush(row.profile_id, {
        title: `Checklist not completed`,
        body: body
          ? `${checked} / ${total} done. Missed: ${body}.`
          : `${checked} / ${total} done at shift end.`,
        category: 'checklist_overdue',
        data: {
          type: 'checklist_overdue',
          instance_id: row.id,
        },
      })
      stats.push_overdue += r.sent || 0
      if (pushOutcome(r) === 'failed') {
        stats.push_failed++
        logWarn('cron-checklist-sweep', 'overdue push reached nobody; not retried', { id: row.id, read_failed: !!r?.read_failed })
      }
    } catch (e) {
      logWarn('cron-checklist-sweep', 'overdue push failed', { id: row.id, err: e?.message })
      stats.errors++
    }

    // 3. Compliance push — head coach + owner + master at the
    //    location. push.js filters by notify_checklist_compliance
    //    per user, so an operator who's opted out won't get hit.
    try {
      const coachName = row.profiles?.full_name || 'A coach'
      const locName = row.locations?.name || 'the studio'
      const r = await sendPushToRolesAtLocation(
        row.location_id,
        COMPLIANCE_ROLES,
        {
          title: `Checklist not completed`,
          body: body
            ? `${coachName} at ${locName} missed: ${body}.`
            : `${coachName} at ${locName} ended shift with ${total - checked} of ${total} items unticked.`,
          category: 'checklist_compliance',
          data: {
            type: 'checklist_compliance',
            instance_id: row.id,
            profile_id: row.profile_id,
            location_id: row.location_id,
          },
        }
      )
      stats.push_compliance += r.sent || 0
      if (pushOutcome(r) === 'failed') {
        stats.push_failed++
        logWarn('cron-checklist-sweep', 'compliance push reached nobody; not retried', {
          id: row.id, read_failed: !!r?.read_failed, recipients_failed: !!r?.recipients_failed,
        })
      }
    } catch (e) {
      logWarn('cron-checklist-sweep', 'compliance push failed', { id: row.id, err: e?.message })
      stats.errors++
    }

    // 4. Audit-log the transition. Detail includes the missed
    //    count + the total so the audit-log UI can render a
    //    one-line summary without re-loading the instance.
    // System action (no actor) — the coach who missed the checklist
    // is the target, and their profile id is what target.id must be
    // (audit_events.target_profile_id FK → profiles; the instance
    // UUID there killed the insert). Instance identity rides in
    // resource.
    await logAuditEvent({
      category: 'business',
      action: 'checklist.incomplete',
      target: {
        id: row.profile_id,
        label: row.profiles?.full_name || 'Checklist',
        resource: `checklist_instance/${row.id}`,
      },
      locationId: row.location_id,
      details: {
        profile_id: row.profile_id,
        template_id: row.template_id,
        items_total: total,
        items_checked: checked,
        items_missed: total - checked,
      },
    })
  }

  return false
}
