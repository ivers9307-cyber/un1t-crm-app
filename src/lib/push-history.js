/**
 * PUSH-HISTORY.1 — the history of pushes a staff member was sent
 * (public.push_notification_log, mig 915).
 *
 * A push that was missed used to be gone: nothing kept what it said. sendPush
 * now writes one row per PERSON per push that Expo accepted for at least one
 * of their devices, and the phone's Notifications screen lists the signed-in
 * person's own rows for the last PUSH_HISTORY_DAYS days
 * (GET /api/mobile/notifications).
 *
 * The rules, in one place:
 *   - WHO WRITES: recordPushHistory, called by sendPush only, after Expo has
 *     answered. Nothing else inserts into the table
 *     (tests/push-history-guard.test.js).
 *   - THE WRITE NEVER TOUCHES THE SEND: it runs after the send, it cannot
 *     throw, and sendPush returns the same counts whether it worked or not. A
 *     failed write is logged once, with no title, body or data in the log.
 *   - A push with no title is not written: there would be nothing to show.
 *   - WHO READS: only the person a row was sent to, through the route above.
 *     A row holds what the phone showed, which can be a customer's name or
 *     the start of a message.
 *   - HOW LONG: PUSH_HISTORY_DAYS. /api/cron/purge-push-notification-log
 *     deletes older rows, and the read route asks for none, so a late purge
 *     shows nobody an older push.
 *
 * No `// @ts-check` here yet: the table is newer than the schema snapshot the
 * database types are generated from. Add it once the snapshot holds mig 915.
 */

import { logError } from './log'

export const PUSH_HISTORY_TABLE = 'push_notification_log'

/** How long a sent push stays in a person's history. */
export const PUSH_HISTORY_DAYS = 30

/** ISO cutoff: a push sent before this is past retention. */
export function pushHistoryCutoff(nowMs = Date.now()) {
  return new Date(nowMs - PUSH_HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * The rows one push adds: one per person, whatever number of devices they
 * hold. Pure. An empty list when the push has no title or nobody received it.
 *
 * @param {Iterable<string>} profileIds  people with at least one ok ticket
 * @param {object} payload               sendPush's payload
 * @param {string|null} [locationId]     the studio the push belonged to
 * @returns {object[]}
 */
export function pushHistoryRows(profileIds, payload, locationId = null) {
  const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
  if (!title) return []
  const body = typeof payload.body === 'string' && payload.body.trim() ? payload.body : null
  const category = typeof payload.category === 'string' && payload.category ? payload.category : null
  const data = isPlainObject(payload.data) ? payload.data : {}
  const people = [...new Set([...(profileIds || [])].filter(id => typeof id === 'string' && id))]
  return people.map(profile_id => ({
    profile_id,
    location_id: locationId ?? null,
    category,
    title,
    body,
    data,
  }))
}

/**
 * Write the history rows for one sent push: ONE insert for every recipient.
 * Best-effort and never throws. A write that fails (an `{ error }` answer or
 * a throw) is logged once and the push is simply missing from the history.
 *
 * @param {object} db                    service-role supabase client
 * @param {Iterable<string>} profileIds  people with at least one ok ticket
 * @param {object} payload               sendPush's payload
 * @param {{ locationId?: string|null }} [opts]
 * @returns {Promise<void>}
 */
export async function recordPushHistory(db, profileIds, payload, opts = {}) {
  let recipients = 0
  try {
    const rows = pushHistoryRows(profileIds, payload, opts.locationId ?? null)
    recipients = rows.length
    if (!recipients) return
    // A builder is a thenable that RESOLVES with { error }: it has to be
    // awaited and its error read, or a refused write passes for a clean one.
    const { error } = await db.from(PUSH_HISTORY_TABLE).insert(rows)
    if (error) historyWriteFailed(recipients, payload, opts, error)
  } catch (err) {
    historyWriteFailed(recipients, payload, opts, err)
  }
}

// Counts, the push type and the category only: the title and body can name a
// customer and never go to the log.
function historyWriteFailed(recipients, payload, opts, err) {
  try {
    logError('push', 'notification history write failed; the send is unaffected', {
      recipients,
      type: payload?.data?.type ?? null,
      category: payload?.category ?? null,
      locationId: opts?.locationId ?? null,
      err,
    })
  } catch { /* the log itself must not reach the sender */ }
}
