// TVDATE.1 — remove one dated image from a TV's schedule (session auth).
//
//   DELETE → the entry goes, only if it belongs to THIS TV; any other id
//            (unknown, another TV's, malformed) is a 404.
//
// Gate: tv_displays, web OR mobile, at the TV's own studio.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/schemas'
import { ringScreensForDisplay } from '@/lib/screen-doorbell'
import { todayStrIn } from '@/lib/location-time'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { loadTvDisplayForUser, tvNotFound, tvServerError } from '@/lib/tv-admin'

export const dynamic = 'force-dynamic'

export const DELETE = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const { display, response } = await loadTvDisplayForUser(db, user, params?.id, 'id, location_id')
  if (response) return response

  const entryId = params?.entryId
  if (!uuidLike.safeParse(entryId).success) return tvNotFound('Scheduled image')

  // Scoped by the TV as well as the id: another TV's entry matches no row.
  const { data, error } = await db.from('tv_scheduled_content')
    .delete()
    .eq('id', entryId)
    .eq('tv_display_id', display.id)
    .select('id, show_on')
  if (error) {
    logError('tv-admin', 'schedule entry not deleted', { tvId: display.id, code: error.code ?? null })
    return tvServerError('Could not remove the scheduled image.')
  }
  if (!data || data.length === 0) return tvNotFound('Scheduled image')

  // Today's image just went: wake the screen boxes so they reload now.
  const today = todayStrIn(await boardZoneForLocation(db, display.location_id), Date.now())
  if (data.some((r) => r.show_on === today)) {
    try { await ringScreensForDisplay(db, display.id) } catch { /* a ring never changes the response */ }
  }

  return NextResponse.json({ success: true })
})
