// Vercel cron — the daily member record (RETAIN.2).
//
// Runs daily at 04:37 UTC: off the quarter hours, clear of the un1t.online pull
// (every 15 minutes, up to about 5 minutes long), so it does not read a pull's
// rows while they are half written; its own few minutes end before the 04:45
// pull. For every active studio it asks which membership platform the studio
// has (membershipStateForPage) and has writeMemberDay record that studio's
// member day: one row a member, and the changes since the day before. Which
// sources have a member read is writeMemberDay's rule alone; a studio it
// answers 'skipped' for is counted, never written.
//
// A studio whose source could not be read is logged, counted skipped_unknown
// and never written. What this answers:
//   - the locations read fails: 500, no heartbeat;
//   - no studio was tried and at least one source was unreadable: 500, no
//     heartbeat;
//   - studios were tried and every one failed: 500, no heartbeat;
//   - anything else: 200 and stamped, with success: false when one studio
//     failed among others, so the row says what went wrong.
// A tick where no studio has a membership platform is a clean run.
//
// The response carries studio ids, statuses and counts only: no studio name,
// no person, no error text (that goes to the log).
//
// Auth: CRON_SECRET, via defineCron (src/lib/define-cron.js).

import { defineCron } from '@/lib/define-cron'
import { writeMemberDay } from '@/lib/retention/member-day-write'
import { membershipStateForPage } from '@/lib/membership/state-for-page'
import { logError, logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const MODULE = 'member-days'

export const GET = defineCron({ heartbeat: 'member-days' }, async ({ db }) => {
  const { data: locations, error: locErr } = await db
    .from('locations')
    .select('id, timezone')
    .eq('active', true)
    .order('id')
  if (locErr) {
    logWarn(MODULE, 'failed to list locations; not stamping', { err: locErr })
    return { ok: false, status: 500, body: { error: 'could not list locations' } }
  }

  let skippedNoSource = 0
  let skippedUnknown = 0
  let studiosOk = 0
  let studiosFailed = 0
  const results = []

  for (const loc of locations || []) {
    try {
      const st = await membershipStateForPage(db, loc.id)
      if (!st?.source) {
        skippedUnknown++
        logError(MODULE, 'membership source unreadable; studio skipped this tick', {
          locationId: loc.id, state: st?.state ?? null, readError: st?.readError ?? null,
        })
        continue
      }
      const day = await writeMemberDay(db, { id: loc.id, timezone: loc.timezone, source: st.source })
      if (day.status === 'skipped') { skippedNoSource++; continue }
      if (day.status === 'ok') studiosOk++
      else studiosFailed++
      const result = { location_id: loc.id, status: day.status }
      for (const key of ['members', 'with_unknown', 'unrecognised', 'changes']) {
        if (day[key] !== undefined) result[key] = day[key]
      }
      results.push(result)
    } catch (err) {
      // writeMemberDay never throws; this is the source read. The error text
      // stays in the log.
      studiosFailed++
      logError(MODULE, 'studio member day failed', { locationId: loc.id, err })
      results.push({ location_id: loc.id, status: 'failed' })
    }
  }

  if (results.length === 0 && skippedUnknown > 0) {
    logWarn(MODULE, 'no studio written; every eligible membership source unreadable', { skippedUnknown })
    return {
      ok: false, status: 500,
      body: { error: 'membership source unreadable for every eligible studio', skipped_unknown: skippedUnknown },
    }
  }

  if (results.length > 0 && studiosOk === 0) {
    logWarn(MODULE, 'every studio failed; not stamping', { studiosFailed })
    return {
      ok: false, status: 500,
      body: {
        error: 'every studio failed',
        studios_failed: studiosFailed,
        skipped_unknown: skippedUnknown,
        skipped_no_source: skippedNoSource,
        studios: results,
      },
    }
  }

  return {
    ok: studiosFailed === 0,
    stamp: true,
    status: 200,
    outcome: { studios_ok: studiosOk, studios_failed: studiosFailed, skipped_unknown: skippedUnknown },
    body: {
      studios_ok: studiosOk,
      studios_failed: studiosFailed,
      skipped_no_source: skippedNoSource,
      skipped_unknown: skippedUnknown,
      studios: results,
    },
  }
})
