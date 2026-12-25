// src/lib/class-coach-preview-data.js
//
// CLASSCOACH.1 — the one server read behind the class coach preview: a
// un1t.online studio's week of classes beside its roster. READ-ONLY: it reads
// the CRM's own tables (class_occurrences is filled by the 15-minute sync) and
// never calls un1t.online. The matching rules are class-coach-match.js's.
//
// A shift counts as published only when its block's roster is published; a
// draft, superseded or missing roster is not.
//
// NEVER THROWS. A failed read is an error with no data: an empty week would
// read as "no classes" or "nobody rostered".

import { getLocationZone, dayRangeMsIn, addDaysISO } from './location-time'
import { matchCoachesToClasses, summariseClassCoaches } from './class-coach-match'
import { shiftKindOf } from '@shared/shift-kind'
import { UN1T_EVENT_PREFIX } from './manual-timetable'

function flatten(a) {
  const b = a.shift_blocks
  return {
    profile_id: a.profile_id,
    coach_name: a.profiles?.full_name?.trim() || 'Unnamed coach',
    published: b.rosters?.status === 'published',
    status: a.status,
    kind: shiftKindOf(b),
    block_id: b.id,
    block_date: b.block_date,
    start_time: b.start_time,
    end_time: b.end_time,
    start_time_override: a.start_time_override,
    end_time_override: a.end_time_override,
    shift_templates: b.shift_templates,
  }
}

/**
 * @param {import('@supabase/supabase-js').SupabaseClient} db service-role client
 * @param {{ locationId: string, weekStart: string }} opts  weekStart is the week's MONDAY
 * @returns {Promise<{ data: null | { week_start, week_end, classes: Array<object>, summary: object },
 *   error: null | { message: string } }>}
 */
export async function loadClassCoachPreview(db, { locationId, weekStart }) {
  const weekEnd = addDaysISO(weekStart, 6)
  const { rows, error } = await loadClassCoachRows(db, { locationId, startDate: weekStart, endDate: weekEnd })
  if (error) return { data: null, error }
  const classes = rows.map(({ event_id: _eventId, ...c }) => c)
  return {
    data: { week_start: weekStart, week_end: weekEnd, classes, summary: summariseClassCoaches(classes) },
    error: null,
  }
}

/**
 * The matcher's rows for the studio days startDate to endDate (inclusive),
 * each with its bare un1t.online class id (`event_id`). Same contract: never
 * throws, and a failed read is an error with no rows. Keep the span to a few
 * weeks: the reads are one page (1,000 rows) each.
 * @returns {Promise<{ rows: Array<object>|null, error: null | { message: string } }>}
 */
export async function loadClassCoachRows(db, { locationId, startDate, endDate }) {
  try {
    const zone = await getLocationZone(db, locationId)
    const { startMs, endMs } = dayRangeMsIn(startDate, endDate, zone)
    const [classes, shifts] = await Promise.all([
      db.from('class_occurrences')
        .select('id, name, starts_at, ends_at, glofox_event_id')
        .eq('location_id', locationId)
        .eq('source_platform', 'un1t_online')
        .is('cancelled_at', null)
        .gte('starts_at', new Date(startMs).toISOString())
        .lt('starts_at', new Date(endMs).toISOString())
        .order('starts_at', { ascending: true })
        .order('id', { ascending: true }),
      db.from('shift_assignments')
        .select('id, profile_id, status, start_time_override, end_time_override, profiles!profile_id(full_name), shift_blocks!inner(id, location_id, block_date, start_time, end_time, rosters(status), shift_templates(start_time, end_time, kind))')
        .eq('shift_blocks.location_id', locationId)
        .gte('shift_blocks.block_date', startDate)
        .lte('shift_blocks.block_date', endDate)
        .order('id', { ascending: true }),
    ])
    const error = classes.error || shifts.error
    if (error) return { rows: null, error: { message: error.message } }

    // class_occurrences keys a un1t.online class 'un1t:<id>'.
    const eventIds = new Map(classes.data.map((c) => [c.id, String(c.glofox_event_id ?? '').replace(UN1T_EVENT_PREFIX, '')]))
    const rows = matchCoachesToClasses(classes.data, shifts.data.map(flatten), zone)
      .map((r) => ({ ...r, event_id: eventIds.get(r.id) }))
    return { rows, error: null }
  } catch (err) {
    return { rows: null, error: { message: err?.message || 'class coach preview read failed' } }
  }
}
