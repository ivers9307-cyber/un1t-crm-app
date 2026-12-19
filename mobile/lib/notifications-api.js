// PUSH-HISTORY.1 — the phone's Notifications screen reads the pushes the
// signed-in person was sent in the last 30 days through the session route
// GET /api/mobile/notifications, via api(), so the Bearer and
// x-impersonate-target headers cannot drift.
//
// The route answers the caller's OWN rows only. Nothing here names a person
// or a studio, because the route takes neither.
//
// The grouping and wording of the rows is notification-history.js; both are
// tested (there is no RN component test runner).
import { api } from './api'

function failure(res, fallback) {
  const error = new Error((typeof res?.error === 'string' && res.error) || fallback)
  if (res?.status !== undefined) error.status = res.status
  if (res?.transport) error.transport = true
  return error
}

/**
 * One page of the person's push history, newest first. Throws when it could
 * not be read.
 *
 * @param {{ before?: string | null, limit?: number }} [options]
 *   `before`: the `nextBefore` of the page above (omit for the newest page).
 * @returns {Promise<{ notifications: Array<{ id: string, category: string | null, title: string, body: string | null, data: object, created_at: string }>, nextBefore: string | null }>}
 */
export async function listNotifications({ before, limit } = {}) {
  const query = []
  // Encoded: the instant ends in "+00:00", and a bare "+" in a query string
  // arrives as a space.
  if (typeof before === 'string' && before) query.push(`before=${encodeURIComponent(before)}`)
  if (Number.isInteger(limit) && limit > 0) query.push(`limit=${limit}`)
  const res = await api(`/api/mobile/notifications${query.length ? `?${query.join('&')}` : ''}`)
  if (res?.success !== true) throw failure(res, 'Could not load notifications')
  const notifications = Array.isArray(res.data?.notifications) ? res.data.notifications : []
  const next = res.data?.next_before
  return { notifications, nextBefore: typeof next === 'string' && next ? next : null }
}
