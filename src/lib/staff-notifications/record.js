// NOTIFCENTRE.1 — keeps an automatic push in the list of each person it was
// for. Called by sendPush alone, so every push is covered and a new one cannot
// be forgotten. It never throws and never stops a push: a list that misses a
// row is a nuisance, a push that never rang is worse.
import { createHash } from 'node:crypto'
import { logError } from '../log.js'
import { wordsFor } from './words.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const asUuid = (v) => (typeof v === 'string' && UUID.test(v) ? v : null)

/**
 * One key per push per day: a retry, and a second message in the same chat that
 * day, land on the row already there. Made from the KEPT words, so no customer's
 * words are in it, not even hashed.
 */
export function dedupeKey(kept, day) {
  const data = Object.keys(kept.data).sort().map((k) => `${k}=${kept.data[k]}`).join('&')
  return createHash('sha256').update([day, kept.type ?? '', data, kept.title, kept.body].join('\n')).digest('hex').slice(0, 40)
}

/**
 * @param {object} db  service-role client
 * @param {string[]} profileIds  people allowed this type of notification
 * @param {object} payload  sendPush's payload
 * @param {{ locationId?: string|null, nowMs?: number }} [opts]
 * @returns {Promise<string|null>} the key each phone sends back when the push is tapped, or null when nothing was kept
 */
export async function recordNotifications(db, profileIds, payload, { locationId = null, nowMs = Date.now() } = {}) {
  if (!profileIds?.length) return null
  try {
    const kept = wordsFor(payload)
    const now = new Date(nowMs).toISOString()
    const dedupe_key = dedupeKey(kept, now.slice(0, 10))
    const row = {
      location_id: asUuid(locationId) || asUuid(kept.data.location_id),
      type: kept.type, title: kept.title, body: kept.body, data: kept.data,
      dedupe_key, created_at: now, read_at: null,
    }
    const { error } = await db.from('staff_notifications').upsert(
      [...new Set(profileIds)].map((profile_id) => ({ profile_id, ...row })),
      { onConflict: 'profile_id,dedupe_key' },
    )
    if (error) throw error
    return dedupe_key
  } catch (err) {
    logError('staff-notifications', 'push not kept in the list; the push itself still goes', {
      type: payload?.data?.type ?? null, people: profileIds.length, err: err?.message || String(err),
    })
    return null
  }
}
