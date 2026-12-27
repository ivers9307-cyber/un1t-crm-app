// SWEEPER for class_booking_requests (QSTASH.7). Push delivery is the fast
// path: the enqueue sites publish { id } to QStash, which POSTs
// /api/webhooks/qstash/class-bookings — both consumers claim through the same
// CAS in src/lib/class-booking-queue.js, so they race safely. This cron
// remains the delivery guarantee: it re-queues rows orphaned in 'processing'
// by a dead run (CRON-ONLY reaper), claims + processes anything QStash missed
// (publish skipped/failed, retries exhausted), and stamps the heartbeat
// (through defineCron, which owns the secret check and the error boundary).
// Bounded batch per run.
import { defineCron } from '@/lib/define-cron'
import { claimAndProcessBookingJob, MAX_ATTEMPTS } from '@/lib/class-booking-queue'
import { routeToReview } from '@/lib/class-booking-processor'
import { logWarn, logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const STALE_MS = 10 * 60_000 // a row 'processing' longer than this lost its run (maxDuration is 5m)
// FLOWACK.1 review — a row this young belongs to its push. The WhatsApp Flow
// webhook acknowledges the customer and only then publishes the row to QStash;
// a sweep that claimed it in between could send a fast outcome ("the team is
// confirming") ahead of "we're checking that class". A row whose push never came
// is swept on a later tick (one minute late at worst, never lost).
const FRESH_ROW_GRACE_MS = 30_000

export const GET = defineCron({ heartbeat: 'process-class-bookings' }, async ({ db }) => {
  const stats = { reaped: 0, reap_carded: 0, processed: 0, booked: 0, review: 0, failed: 0, reap_failed: 0 }
  // Reaper: rows stuck in 'processing' (a prior run died mid-flight) would
  // otherwise be lost forever — the member may already be booked in Glofox.
  // Re-queue under the attempt cap; past it, flag for staff.
  const staleBefore = new Date(Date.now() - STALE_MS).toISOString()
  // CRONREADERR.1 — both reaper writes RESOLVE with { error } (a supabase
  // builder never throws), so the try/catch alone never saw a failure. Attempt
  // both, then judge: a failure leaves stuck rows for the next tick, is this
  // tick's own fault, and withholds the stamp (mig 644's 120 + 240 absorbs one
  // missed tick; a reaper broken on every tick pages). The queue still runs.
  try {
    const { data: requeued, error: requeueErr } = await db.from('class_booking_requests').update({ status: 'queued' })
      .eq('status', 'processing').lt('updated_at', staleBefore).lt('attempts', MAX_ATTEMPTS).select('id')
    if (requeueErr) {
      stats.reap_failed = 1
      logError('process-class-bookings', 'reaper requeue failed; stuck rows wait for the next tick', { err: requeueErr })
    } else {
      stats.reaped = (requeued || []).length
    }
    const { data: flagged, error: reviewErr } = await db.from('class_booking_requests').update({ status: 'needs_review', last_error: 'max_attempts_stuck_processing' })
      .eq('status', 'processing').lt('updated_at', staleBefore).gte('attempts', MAX_ATTEMPTS).select('*')
    if (reviewErr) {
      stats.reap_failed = 1
      logError('process-class-bookings', 'reaper needs_review flag failed; stuck rows wait for the next tick', { err: reviewErr })
    }
    // REGISTRYREAD.1a — a bare needs_review is on no screen: file the staff
    // card for every row the guarded flip above just matched (reused if the
    // row already names a pending one). routeToReview falls back to 'failed'
    // with review_unavailable:* when no card can be filed. One row's failure
    // never stops the others, and none of it withholds the heartbeat: the
    // row is already out of 'processing', so a next tick cannot retry it.
    for (const row of flagged || []) {
      try {
        // UN1TWRITE.22 — a row the un1t.online processor owns (it stamps
        // un1t_steps first) is carded for the un1t.online executor.
        const review = await routeToReview(db, row, 'max_attempts_stuck_processing', ...(row.un1t_steps ? [{ provider: 'un1t_online' }] : []))
        if (review?.outcome === 'needs_review') stats.reap_carded++
        else logError('process-class-bookings', 'stuck row flagged but no staff card could be filed', { requestId: row.id, detail: review?.detail })
      } catch (e) {
        logError('process-class-bookings', 'stuck row flagged but filing the staff card threw', { requestId: row.id, err: e })
      }
    }
  } catch (e) {
    stats.reap_failed = 1
    logError('process-class-bookings', 'reaper threw', { err: e })
  }

  const { data: rows, error: rowsErr } = await db.from('class_booking_requests')
    .select('*').eq('status', 'queued').lt('created_at', new Date(Date.now() - FRESH_ROW_GRACE_MS).toISOString())
    .order('created_at', { ascending: true }).limit(25)
  if (rowsErr) {
    // A failed read is not "queue empty". Nothing is claimed; the rows stay
    // queued for the next tick and for the QStash worker.
    logError('process-class-bookings', 'queue read failed; nothing claimed, heartbeat not stamped', { err: rowsErr })
    return { ok: false, body: { error: 'Could not read the booking queue', ...stats } }
  }
  for (const row of rows || []) {
    // Shared claim CAS + process + throw-path bookkeeping (QSTASH.7 —
    // src/lib/class-booking-queue.js, also run by the QStash worker).
    const res = await claimAndProcessBookingJob(db, row)
    if (res.status === 'skipped') continue // lost the race
    stats.processed++
    if (res.status === 'failed') {
      stats.failed++
      logWarn('process-class-bookings', `row ${row.id} threw`, { err: res.error })
    } else if (res.outcome === 'booked') stats.booked++
    else if (res.outcome === 'needs_review') stats.review++
    else stats.failed++
  }
  // A failed reaper write is this tick's own fault: still a success answer,
  // but the heartbeat is withheld (stamp: false).
  return { body: stats, outcome: stats, stamp: stats.reap_failed === 0 }
})
