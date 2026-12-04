// @ts-check
// TVDATE.1 — the schedule library for dated TV images and the short cast
// address. Pure rules plus two small reads/writes on tv_scheduled_content
// (mig 879, server-only: every caller is a service-role route).
//
// Precedence (the callers apply it): today's row with overridden_at IS NULL
// beats tv_content. A person's push stamps today's row overridden
// (stampTodayOverridden); the HYROX publish runner never does.
//
// "today" is always handed in as a 'YYYY-MM-DD' string in the studio's own
// zone (todayStrIn + boardZoneForLocation); nothing here reads the clock but
// the overridden_at stamp.

import { z } from 'zod'
import { addDaysISO, todayStrIn } from '@/lib/location-time'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { isTvContentPath } from '@/lib/tv-admin'
import { logError } from '@/lib/log'
import { tvContentPublicUrl } from '@/lib/tv-content-url'

export const TV_SCHEDULE_COLUMNS = 'id, tv_display_id, show_on, source_ref, label, updated_at, overridden_at'
export const TV_SCHEDULE_MAX_DAYS_AHEAD = 366

/**
 * A schedule row as the admin routes answer it.
 * @param {{ id: string, show_on: string, source_ref: string, label: string | null, overridden_at: string | null }} row
 */
export function tvScheduleEntry(row) {
  return {
    id: row.id,
    show_on: row.show_on,
    source_ref: row.source_ref,
    label: row.label ?? null,
    image_url: tvContentPublicUrl(row.source_ref),
    overridden_at: row.overridden_at ?? null,
  }
}

// Typed on a TV remote: no 0 O 1 I L. 31 characters, exactly 6 long (mig 879).
const TV_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/

export const TvScheduleSchema = z.object({
  show_on: z.string(),
  source_ref: z.string().min(1).max(500),
  label: z.string().max(200).nullable().optional(),
})

/**
 * A typed short code, trimmed and upper-cased; null unless it is a valid code.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normaliseTvCode(raw) {
  if (typeof raw !== 'string') return null
  const code = raw.trim().toUpperCase()
  return TV_CODE_PATTERN.test(code) ? code : null
}

/**
 * A real calendar date written YYYY-MM-DD (not 2026-02-30, not 2026-12-1).
 * @param {unknown} s
 * @returns {s is string}
 */
function isRealDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/**
 * May this be scheduled for this studio's TVs? The photo must pass the same
 * studio-folder rule as a `storage` push (isTvContentPath), the date must be
 * today or later and no more than TV_SCHEDULE_MAX_DAYS_AHEAD days out.
 * Dates compare as strings: YYYY-MM-DD sorts as it reads.
 *
 * @param {{ show_on?: unknown, source_ref?: unknown, label?: unknown }} input
 * @param {{ locationId: string, today: string }} ctx
 * @returns {{ ok: true, value: { show_on: string, source_ref: string, label: string | null } } | { ok: false, error: string }}
 */
export function validateScheduleInput(input, { locationId, today }) {
  const showOn = input?.show_on
  if (typeof showOn !== 'string' || !isRealDate(showOn)) return { ok: false, error: 'Pick a valid date.' }
  if (showOn < today) return { ok: false, error: 'That date has already passed.' }
  if (showOn > addDaysISO(today, TV_SCHEDULE_MAX_DAYS_AHEAD)) {
    return { ok: false, error: 'That date is too far ahead. Pick one within a year.' }
  }
  const ref = typeof input?.source_ref === 'string' ? input.source_ref.trim() : ''
  if (!ref) return { ok: false, error: 'Nothing to schedule.' }
  if (!isTvContentPath(ref, locationId)) {
    return { ok: false, error: "That photo is not in this TV's studio. Upload it again." }
  }
  const label = typeof input?.label === 'string' && input.label.trim() ? input.label.trim() : null
  return { ok: true, value: { show_on: showOn, source_ref: ref, label } }
}

/**
 * The TV's scheduled row for `today` that nobody has overridden.
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {string} displayId
 * @param {string} today YYYY-MM-DD in the studio's zone
 * @returns {Promise<{ row: any | null, error: any | null }>}
 */
export async function readTodaysScheduled(db, displayId, today) {
  const { data, error } = await db
    .from('tv_scheduled_content')
    .select(TV_SCHEDULE_COLUMNS)
    .eq('tv_display_id', displayId)
    .eq('show_on', today)
    .is('overridden_at', null)
    .maybeSingle()
  return { row: data ?? null, error: error ?? null }
}

/**
 * A person pushed something to this TV: today's dated row steps aside. Fire and
 * forget: never throws, logs on failure (the push itself has already landed).
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {string} displayId
 * @param {string} today YYYY-MM-DD in the studio's zone
 * @returns {Promise<void>}
 */
export async function stampTodayOverridden(db, displayId, today) {
  try {
    const { error } = await db
      .from('tv_scheduled_content')
      .update({ overridden_at: new Date().toISOString() })
      .eq('tv_display_id', displayId)
      .eq('show_on', today)
      .is('overridden_at', null)
    if (error) logError('tv-schedule', 'Could not stamp today\'s scheduled row overridden', { displayId, today, error: error.message })
  } catch (err) {
    logError('tv-schedule', 'Could not stamp today\'s scheduled row overridden', { displayId, today, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * Each TV's dated image for today (not overridden), in one read for all of
 * them; "today" is the studio's own date. The list route and the admin page's
 * server load both use this, so the two never disagree about "On now".
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {string} locationId
 * @param {string[]} displayIds
 * @returns {Promise<{ byDisplay: Map<string, ReturnType<typeof tvScheduleEntry>>, error: any | null }>}
 */
export async function readScheduledTodayByDisplay(db, locationId, displayIds) {
  const today = todayStrIn(await boardZoneForLocation(db, locationId), Date.now())
  const { data, error } = await db.from('tv_scheduled_content')
    .select(TV_SCHEDULE_COLUMNS)
    .in('tv_display_id', displayIds)
    .eq('show_on', today)
    .is('overridden_at', null)
  return {
    byDisplay: new Map(/** @type {any[]} */ (data || []).map((r) => [r.tv_display_id, tvScheduleEntry(r)])),
    error: error ?? null,
  }
}
