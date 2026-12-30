// ONBOARD.7 — who the staff app asks for location, and at which studios.
//
// Asked: somebody on a published rota at a studio that records arrivals by
// phone, unless they are excused there or have asked to be. Everybody else has
// no arrival to record, so nothing is asked of their phone and nothing is
// watched. "On a rota" is any shift from 14 days ago onwards: a gap between two
// rotas does not switch a phone off and on again.
import { addDaysISO, dayStrIn } from '@/lib/location-time'
import { geofenceFromLocationSettings, geofenceIsConfigured } from '@/lib/geofence-attendance'

export const ROSTERED_BACK_DAYS = 14

const read = async (query) => {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data || []
}

/** The studios of these where they have a published shift, lately or to come. */
async function rosteredAt(db, profileId, ids, nowMs) {
  const from = addDaysISO(dayStrIn(new Date(nowMs)), -ROSTERED_BACK_DAYS)
  const at = await Promise.all(ids.map(async (id) => {
    const rows = await read(db.from('shift_blocks')
      .select('id, rosters:roster_id!inner ( status ), shift_assignments!inner ( profile_id, status )')
      .eq('location_id', id).gte('block_date', from).eq('rosters.status', 'published')
      .eq('shift_assignments.profile_id', profileId).neq('shift_assignments.status', 'cancelled')
      .limit(1))
    return rows.length > 0 ? id : null
  }))
  return new Set(at.filter(Boolean))
}

/**
 * Every studio of theirs that records arrivals by phone. Throws when it cannot
 * be read: the phone then changes nothing.
 * @returns {Promise<{ id: string, geo: object, exempt: boolean, waiting: boolean, rostered: boolean, asked: boolean }[]>}
 *   `asked`: their phone needs location for this one.
 */
export async function loadLocationRule(db, profileId, nowMs = Date.now()) {
  const links = await read(db.from('profile_locations').select('location_id, geofence_exempt').eq('profile_id', profileId))
  if (!links.length) return []
  const exempt = new Map(links.map((l) => [l.location_id, l.geofence_exempt === true]))
  const locations = await read(db.from('locations').select('id, settings').in('id', [...exempt.keys()]).order('id'))
  const studios = locations.map((l) => ({ id: l.id, geo: geofenceFromLocationSettings(l.settings) })).filter((s) => geofenceIsConfigured(s.geo))
  if (!studios.length) return []
  const [rostered, asks] = await Promise.all([
    rosteredAt(db, profileId, studios.map((s) => s.id), nowMs),
    read(db.from('location_excuses').select('location_id').eq('profile_id', profileId).eq('status', 'waiting')),
  ])
  const waiting = new Set(asks.map((a) => a.location_id))
  return studios.map((s) => {
    const it = { ...s, exempt: exempt.get(s.id), waiting: waiting.has(s.id), rostered: rostered.has(s.id) }
    return { ...it, asked: it.rostered && !it.exempt && !it.waiting }
  })
}
