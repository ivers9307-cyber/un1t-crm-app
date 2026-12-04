// @ts-check
// TVDATE.1 — a person's manual push or clear steps today's dated image aside
// for the TV(s) they touched ("the last thing a person did wins"). Kept apart
// from tv-schedule.js so a route test can mock the stamp itself. The automatic
// HYROX publish runner never calls this: it is not a person.

import { todayStrIn } from '@/lib/location-time'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { stampTodayOverridden } from '@/lib/tv-schedule'
import { logError } from '@/lib/log'

/**
 * Stamp today's dated row overridden on each TV (all at one studio). The zone
 * is resolved once. Never throws: a stamp must not change what the person sees.
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {string} locationId the studio the TVs belong to
 * @param {string[]} displayIds
 * @returns {Promise<void>}
 */
export async function overrideTodaysDatedImage(db, locationId, displayIds) {
  try {
    if (!displayIds.length) return
    const zone = await boardZoneForLocation(db, locationId)
    const today = todayStrIn(zone, Date.now())
    for (const id of displayIds) await stampTodayOverridden(db, id, today)
  } catch (err) {
    // stampTodayOverridden logs its own failures; this catches the rest (the
    // zone read, a thrown stamp). Display ids only: never a token or code.
    logError('tv-override', 'Could not step today\'s dated image aside', {
      locationId, displayIds, error: err instanceof Error ? err.message : String(err),
    })
  }
}
