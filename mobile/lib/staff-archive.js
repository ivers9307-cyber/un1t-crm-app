// STAFFARCH.1 — the phone's half of the staff archive: who is offered what, and
// the words. The server judges every call again.
import { formatInZone } from 'shared/zoned-time'

const roleAt = (profile, locationId) => profile?.rolesByLocation?.[locationId]

/** The archive is for a master, or an owner or manager of some studio. */
export function canSeeArchive(profile) {
  if (!profile) return false
  return !!profile.isMaster || Object.values(profile.rolesByLocation || {}).some((r) => r === 'owner' || r === 'manager')
}

/** Offer "Archive" on this person's studio? A master, or an owner there, never on themselves, an owner or a master. */
export function canArchiveAt(profile, staff, link) {
  if (!profile || !staff || profile.id === staff.id || staff.active === false) return false
  if (profile.isMaster) return true
  return roleAt(profile, link.location_id) === 'owner' && link.role !== 'owner' && staff.role !== 'owner' && staff.role !== 'master'
}

/** People who still work here, at one studio when one is picked. */
export function activeStaff(rows, studioId) {
  return (rows || []).filter((s) => s.active !== false
    && (!studioId || (s.profile_locations || []).some((l) => l.location_id === studioId)))
}

/** "Mon 4 Jan, 06:00 to 09:00, Early": a rota date is a calendar day and is never moved to a zone. */
export function shiftLine(s) {
  const day = formatInZone(new Date(`${s.date}T00:00:00Z`), 'UTC', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
  return `${day}, ${s.start_time.slice(0, 5)} to ${s.end_time.slice(0, 5)}${s.name ? `, ${s.name}` : ''}`
}

/** "Archived 29 Dec 2026 by Olive Owner" on the studio's clock. */
export function archivedLine(row) {
  if (!row.archived_at) return 'Date not recorded'
  const day = formatInZone(new Date(row.archived_at), row.timezone || undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  return `Archived ${day}${row.archived_by ? ` by ${row.archived_by}` : ''}`
}

/** The alert's title and words after "Turn off doors". */
export function doorsAnswer(row, res) {
  if (!res.success) return ['Doors not turned off', res.error || 'That did not work. Try again.']
  if (res.data?.doors_open) return ['Doors may still be on', `The door system at ${row.location_name} did not answer. Try again later, or turn them off in UniFi.`]
  return ['Doors are off', `${row.full_name}'s doors at ${row.location_name} are off.`]
}

/** What to say once it is done. */
export function archivedMessage(name, studio, data, warning) {
  const n = data?.removed_shifts || 0
  return [
    `${name} is archived at ${studio}.`,
    n > 0 && `${n} ${n === 1 ? 'shift now needs' : 'shifts now need'} cover.`,
    warning,
  ].filter(Boolean).join(' ')
}
