// NOTIFCENTRE.1 — the phone's side of the notification list and of a manager's
// message to staff. The server decides everything: whose list it is, who may
// write and to whom. Pure helpers are tested in notifications-api.test.js.
import { api } from './api'
import { resolveNotificationTap } from './notification-side'

async function ask(path, options, fallback) {
  const res = await api(path, options)
  if (res?.success === true) return res.data
  throw new Error(res?.issues?.[0]?.message || (typeof res?.error === 'string' && res.error) || fallback)
}

const query = (params) => {
  const given = Object.entries(params).filter(([, value]) => value)
  return given.length ? `?${given.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}` : ''
}

/** @returns {Promise<{ items: object[], next: string|null, unread: number, viewing_as: boolean, can_write: boolean }>} */
export const listNotifications = (before) => ask(`/api/me/notifications${query({ before })}`, {}, 'Could not load your notifications.')

/** The unread count, or null when it could not be read (keep the last one). */
export async function unreadCount() {
  const res = await api('/api/me/notifications/count')
  return res?.success === true ? res.data?.count || 0 : null
}

/** One ({ id } or { key }) or all ({ up_to }). Never throws; answers whether it was saved. */
export async function markRead(which) {
  try {
    return (await api('/api/me/notifications/read', { method: 'POST', body: which }))?.success === true
  } catch {
    return false
  }
}

export const writeOptions = (locationId) => ask(`/api/staff-messages/options${query({ location_id: locationId })}`, {}, 'Could not load who works here.')
export const sendMessage = (message) => ask('/api/staff-messages', { method: 'POST', body: message }, 'It may not have been sent. Press again: it will not be sent twice.')
export const listSent = (locationId, before) => ask(`/api/staff-messages${query({ location_id: locationId, before })}`, {}, 'Could not load what was sent.')
export const getSent = (id) => ask(`/api/staff-messages/${encodeURIComponent(id)}`, {}, 'Could not load who it reached.')

// ── Pure helpers ───────────────────────────────────────────────────

/** What the bell and the More row show. */
export const unreadLabel = (count) => (!count ? null : count > 99 ? '99+' : String(count))

/** The screen a row opens, or null: a manager's message is all there already. */
export function pathForItem(item) {
  if (item?.type === 'team_message') return null
  const tap = resolveNotificationTap({ ...item?.data, type: item?.type })
  return tap?.side === 'staff' ? tap.path : null
}
