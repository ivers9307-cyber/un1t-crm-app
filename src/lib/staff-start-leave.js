// ONBOARD.2 — starting and leaving: when somebody's doors may be turned on, and
// who is about to leave. The rules are pure; the loaders read with the service
// role, and every caller judges the person at the studio first.
import { addDaysISO, dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { formatRecordDay } from '@/lib/record-time'
import { photoReason } from '@/lib/staff-photo'
import { canArchiveStaffAt } from '@/lib/staff-archive'
import { isServiceAccount, isTombstone } from '@/lib/staff-tombstone'
import { selectAllByKeys } from '@/lib/select-all'
import { loadStaffFormLocations } from '@/lib/staff-form-locations'

/** A manager hears about a last day this many days before it. */
export const LEAVING_NOTICE_DAYS = 7
// "Turn on doors" is offered this long after they signed or started. Without an
// end, everyone here for years with no door access would be on the list.
const DOORS_OFFER_DAYS = 30

const DAY = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
export const staffDay = (iso) => formatRecordDay(iso, null, DAY)

// Owners and contractors work without an employment contract here.
export const needsContract = (person, role) => person?.employment_type === 'fte' && person.role !== 'master' && role !== 'owner'

/**
 * Why this person's doors should not be turned on at this studio yet, in the
 * operator's words. Empty = ready.
 * @param {{ person: { role?: string, employment_type?: string }, role: string, organizationId: string|null,
 *   facts: { start: string|null, end: string|null, signed: { organization_id: string|null, signed_at: string }[], photo?: string|null }, today: string }} a
 */
export function doorReasons({ person, role, organizationId, facts, today }) {
  const out = []
  if (needsContract(person, role) && !facts.onPaper?.includes(organizationId) && !facts.signed.some((c) => c.organization_id === organizationId)) out.push('They have no signed contract.')
  if (facts.start && facts.start > today) out.push(`They start on ${staffDay(facts.start)}.`)
  if (facts.end && facts.end < today) out.push(`Their last day was ${staffDay(facts.end)}, so the doors would turn off again by themselves.`)
  const photo = photoReason(facts.photo)
  if (photo) out.push(photo)
  return out
}

/**
 * The "Needs you" rows for one person at one studio (none, or one): doors ready
 * to turn on, or somebody leaving.
 */
export function needsAt({ person, link, studio, facts, today }) {
  const row = { profile_id: person.id, full_name: person.full_name, location_id: studio.id, location_name: studio.name }
  if (facts.end && facts.end <= addDaysISO(today, LEAVING_NOTICE_DAYS)) {
    const over = facts.end < today
    return [{ ...row, kind: 'leaving', last_day: facts.end, over, doors_on: link.unifi_door_access === true }]
  }
  if (link.unifi_door_access || !studio.unifi_configured) return []
  if (doorReasons({ person, role: link.role, organizationId: studio.organization_id, facts, today }).length) return []
  const since = addDaysISO(today, -DOORS_OFFER_DAYS)
  const signed = facts.signed.filter((c) => c.organization_id === studio.organization_id).map((c) => String(c.signed_at).slice(0, 10)).sort().at(-1)
  const recent = [facts.start, signed].some((d) => d && d >= since)
  return recent ? [{ ...row, kind: 'doors', signed: !!signed, start: facts.start }] : []
}

const NO_FACTS = Object.freeze({ start: null, end: null, signed: Object.freeze([]) })

/** Dates, signed contracts and where the photo of somebody being set up stands, by person. Throws when either cannot be read. */
export async function loadStartLeaveFacts(db, ids) {
  const [dates, contracts, setups] = await Promise.all([
    selectAllByKeys(ids, (keys, from, to) => db.from('profile_compensation')
      .select('profile_id, employment_start_date, employment_end_date').in('profile_id', keys).order('profile_id').range(from, to)),
    selectAllByKeys(ids, (keys, from, to) => db.from('contracts')
      .select('id, profile_id, organization_id, signed_at').in('profile_id', keys).eq('status', 'signed').order('id').range(from, to)),
    selectAllByKeys(ids, (keys, from, to) => db.from('staff_setups')
      .select('profile_id, photo_state, paper_contract_org_ids').in('profile_id', keys).order('profile_id').range(from, to)),
  ])
  const out = new Map(ids.map((id) => [id, { ...NO_FACTS, signed: [] }]))
  for (const d of dates) Object.assign(out.get(d.profile_id), { start: d.employment_start_date || null, end: d.employment_end_date || null })
  for (const c of contracts) out.get(c.profile_id).signed.push(c)
  for (const s of setups) Object.assign(out.get(s.profile_id), { photo: s.photo_state ?? null, onPaper: s.paper_contract_org_ids || [] })
  return out
}

/** The staff form's door notes: { [location_id]: reasons }. A failed read says nothing. */
export async function loadDoorReasons(db, person, links, locations) {
  const facts = (await loadStartLeaveFacts(db, [person.id])).get(person.id)
  const studios = new Map(locations.map((l) => [l.id, l]))
  return Object.fromEntries((links || []).filter((l) => studios.has(l.location_id)).map((l) => {
    const studio = studios.get(l.location_id)
    return [l.location_id, doorReasons({
      person, role: l.role, organizationId: studio.organization_id, facts, today: dayStrIn(Date.now(), zoneOfLocation(studio)),
    })]
  }))
}

/**
 * Everything on "Needs you" for this caller, soonest last day first, then doors.
 * Only people they may archive at that studio: the same people whose doors and
 * leaving they may act on. Throws when something could not be read.
 */
export async function loadStaffNeeds({ db, user, nowMs = Date.now() }) {
  const { locations, error } = await loadStaffFormLocations(db)
  if (error) throw new Error('studios could not be read')
  const studios = new Map(locations
    .filter((l) => user.isMaster || user.rolesByLocation?.[l.id] === 'owner').map((l) => [l.id, l]))
  if (studios.size === 0) return []
  const links = (await loadActiveLinks(db, 'location_id', [...studios.keys()]))
    .filter((l) => canArchiveStaffAt(user, l.profiles, l.location_id, l.role))
  const facts = await loadStartLeaveFacts(db, [...new Set(links.map((l) => l.profile_id))])
  return links.flatMap((link) => {
    const studio = studios.get(link.location_id)
    return needsAt({ person: link.profiles, link, studio, facts: facts.get(link.profile_id), today: dayStrIn(nowMs, zoneOfLocation(studio)) })
  }).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'leaving' ? -1 : 1)
    || String(a.last_day || '').localeCompare(String(b.last_day || '')) || String(a.full_name).localeCompare(String(b.full_name)))
}

/** profile_locations rows of people who still work here, with the person on each. */
export async function loadActiveLinks(db, column, keys, extra = '') {
  const rows = await selectAllByKeys(keys, (chunk, from, to) => db.from('profile_locations')
    .select(`id, profile_id, location_id, role, unifi_door_access, unifi_user_id${extra}, profiles!inner(id, full_name, role, active, employment_type, deleted_at, is_service_account)`)
    .in(column, chunk).order('id').range(from, to))
  return rows.filter((r) => r.profiles?.active && !isTombstone(r.profiles) && !isServiceAccount(r.profiles))
}
