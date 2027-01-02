// NOTIFCENTRE.1 — staff notifications and messages, and handover notes
// (HANDOVER.1), are kept 90 days, as the privacy page says, then deleted. A daily arm of /api/cron/purge-contact-ip-log
// with its own heartbeat row, 'purge-staff-notifications' (mig 945), stamped
// only when every part was clean. Oldest first; MAX_PAGES bounds a run.
import { logError, logInfo } from '@/lib/log'
import { KEPT_DAYS } from '@shared/staff-notifications'

const PAGE_SIZE = 500
const MAX_PAGES = 20

async function purge(db, table, cutoff) {
  let done = 0
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await db.from(table).select('id').lt('created_at', cutoff)
      .order('created_at').order('id').range(0, PAGE_SIZE - 1)
    if (error) return { error, done }
    const ids = (data || []).map((r) => r.id)
    if (!ids.length) break
    const { data: gone, error: deleteError } = await db.from(table).delete().lt('created_at', cutoff).in('id', ids).select('id')
    if (deleteError) return { error: deleteError, done }
    done += gone?.length || 0
    if (!gone?.length || ids.length < PAGE_SIZE) break
  }
  return { error: null, done }
}

/** @returns {Promise<{ ok: boolean, outcome: { cutoff: string, notifications: number, messages: number, handovers: number } }>} */
export async function purgeStaffNotifications(db, nowMs = Date.now()) {
  const cutoff = new Date(nowMs - KEPT_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const notifications = await purge(db, 'staff_notifications', cutoff)
  const messages = await purge(db, 'staff_messages', cutoff)
  const handovers = await purge(db, 'shift_handovers', cutoff)
  const outcome = { cutoff, notifications: notifications.done, messages: messages.done, handovers: handovers.done }
  const error = notifications.error || messages.error || handovers.error
  if (error) logError('cron.purge-staff-notifications', 'purge failed; not stamping', { err: error.message, ...outcome })
  else logInfo('cron.purge-staff-notifications', 'run complete', outcome)
  return { ok: !error, outcome }
}
