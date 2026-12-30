// ONBOARD.7 — a person records their own arrival by pressing a button. Open to
// everybody: their phone may have missed it, or they do not use location. The
// time is the server's, never one they type; a manager corrects a wrong one on
// the attendance report, which says who recorded each arrival.
import { addDaysISO, dayStrIn, timeLabelIn, zoneOfLocation } from '@/lib/location-time'
import { effectiveWindowAt, GEOFENCE_EARLY_WINDOW_MS } from '@/lib/staff-attendance'
import { logError } from '@/lib/log'

export const SELF_ARRIVAL_SOURCE = 'self'

/** Their published shifts that can be clocked in to at `nowMs`: from 45 minutes before the start to the end. */
export async function loadClockInShifts(db, profileId, nowMs = Date.now()) {
  const day = dayStrIn(new Date(nowMs))
  const { data, error } = await db.from('shift_assignments')
    .select(`id, arrived_at, start_time_override, end_time_override,
      block:shift_blocks!inner ( location_id, block_date, start_time, end_time, rosters:roster_id ( status ), locations:location_id ( name, timezone ) )`)
    .eq('profile_id', profileId).neq('status', 'cancelled')
    .gte('block.block_date', addDaysISO(day, -1)).lte('block.block_date', addDaysISO(day, 1))
  if (error) throw new Error(error.message)
  return (data || []).filter((a) => a.block.rosters?.status === 'published').map((a) => {
    const zone = zoneOfLocation(a.block.locations)
    const { start, end } = effectiveWindowAt(a.block.block_date, { ...a, start_time: a.block.start_time, end_time: a.block.end_time }, zone)
    return { id: a.id, locationId: a.block.location_id, studio: a.block.locations?.name || null, start, end, zone, arrivedAt: a.arrived_at || null }
  }).filter((s) => s.start && s.end && nowMs >= s.start.getTime() - GEOFENCE_EARLY_WINDOW_MS && nowMs <= s.end.getTime())
    .sort((a, b) => a.start - b.start)
}

/** What the phone shows: the studio's own clock, already written out. */
export const clockInCard = (s) => ({
  id: s.id, studio: s.studio, start: timeLabelIn(s.start, s.zone), end: timeLabelIn(s.end, s.zone), arrived: s.arrivedAt ? timeLabelIn(s.arrivedAt, s.zone) : null,
})

/** @returns {Promise<{ ok: true, shift: object } | { ok: false, status: number, error: string }>} */
export async function clockIn({ db, user, assignmentId, nowMs = Date.now() }) {
  const shift = (await loadClockInShifts(db, user.id, nowMs)).find((s) => s.id === assignmentId)
  if (!shift) return { ok: false, status: 404, error: 'That shift is not open to clock in to.' }
  if (shift.arrivedAt) return { ok: true, shift: clockInCard(shift) }
  const at = new Date(nowMs).toISOString()
  const { data, error } = await db.from('shift_assignments').update({ arrived_at: at, arrival_source: SELF_ARRIVAL_SOURCE })
    .eq('id', shift.id).eq('profile_id', user.id).neq('status', 'cancelled').is('arrived_at', null).select('id')
  if (error) {
    logError('clock-in', 'arrival not saved', { assignmentId, err: error.message })
    return { ok: false, status: 500, error: 'That was not saved. Try again.' }
  }
  // Their phone, or a manager, got there first; or the shift is no longer theirs.
  if (!data?.length) return { ok: false, status: 409, error: 'This shift changed a moment ago. Try again.' }
  const { error: eventError } = await db.from('staff_attendance_events').insert({
    profile_id: user.id, location_id: shift.locationId, source: SELF_ARRIVAL_SOURCE, event_at: at, matched_assignment_id: shift.id, match_outcome: 'matched', payload: {},
  })
  if (eventError) logError('clock-in', 'audit row not saved', { assignmentId, err: eventError.message })
  return { ok: true, shift: clockInCard({ ...shift, arrivedAt: at }) }
}
