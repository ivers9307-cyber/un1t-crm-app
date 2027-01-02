// HANDOVER.1 — notes a coach leaves for the next people on at a studio
// (shift_handovers, mig 948, service role only).
//
// Read and sorted by anybody who works at the studio. Written by somebody on
// that studio's published rota today, or a manager there. Edited and deleted
// only by the person who wrote it, while it is open. Nothing is written while
// viewing as somebody else. A studio or a note that is not theirs is "not found".
import { z } from 'zod'
import { getUserLocationIds, hasRoleAtLocation } from '@/lib/auth'
import { MANAGER_ROLES, uuidLike } from '@/lib/schemas'
import { dayStartMsIn, dayStrIn, getLocationZone } from '@/lib/location-time'
import { isLiveAssignment } from '@/lib/roster'
import { isViewingAs } from '@/lib/my-setup'
import { HANDOVER_EARLIER_DAYS } from '@/lib/handover-earlier'
import { HANDOVER_MAX, HANDOVER_SHOWN_DAYS } from '@shared/shift-handover'

const DAY_MS = 24 * 60 * 60 * 1000
const LIST_MAX = 50
const EARLIER_MAX = 200
const SOMEBODY = 'A colleague'

const Words = z.string().trim().min(1, 'Write the note first.').max(HANDOVER_MAX, `Keep it to ${HANDOVER_MAX} characters.`)
export const AddHandoverSchema = z.object({ location_id: uuidLike, body: Words })
export const EditHandoverSchema = z.object({ body: Words })

const NOT_FOUND = { status: 404, error: 'Not found' }
const VIEWING = { status: 403, error: 'You cannot use this while viewing as somebody else.' }
const NOT_ON = { status: 403, error: 'Only people on today’s rota, or a manager, can leave a note here.' }
const NOT_YOURS = { status: 403, error: 'Only the person who wrote it can change it.' }
const ALREADY_SORTED = { status: 409, error: 'This note has already been marked as sorted.' }

const worksAt = (user, locationId) => getUserLocationIds(user).includes(locationId)

/** On this studio's published rota on that day, or a manager there. */
async function mayWrite(db, user, locationId, day) {
  if (isViewingAs(user)) return false
  if (hasRoleAtLocation(user, locationId, MANAGER_ROLES)) return true
  const { data, error } = await db.from('shift_assignments')
    .select('id, status, shift_blocks!inner ( location_id, block_date, rosters:roster_id ( status ) )')
    .eq('profile_id', user.id)
    .eq('shift_blocks.location_id', locationId)
    .eq('shift_blocks.block_date', day)
  if (error) throw error
  return (data || []).some((a) => isLiveAssignment(a) && a.shift_blocks?.rosters?.status === 'published')
}

/**
 * The open notes at one studio, newest first, and what this person may do there.
 * With `earlier`, also the ones off the list: sorted, or left there 7 days.
 */
export async function listHandovers(db, user, locationId, { earlier = false, nowMs = Date.now() } = {}) {
  if (!worksAt(user, locationId)) return NOT_FOUND
  const zone = await getLocationZone(db, locationId)
  const today = dayStrIn(nowMs, zone)
  const daysAgo = (days) => new Date(nowMs - days * DAY_MS).toISOString()
  const shownFrom = daysAgo(HANDOVER_SHOWN_DAYS)
  const [open, mine, canWrite, past] = await Promise.all([
    db.from('shift_handovers').select('id, body, author_id, created_at, edited_at')
      .eq('location_id', locationId).is('sorted_at', null)
      .gte('created_at', shownFrom)
      .order('created_at', { ascending: false }).order('id').limit(LIST_MAX),
    db.from('shift_handovers').select('id').eq('location_id', locationId).eq('author_id', user.id)
      .gte('created_at', new Date(dayStartMsIn(today, zone)).toISOString()).limit(1),
    mayWrite(db, user, locationId, today),
    earlier
      ? db.from('shift_handovers').select('id, body, author_id, created_at, edited_at, sorted_at, sorted_by')
        .eq('location_id', locationId).gte('created_at', daysAgo(HANDOVER_EARLIER_DAYS))
        .or(`sorted_at.not.is.null,created_at.lt.${shownFrom}`)
        .order('created_at', { ascending: false }).order('id').limit(EARLIER_MAX)
      : { data: [] },
  ])
  if (open.error || mine.error || past.error) throw open.error || mine.error || past.error
  const ids = [...new Set([...(open.data || []), ...(past.data || [])].flatMap((n) => [n.author_id, n.sorted_by]).filter(Boolean))]
  const names = new Map()
  if (ids.length) {
    const { data, error } = await db.from('profiles').select('id, full_name').in('id', ids)
    if (error) throw error
    for (const p of data || []) names.set(p.id, p.full_name)
  }
  const viewing = isViewingAs(user)
  const shown = (n) => ({
    id: n.id, body: n.body, author: names.get(n.author_id) || SOMEBODY,
    mine: !viewing && n.author_id === user.id, created_at: n.created_at, edited: !!n.edited_at,
  })
  return {
    data: {
      notes: (open.data || []).map(shown),
      ...(earlier && {
        earlier: (past.data || []).map((n) => ({
          ...shown(n), sorted_at: n.sorted_at, sorted_by: n.sorted_at ? names.get(n.sorted_by) || SOMEBODY : null,
        })),
      }),
      timezone: zone,
      can_write: canWrite,
      can_sort: !viewing,
      wrote_today: (mine.data || []).length > 0,
    },
  }
}

export async function addHandover(db, user, { location_id: locationId, body }, nowMs = Date.now()) {
  if (!worksAt(user, locationId)) return NOT_FOUND
  if (isViewingAs(user)) return VIEWING
  const zone = await getLocationZone(db, locationId)
  if (!(await mayWrite(db, user, locationId, dayStrIn(nowMs, zone)))) return NOT_ON
  const { data, error } = await db.from('shift_handovers')
    .insert({ location_id: locationId, author_id: user.id, body }).select('id').single()
  if (error) throw error
  return { data: { id: data.id } }
}

/** The note, if it is at a studio this person works at; otherwise the answer to give. */
async function findNote(db, user, id) {
  if (!uuidLike.safeParse(id).success) return NOT_FOUND
  const studios = getUserLocationIds(user)
  if (!studios.length) return NOT_FOUND
  const { data, error } = await db.from('shift_handovers').select('id, location_id, author_id, sorted_at')
    .eq('id', id).in('location_id', studios).maybeSingle()
  if (error) throw error
  if (!data) return NOT_FOUND
  return isViewingAs(user) ? VIEWING : { note: data }
}

async function findMine(db, user, id) {
  const found = await findNote(db, user, id)
  if (found.error) return found
  if (found.note.author_id !== user.id) return NOT_YOURS
  return found.note.sorted_at ? ALREADY_SORTED : found
}

export async function editHandover(db, user, id, { body }, nowMs = Date.now()) {
  const found = await findMine(db, user, id)
  if (found.error) return found
  const { data, error } = await db.from('shift_handovers').update({ body, edited_at: new Date(nowMs).toISOString() })
    .eq('id', id).eq('location_id', found.note.location_id).eq('author_id', user.id).is('sorted_at', null).select('id')
  if (error) throw error
  return data?.length ? { data: { id } } : ALREADY_SORTED
}

export async function deleteHandover(db, user, id) {
  const found = await findMine(db, user, id)
  if (found.error) return found
  const { data, error } = await db.from('shift_handovers').delete()
    .eq('id', id).eq('location_id', found.note.location_id).eq('author_id', user.id).is('sorted_at', null).select('id')
  if (error) throw error
  return data?.length ? { data: { id } } : ALREADY_SORTED
}

/** Two people pressing together: the first one's name stays, and both are told it is done. */
export async function sortHandover(db, user, id, nowMs = Date.now()) {
  const found = await findNote(db, user, id)
  if (found.error) return found
  const { error } = await db.from('shift_handovers').update({ sorted_at: new Date(nowMs).toISOString(), sorted_by: user.id })
    .eq('id', id).eq('location_id', found.note.location_id).is('sorted_at', null)
  if (error) throw error
  return { data: { id } }
}

/** A result from above as the route's answer: [body, init]. */
export const handoverAnswer = (result) => (result.error
  ? [{ success: false, error: result.error }, { status: result.status }]
  : [{ success: true, data: result.data }])
