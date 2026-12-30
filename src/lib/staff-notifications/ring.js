// NOTIFCENTRE.1 — ringing the phones for a manager's message.
//
// Each person's row is claimed ('waiting' to 'sending') before their phone is
// asked, so the send and the five-minute arm can never ring one phone twice.
// A claim nobody finished is given up as 'failed', never rung again: the
// message is in the person's list either way.
import { sendPush } from '@/lib/push'
import { zoneOfLocation } from '@/lib/location-time'
import { inStaffPushHours } from '@/lib/staff-push-hours'
import { logError } from '@/lib/log'

const TABLE = 'staff_notifications'
const COLUMNS = 'id, profile_id, location_id, message_id, title, body, dedupe_key'
const AT_ONCE = 5
const MAX_PER_TICK = 200
const GIVE_UP_AFTER_MS = 30 * 60_000

/** What became of one person's ring, from sendPush's counts for that person alone. */
export function ringOutcome(result) {
  if (result?.sent > 0) return 'sent'
  if (!result || result.failed > 0 || result.read_failed) return 'failed'
  return result.skipped > 0 ? 'off' : 'no_phone'
}

/** @returns {Promise<{ rang: number, ok: boolean }>} */
async function ringRows(db, rows) {
  let rang = 0
  let ok = true
  const ringOne = async (row) => {
    const { data: claimed, error } = await db.from(TABLE).update({ push_state: 'sending' })
      .eq('id', row.id).eq('push_state', 'waiting').select('id')
    if (error) throw error
    if (!claimed?.length) return
    let state = 'failed'
    try {
      state = ringOutcome(await sendPush([row.profile_id], {
        title: row.title,
        body: row.body,
        data: { type: 'team_message', message_id: row.message_id, list_key: row.dedupe_key },
      }, { locationId: row.location_id, record: false }))
    } catch (err) {
      logError('staff-message', 'push threw', { messageId: row.message_id, err: err?.message })
    }
    if (state === 'sent') rang += 1
    const { error: saveError } = await db.from(TABLE).update({ push_state: state }).eq('id', row.id)
    if (saveError) throw saveError
  }
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    const results = await Promise.allSettled(rows.slice(i, i + AT_ONCE).map(ringOne))
    for (const r of results) {
      if (r.status === 'fulfilled') continue
      ok = false
      logError('staff-message', 'ring not recorded', { err: r.reason?.message || String(r.reason) })
    }
  }
  return { rang, ok }
}

/** Ring everyone still waiting for one message. Never throws: the arm finishes what this could not. */
export async function ringMessage(db, messageId) {
  const { data, error } = await db.from(TABLE).select(COLUMNS).eq('message_id', messageId).eq('push_state', 'waiting').order('id')
  if (error) {
    logError('staff-message', 'recipients unreadable; the next tick rings them', { messageId, err: error })
    return
  }
  await ringRows(db, data || [])
}

/**
 * The arm of send-push-reminders: messages whose time to ring has come, only
 * inside 07:00 to 22:00 at their studio.
 * @returns {Promise<{ ok: boolean, outcome: { due: number, rang: number, gave_up: number } }>}
 */
export async function runStaffMessageRing(db, { nowMs = Date.now(), locations = [] } = {}) {
  const now = new Date(nowMs).toISOString()
  const { data: lost, error: lostError } = await db.from(TABLE).update({ push_state: 'failed' })
    .eq('push_state', 'sending').lt('ring_at', new Date(nowMs - GIVE_UP_AFTER_MS).toISOString()).select('id')
  if (lostError) throw lostError
  const open = locations.filter((l) => inStaffPushHours(nowMs, zoneOfLocation(l))).map((l) => l.id)
  let rows = []
  if (open.length) {
    const { data, error } = await db.from(TABLE).select(COLUMNS).eq('push_state', 'waiting').lte('ring_at', now)
      .in('location_id', open).order('ring_at').order('id').range(0, MAX_PER_TICK - 1)
    if (error) throw error
    rows = data || []
  }
  const { rang, ok } = await ringRows(db, rows)
  return { ok, outcome: { due: rows.length, rang, gave_up: lost?.length || 0 } }
}
