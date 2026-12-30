// ONBOARD.2 — staff arrival records are kept three years, as the privacy page
// says ("Staff arrivals at a studio: three years"), and then deleted.
//
// An arrival is stored twice: the event the phone, the door or a manager sent
// (staff_attendance_events, by `event_at`) and the stamp on the shift
// (shift_assignments.arrived_at). The event row is deleted. The shift is not:
// only its stamp is cleared, so rotas, hours and pay read as they always did.
//
// Run daily by /api/cron/purge-contact-ip-log as an arm (Vercel allows 100 cron
// jobs a project), with its own heartbeat row, 'purge-staff-arrivals' (mig 936),
// stamped only when both parts were clean. Delete-as-you-go: each pass takes the
// oldest page past the cutoff, so nothing is skipped; MAX_PAGES bounds a run.
import { logError, logInfo } from '@/lib/log'

export const ARRIVAL_RETENTION_YEARS = 3
export const PURGE_PAGE_SIZE = 500
const MAX_PAGES = 20

/** ISO cutoff, in calendar years: a leap year must not take a day off three years. */
export function arrivalsCutoff(nowMs = Date.now()) {
  const d = new Date(nowMs)
  d.setUTCFullYear(d.getUTCFullYear() - ARRIVAL_RETENTION_YEARS)
  return d.toISOString()
}

async function purge(db, { table, column, act, cutoff }) {
  let done = 0
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await db.from(table).select('id').lt(column, cutoff)
      .order(column, { ascending: true }).order('id').range(0, PURGE_PAGE_SIZE - 1)
    if (error) return { error, done }
    const ids = (data || []).map((r) => r.id)
    if (ids.length === 0) break
    // The cutoff rides on the write too; `.select` counts rows changed, and a
    // page that changed nothing ends the run instead of repeating it.
    const { data: gone, error: writeError } = await act(db.from(table)).lt(column, cutoff).in('id', ids).select('id')
    if (writeError) return { error: writeError, done }
    done += (gone || []).length
    if (!gone?.length || ids.length < PURGE_PAGE_SIZE) break
  }
  return { error: null, done }
}

/** @returns {Promise<{ ok: boolean, outcome: { cutoff: string, deleted: number, cleared: number } }>} */
export async function purgeStaffArrivals(db) {
  const cutoff = arrivalsCutoff()
  const events = await purge(db, { table: 'staff_attendance_events', column: 'event_at', cutoff, act: (q) => q.delete() })
  const stamps = await purge(db, {
    table: 'shift_assignments', column: 'arrived_at', cutoff, act: (q) => q.update({ arrived_at: null, arrival_source: null }),
  })
  const outcome = { cutoff, deleted: events.done, cleared: stamps.done }
  const error = events.error || stamps.error
  if (error) logError('cron.purge-staff-arrivals', 'purge failed; not stamping', { err: error.message, ...outcome })
  else logInfo('cron.purge-staff-arrivals', 'run complete', outcome)
  return { ok: !error, outcome }
}
