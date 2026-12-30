// NOTIFCENTRE.1 — a message from a manager or owner to their staff.
//
// Who may send: a master, or somebody whose role AT THE CHOSEN STUDIO is owner
// or manager (never the role at the studio they happen to have open). To whom:
// one person or everyone who works there, people only. A studio or a person
// that is not theirs answers "not found". Never while viewing as somebody.
import { userAtLocation, hasRoleAtLocation } from '@/lib/auth'
import { ADMIN_ROLES } from '@/lib/schemas'
import { getLocationZone, dayStrIn, addDaysISO, dayStartMsIn, zonedWallClockToInstant } from '@/lib/location-time'
import { inStaffPushHours, STAFF_PUSH_FROM } from '@/lib/staff-push-hours'
import { readPushAllowedIds } from '@/lib/push'
import { isViewingAs } from '@/lib/my-setup'
import { selectAll } from '@/lib/select-all'
import { EVERYONE_PER_DAY, ONE_PER_DAY } from '@shared/staff-notifications'
import { ringMessage } from './ring'

const PAGE = 20

/** The studios this person may write to, for the picker. */
export const studiosToWriteTo = (user) => (isViewingAs(user) ? [] : (user?.locations || [])
  .filter((l) => l.active !== false && hasRoleAtLocation(user, l.id, ADMIN_ROLES)).map((l) => ({ id: l.id, name: l.name })))

/** The studio a screen starts on: the one asked for, else the active one, else the first they may write to. */
export function studioAsked(user, locationId) {
  if (locationId) return locationId
  const mine = studiosToWriteTo(user)
  return (mine.find((s) => s.id === user.activeLocation?.id) || mine[0])?.id || null
}

/** null when they may; otherwise the answer to give. */
export function sendRefusal(user, locationId) {
  if (isViewingAs(user)) return { status: 403, error: 'You cannot use this while viewing as somebody else.' }
  if (!userAtLocation(user, locationId)) return { status: 404, error: 'Not found' }
  if (!hasRoleAtLocation(user, locationId, ADMIN_ROLES)) return { status: 403, error: 'Only managers and owners can send messages to staff.' }
  return null
}

/** The next moment phones may ring at a studio: now, or 07:00. */
export function ringTime(nowMs, zone) {
  if (inStaffPushHours(nowMs, zone)) return nowMs
  const today = dayStrIn(new Date(nowMs), zone)
  const at = (day) => new Date(zonedWallClockToInstant(day, STAFF_PUSH_FROM, zone)).getTime()
  return at(today) > nowMs ? at(today) : at(addDaysISO(today, 1))
}

/**
 * Who works at the studio, apart from the sender, and whether a phone would ring.
 * @returns {Promise<Array<{ id: string, name: string, phone: 'yes'|'no_phone'|'off' }>>}
 */
export async function recipientsAt(db, locationId, senderId) {
  const { data: links, error } = await db.from('profile_locations')
    .select('profile_id, profiles!inner(id, full_name, active, deleted_at, is_service_account)').eq('location_id', locationId)
  if (error) throw error
  const people = (links || []).map((l) => l.profiles)
    .filter((p) => p && p.active === true && !p.deleted_at && p.is_service_account !== true && p.id !== senderId)
  const ids = people.map((p) => p.id)
  if (!ids.length) return []
  const [allowed, devices] = await Promise.all([
    readPushAllowedIds(db, ids, undefined, { locationId }),
    db.from('device_tokens').select('user_id').not('expo_push_token', 'is', null).in('user_id', ids),
  ])
  if (allowed.error || devices.error) throw allowed.error || devices.error
  const withPhone = new Set((devices.data || []).map((d) => d.user_id))
  return people.map((p) => ({
    id: p.id,
    name: p.full_name || 'No name yet',
    phone: !allowed.allowed.has(p.id) ? 'off' : withPhone.has(p.id) ? 'yes' : 'no_phone',
  })).sort((a, b) => a.name.localeCompare(b.name))
}

/** What the write screen needs for one studio. */
export async function writeOptions(db, user, locationId, nowMs = Date.now()) {
  const [recipients, zone] = await Promise.all([recipientsAt(db, locationId, user.id), getLocationZone(db, locationId)])
  return { location_id: locationId, studios: studiosToWriteTo(user), recipients, rings_now: inStaffPushHours(nowMs, zone) }
}

const REFUSED = {
  everyone_limit: { status: 429, error: `This studio has sent ${EVERYONE_PER_DAY} messages to everyone today. Try again tomorrow.` },
  one_limit: { status: 429, error: `You have sent ${ONE_PER_DAY} messages today. Try again tomorrow.` },
  nobody: { status: 409, error: 'Nobody else works at this studio yet.' },
}

/**
 * Put the message in each person's list, and ring their phones if it is daytime.
 * The caller has asked sendRefusal first.
 * @returns {Promise<{ message: object } | { status: number, error: string }>}
 */
export async function sendMessage(db, user, input, nowMs = Date.now()) {
  const { location_id: locationId, audience } = input
  const [recipients, zone] = await Promise.all([recipientsAt(db, locationId, user.id), getLocationZone(db, locationId)])
  const chosen = audience === 'everyone' ? recipients : recipients.filter((r) => r.id === input.profile_id)
  if (audience === 'one' && !chosen.length) return { status: 404, error: 'That person does not work at this studio.' }

  const { data, error } = await db.rpc('create_staff_message', {
    p_location_id: locationId,
    p_sender_id: user.id,
    p_sender_role: user.profileRole === 'master' ? 'master' : user.rolesByLocation[locationId],
    p_audience: audience,
    p_profile_ids: chosen.map((r) => r.id),
    p_title: input.title,
    p_body: input.body,
    p_client_key: input.client_key,
    p_day_start: new Date(dayStartMsIn(dayStrIn(new Date(nowMs), zone), zone)).toISOString(),
    p_ring_at: new Date(ringTime(nowMs, zone)).toISOString(),
    p_day_limit: audience === 'everyone' ? EVERYONE_PER_DAY : ONE_PER_DAY,
  })
  if (error) throw error
  if (data?.refused) return REFUSED[data.refused]
  // The five-minute arm rings whatever this leaves waiting.
  if (inStaffPushHours(nowMs, zone)) await ringMessage(db, data.id)
  return { message: await getSent(db, user, data.id) }
}

/** Owners and masters see everything sent at their studio; a manager, their own. */
const seesAllAt = (user, locationId) => hasRoleAtLocation(user, locationId, ['owner'])

const COLUMNS = 'id, location_id, sender_id, audience, title, body, created_at'

async function withPeople(db, user, messages) {
  if (!messages.length) return []
  const ids = messages.map((m) => m.id)
  const rows = await selectAll((from, to) => db.from('staff_notifications')
    .select('id, message_id, profile_id, push_state').in('message_id', ids).order('id').range(from, to))
  const { data: profiles, error } = await db.from('profiles').select('id, full_name')
    .in('id', [...new Set([...rows.map((r) => r.profile_id), ...messages.map((m) => m.sender_id)])])
  if (error) throw error
  const names = new Map((profiles || []).map((p) => [p.id, p.full_name]))
  const zone = await getLocationZone(db, messages[0].location_id)
  const studio = (user.locations || []).find((l) => l.id === messages[0].location_id)?.name || ''
  return messages.map((m) => ({
    id: m.id,
    title: m.title,
    body: m.body,
    audience: m.audience,
    created_at: m.created_at,
    zone,
    studio,
    from: m.sender_id === user.id ? 'You' : names.get(m.sender_id) || 'A manager',
    people: rows.filter((r) => r.message_id === m.id)
      .map((r) => ({ name: names.get(r.profile_id) || 'No name yet', state: r.push_state }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }))
}

/** Messages sent at a studio, newest first. The caller has asked sendRefusal first. */
export async function listSent(db, user, locationId, { before = null } = {}) {
  let query = db.from('staff_messages').select(COLUMNS).eq('location_id', locationId)
  if (!seesAllAt(user, locationId)) query = query.eq('sender_id', user.id)
  if (before) query = query.lt('created_at', before)
  const { data, error } = await query.order('created_at', { ascending: false }).range(0, PAGE)
  if (error) throw error
  const rows = (data || []).slice(0, PAGE)
  return { items: await withPeople(db, user, rows), next: (data || []).length > PAGE ? rows[PAGE - 1].created_at : null }
}

/** One sent message, or null when it is not theirs to see. */
export async function getSent(db, user, id) {
  const { data, error } = await db.from('staff_messages').select(COLUMNS).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data || sendRefusal(user, data.location_id)) return null
  if (data.sender_id !== user.id && !seesAllAt(user, data.location_id)) return null
  return (await withPeople(db, user, [data]))[0]
}
