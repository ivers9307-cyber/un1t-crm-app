// NOTIFCENTRE.1 — a person's own list. Every query names the signed-in person's
// id: there is no way to ask for somebody else's. While viewing as somebody the
// list is not read at all: it is theirs, not the viewer's.
import { getLocationZones } from '@/lib/location-time'
import { isViewingAs } from '@/lib/my-setup'
import { webRouteForNotification } from '@/lib/notification-web-nav'

export const PAGE = 30
const TABLE = 'staff_notifications'
const COLUMNS = 'id, type, title, body, data, location_id, message_id, created_at, read_at'

/** @returns {Promise<number>} 0 while viewing as somebody */
export async function countUnread(db, user) {
  if (isViewingAs(user)) return 0
  const { count, error } = await db.from(TABLE)
    .select('id', { count: 'exact', head: true }).eq('profile_id', user.id).is('read_at', null)
  if (error) throw error
  return count || 0
}

/** Who wrote each message: message id → { name, role }. */
async function sendersOf(db, messageIds) {
  if (!messageIds.length) return new Map()
  const { data: messages, error } = await db.from('staff_messages').select('id, sender_id, sender_role').in('id', messageIds)
  if (error) throw error
  const { data: profiles, error: nameError } = await db.from('profiles').select('id, full_name')
    .in('id', [...new Set((messages || []).map((m) => m.sender_id))])
  if (nameError) throw nameError
  const names = new Map((profiles || []).map((p) => [p.id, p.full_name]))
  return new Map((messages || []).map((m) => [m.id, { name: names.get(m.sender_id) || 'A manager', role: m.sender_role }]))
}

/**
 * A page of the person's notifications, newest first.
 * @returns {Promise<{ items: object[], next: string|null, unread: number, viewing_as: boolean }>}
 */
export async function listMine(db, user, { before = null } = {}) {
  if (isViewingAs(user)) return { items: [], next: null, unread: 0, viewing_as: true }
  let query = db.from(TABLE).select(COLUMNS).eq('profile_id', user.id)
  if (before) query = query.lt('created_at', before)
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, PAGE)
  if (error) throw error
  const rows = (data || []).slice(0, PAGE)
  const [senders, zones, unread] = await Promise.all([
    sendersOf(db, [...new Set(rows.map((r) => r.message_id).filter(Boolean))]),
    getLocationZones(db, rows.map((r) => r.location_id || user.activeLocation?.id)),
    countUnread(db, user),
  ])
  const items = rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body,
    data: r.data || {},
    href: webRouteForNotification({ ...r.data, type: r.type }),
    created_at: r.created_at,
    read: r.read_at !== null,
    from: r.message_id ? senders.get(r.message_id) || null : null,
    zone: zones.get(r.location_id || user.activeLocation?.id) || null,
  }))
  return { items, next: (data || []).length > PAGE ? rows[PAGE - 1].created_at : null, unread, viewing_as: false }
}

/**
 * Mark one (by id, or by the key its push carried) or all as read. Somebody
 * else's id changes nothing and says nothing.
 * @param {{ id?: string, key?: string, up_to?: string }} which  up_to: all of them, as far as the newest one on screen
 */
export async function markRead(db, user, { id, key, up_to: upTo }) {
  if (isViewingAs(user)) return
  let query = db.from(TABLE).update({ read_at: new Date().toISOString() }).eq('profile_id', user.id).is('read_at', null)
  if (id) query = query.eq('id', id)
  else if (key) query = query.eq('dedupe_key', key)
  else query = query.lte('created_at', upTo)
  const { error } = await query
  if (error) throw error
}
