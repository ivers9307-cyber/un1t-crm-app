// STAFFARCH.1 — people who no longer work at a studio (mig 934).
//
// A profile_locations row is ACCESS, so "archived" is a row in
// staff_studio_archive, never a flag on the link. archive_staff_at_studio and
// restore_staff_at_studio change the database in one transaction; this module
// does what SQL cannot (doors, login), judges the caller, and lists the archive.
//
// Leaving cuts CRM access at once, even when the door system does not answer.
// The archived link then still says unifi_door_access: true, which means "their
// doors may still be on", until closeDoorsAfterLeaving has turned them off.
//
// Someone deactivated (profiles.active = false) keeps their links, so each of
// those studios is listed as archived too, and a link that still says
// unifi_door_access: true means the same there: their doors may still be on.
import { ADMIN_ROLES } from '@/lib/schemas'
import { hasRoleAtLocation } from '@/lib/role-at-location'
import { getUserLocationIds } from '@/lib/auth'
import { canEditStaffMember } from '@/lib/staff-access'
import { excludeNonPeople, isTombstone, isServiceAccount } from '@/lib/staff-tombstone'
import { getUnifiConfig, revokeUnifiUserPolicies } from '@/lib/unifi-access'
import { readActiveConnections } from '@/lib/connection-registry'
import { logError } from '@/lib/log'

/** The studios whose archive the caller may see: owner or manager there. */
export function archiveStudioIds(user) {
  return getUserLocationIds(user).filter((id) => hasRoleAtLocation(user, id, ADMIN_ROLES))
}

/**
 * May the caller archive or restore this person at this studio? The rule of the
 * staff form (a master; an owner, never on themselves, another owner or a
 * master), judged at THIS studio. `roleThere` is the person's role at it.
 */
export function canArchiveStaffAt(user, { id, role }, locationId, roleThere) {
  if (!user || !id || !locationId || user.id === id) return false
  if (user.isMaster) return true
  if (roleThere === 'owner' || !hasRoleAtLocation(user, locationId, ['owner'])) return false
  return canEditStaffMember(user, { id, role, locationIds: [locationId] })
}

export const DOORS_OPEN_WARNING = 'The door system did not answer, so their doors may still be on. Try again from the Archived tab in Team members.'
export const DOORS_UNREAD = 'We could not check whether their old doors are still on, so nothing was changed. Try again.'
export const NOT_RECORDED = 'Their doors are on and we could not save a record of that, so they were not removed. Try again.'

/** Does this link say its UniFi user may still open doors? */
export function doorsMayBeOn(link) {
  return link?.unifi_door_access === true && !!link.unifi_user_id
}

/**
 * Turn off the doors of someone whose account is already closed, studio by
 * studio, and record each one that UniFi confirmed (ONBOARD.2). A door that did
 * not go off keeps its flag on the link: that is the record the Archived tab
 * shows and retries. Never throws, for the reason below.
 * @param {object[]} links  profile_locations rows with `locations(*)` joined
 * @returns {Promise<{ links: object[], openAt: { id: string, name: string }[] }>}
 *   the links as they now stand, and the studios whose doors may still be on
 */
export async function closeDoorsOfInactive({ db, id, links }) {
  const out = []
  const openAt = []
  for (const link of links || []) {
    if (!link.unifi_door_access) { out.push(link); continue }
    if (doorsMayBeOn(link) && !(await doorsTurnedOff(db, link, id))) {
      openAt.push({ id: link.location_id, name: link.locations?.name || 'one studio' })
      out.push(link)
      continue
    }
    const { error } = await db.from('profile_locations').update({ unifi_door_access: false })
      .eq('profile_id', id).eq('location_id', link.location_id)
    // The doors are off; the list goes on saying they may not be, and a retry is harmless.
    if (error) logError('staff-archive', 'doors are off but that could not be recorded', { profileId: id, locationId: link.location_id, err: error })
    out.push({ ...link, unifi_door_access: false })
  }
  return { links: out, openAt }
}

async function doorsTurnedOff(db, link, id) {
  try {
    if (!link.locations) throw new Error('the studio could not be read')
    const cfg = await getUnifiConfig(db, link.locations)
    if (cfg.configured) {
      await revokeUnifiUserPolicies(cfg, link.unifi_user_id)
      return true
    }
    // A studio with no door system has nothing to turn off. Settings that could
    // not be read look the same, and there the doors may be on.
    const { error } = await readActiveConnections(db, link.location_id, ['unifi'])
    if (error) throw error
    return true
  } catch (err) {
    logError('staff-archive', 'could not turn off the doors of someone whose account is closed', { profileId: id, locationId: link.location_id, err })
    return false
  }
}

/** What to tell the person who closed the account, or null. */
export function doorsOpenWarning(openAt) {
  if (!openAt?.length) return null
  return `Their access to the CRM and the app has ended, but the door system at ${openAt.map((s) => s.name).join(' and ')} did not confirm, so their doors may still be on. Try again, or use "Turn off doors" on the Archived tab in Team members.`
}

/**
 * Turn off the doors of someone already archived at a studio, and record it.
 * Someone deactivated has no archive row: their own link holds the record, and
 * is used only while their account is closed.
 * Safe to call again: that is the retry. Never throws, because their access is
 * already gone and an open door must be reported, not hidden behind an error.
 * @returns {Promise<{ open: boolean }>}
 */
export async function closeDoorsAfterLeaving({ db, id, locationId }) {
  try {
    const { data: row, error } = await db.from('staff_studio_archive').select('link, locations(id, name, settings)')
      .eq('profile_id', id).eq('location_id', locationId).maybeSingle()
    if (error) throw error
    if (!row) return await closeDoorsOnInactiveLink({ db, id, locationId })
    if (!doorsMayBeOn(row.link)) return { open: false }
    const cfg = await getUnifiConfig(db, row.locations)
    if (!cfg.configured) return { open: true }
    await revokeUnifiUserPolicies(cfg, row.link.unifi_user_id)
    const { error: saveError } = await db.from('staff_studio_archive')
      .update({ link: { ...row.link, unifi_door_access: false } })
      .eq('profile_id', id).eq('location_id', locationId)
    // The doors are off; the list goes on saying they may not be, and a retry is harmless.
    if (saveError) logError('staff-archive', 'doors are off but that could not be recorded', { profileId: id, locationId, err: saveError })
    return { open: false }
  } catch (err) {
    logError('staff-archive', 'could not turn off the doors of someone who left', { profileId: id, locationId, err })
    return { open: true }
  }
}

async function closeDoorsOnInactiveLink({ db, id, locationId }) {
  const [person, link] = await Promise.all([
    db.from('profiles').select('active').eq('id', id).maybeSingle(),
    db.from('profile_locations').select('*, locations(*)').eq('profile_id', id).eq('location_id', locationId).maybeSingle(),
  ])
  if (person.error || link.error) throw person.error || link.error
  if (person.data?.active !== false || !link.data) return { open: false }
  const { openAt } = await closeDoorsOfInactive({ db, id, links: [link.data] })
  return { open: openAt.length > 0 }
}

/**
 * Someone is coming back to a studio whose doors never went off. A new link
 * clears the archive row (mig 934), so read this BEFORE adding one and put it
 * on the link: the switch then shows what is true and can be turned off.
 * Throws when it cannot be read: adding the link then would lose an open door,
 * so the caller adds nothing and says to try again.
 */
export async function doorsStillOnFrom(db, id, locationId) {
  const { data, error } = await db.from('staff_studio_archive').select('link')
    .eq('profile_id', id).eq('location_id', locationId).maybeSingle()
  if (error) {
    logError('staff-archive', 'could not check for doors left on', { profileId: id, locationId, err: error })
    throw new Error(DOORS_UNREAD)
  }
  return doorsMayBeOn(data?.link) ? { unifi_door_access: true, unifi_user_id: data.link.unifi_user_id } : null
}

/** Keep a record of a link another screen is about to delete. `link` says
 * whether its doors may still be on. Never throws: answers whether it was saved. */
export async function recordStudioDeparture({ db, link, actorId }) {
  // `locations` is the joined studio row, settings included: never stored.
  const { locations: _studio, ...row } = link
  try {
    const { error } = await db.from('staff_studio_archive').upsert({
      profile_id: row.profile_id, location_id: row.location_id, role: row.role, link: row,
      archived_at: new Date().toISOString(), archived_by: actorId,
    }, { onConflict: 'profile_id,location_id' })
    if (error) throw error
    return true
  } catch (err) {
    logError('staff-archive', 'could not record that a person left a studio', { profileId: row.profile_id, locationId: row.location_id, err })
    return false
  }
}

const ERRORS = [
  ['staff_not_found', 404, 'Not found'],
  ['staff_not_at_studio', 409, 'They do not work at this studio any more. Reload the list.'],
  ['staff_not_archived', 409, 'They are not archived at this studio any more. Reload the list.'],
  ['staff_self_archive', 400, 'You cannot archive yourself.'],
  ['staff_reaches_all', 409, 'They are a master or an organisation admin, so they would still have access here. Take that off on their profile first.'],
]
/** The operator's words for a refusal raised by the mig 934 functions. */
export function archiveErrorAnswer(message) {
  const msg = String(message || '')
  const hit = ERRORS.find(([code]) => msg.startsWith(code))
  if (hit) return { status: hit[1], error: hit[2] }
  // Mig 080's trigger.
  if (/last (active )?master/i.test(msg)) return { status: 409, error: 'They are the only active master, so they cannot be archived.' }
  return { status: 500, error: 'That did not work, and nothing was changed on the rota. Try again.' }
}

/**
 * The person, with their link and archive row at one studio. `null` when there
 * is nobody by that id to act on here: the routes answer 404.
 */
export async function loadStaffAtStudio(db, id, locationId) {
  const [profileRes, linkRes, archiveRes] = await Promise.all([
    db.from('profiles').select('id, full_name, role, active, deleted_at, is_service_account').eq('id', id).maybeSingle(),
    db.from('profile_locations').select('*, locations(*)').eq('profile_id', id).eq('location_id', locationId).maybeSingle(),
    db.from('staff_studio_archive').select('role').eq('profile_id', id).eq('location_id', locationId).maybeSingle(),
  ])
  const error = profileRes.error || linkRes.error || archiveRes.error
  if (error) throw error
  const profile = profileRes.data
  if (!profile || isTombstone(profile) || isServiceAccount(profile)) return null
  if (!linkRes.data && !archiveRes.data) return null
  return { profile, link: linkRes.data, roleThere: linkRes.data?.role ?? archiveRes.data?.role ?? null }
}

/**
 * One row per person and studio they no longer work at, newest first.
 * @returns {Promise<{ ok: true, data: object[] } | { ok: false }>}
 */
export async function listArchivedStaff({ db, user }) {
  const mine = archiveStudioIds(user)
  if (!user.isMaster && mine.length === 0) return { ok: true, data: [] }

  let archiveQuery = db.from('staff_studio_archive').select('profile_id, location_id, role, link, archived_at, archived_by')
  if (!user.isMaster) archiveQuery = archiveQuery.in('location_id', mine)
  const [archiveRes, inactiveRes] = await Promise.all([
    archiveQuery.order('archived_at', { ascending: false }).order('profile_id'),
    excludeNonPeople(db.from('profiles').select('id, full_name, role, profile_locations(location_id, role, unifi_door_access, unifi_user_id)'))
      .eq('active', false).order('full_name'),
  ])
  const archived = archiveRes.data || []
  const names = [...new Set(archived.flatMap((a) => [a.profile_id, a.archived_by]).filter(Boolean))]
  const [peopleRes, studiosRes] = await Promise.all([
    names.length ? db.from('profiles').select('id, full_name, role').in('id', names) : { data: [] },
    db.from('locations').select('id, name, timezone'),
  ])
  const error = archiveRes.error || inactiveRes.error || peopleRes.error || studiosRes.error
  if (error) {
    logError('staff-archive', 'could not read the staff archive', { err: error })
    return { ok: false }
  }
  const people = new Map((peopleRes.data || []).map((p) => [p.id, p]))
  const studios = new Map((studiosRes.data || []).map((l) => [l.id, l]))

  const row = (person, locationId, role, rest) => ({
    key: `${person.id}:${locationId || 'none'}`,
    profile_id: person.id, full_name: person.full_name, role, location_id: locationId,
    location_name: studios.get(locationId)?.name || null, timezone: studios.get(locationId)?.timezone || null,
    doors_open: false, ...rest,
    can_restore: !!locationId && canArchiveStaffAt(user, person, locationId, role),
  })
  const rows = archived.filter((a) => people.has(a.profile_id)).map((a) => row(people.get(a.profile_id), a.location_id, a.role, {
    archived_at: a.archived_at, archived_by: people.get(a.archived_by)?.full_name || null, doors_open: doorsMayBeOn(a.link),
  }))
  const seen = new Set(archived.map((a) => a.profile_id))

  // Deactivated people. When, and by whom, is on the audit log.
  const visible = new Set(mine)
  const inactive = (inactiveRes.data || []).map((p) => ({
    ...p, links: (p.profile_locations || []).filter((l) => user.isMaster || visible.has(l.location_id)),
  })).filter((p) => p.links.length > 0 || (user.isMaster && (p.profile_locations || []).length === 0 && !seen.has(p.id)))
  const left = await deactivations(db, inactive.map((p) => p.id))
  for (const p of inactive) {
    const rest = left.get(p.id) || { archived_at: null, archived_by: null }
    if (p.links.length === 0) rows.push(row(p, null, p.role, rest))
    for (const l of p.links) rows.push(row(p, l.location_id, l.role, { ...rest, doors_open: doorsMayBeOn(l) }))
  }
  rows.sort((a, b) => String(b.archived_at || '').localeCompare(String(a.archived_at || '')) || String(a.full_name).localeCompare(String(b.full_name)))
  return { ok: true, data: rows }
}

async function deactivations(db, ids) {
  const out = new Map()
  if (ids.length === 0) return out
  const { data, error } = await db.from('audit_events')
    .select('target_profile_id, occurred_at, actor_label')
    .eq('action', 'profile.deactivated').in('target_profile_id', ids)
    .order('occurred_at', { ascending: false }).order('id')
  // The date is extra: without it the row says it is not known.
  if (error) logError('staff-archive', 'could not read when people were deactivated', { err: error })
  for (const e of data || []) {
    if (out.has(e.target_profile_id)) continue
    // The label is "Name <address>": only the name leaves.
    const name = String(e.actor_label || '').replace(/\s*<[^>]*>\s*$/, '').trim()
    out.set(e.target_profile_id, { archived_at: e.occurred_at, archived_by: name && !name.includes('@') ? name : null })
  }
  return out
}
