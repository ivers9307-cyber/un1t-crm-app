// TVDATE.1 — the dated images queued for one TV (session auth; web TV admin
// + phone). On its date an image is on the TV all day.
//
//   GET → { today, entries[] }: this TV's rows from the studio's today on,
//         in date order (400 at most), each with its public image_url
//   PUT { show_on, source_ref, label? } → queue (or replace) the image for
//         that date: one row per (TV, date), updated_at bumped so the cast
//         page notices, any earlier override cleared
//
// Gate: tv_displays, web OR mobile, at the TV's own studio (loadTvDisplayForUser;
// another studio's TV is a 404). "Today" is the studio's own date.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { validateBody } from '@/lib/validate'
import { ringScreensForDisplay } from '@/lib/screen-doorbell'
import { todayStrIn } from '@/lib/location-time'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { loadTvDisplayForUser, tvBadRequest, tvServerError } from '@/lib/tv-admin'
import { TvScheduleSchema, TV_SCHEDULE_COLUMNS, validateScheduleInput, tvScheduleEntry } from '@/lib/tv-schedule'

export const dynamic = 'force-dynamic'

const MAX_ENTRIES = 400

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const { display, response } = await loadTvDisplayForUser(db, user, params?.id, 'id, location_id')
  if (response) return response

  const today = todayStrIn(await boardZoneForLocation(db, display.location_id), Date.now())

  const { data, error } = await db.from('tv_scheduled_content')
    .select(TV_SCHEDULE_COLUMNS)
    .eq('tv_display_id', display.id)
    .gte('show_on', today)
    .order('show_on', { ascending: true })
    .limit(MAX_ENTRIES)
  // Never answer "nothing scheduled" for a schedule we could not read.
  if (error) {
    logError('tv-admin', 'schedule not read', { tvId: display.id, code: error.code ?? null })
    return tvServerError('Could not load the schedule')
  }

  return NextResponse.json({ success: true, data: { today, entries: (data || []).map(tvScheduleEntry) } })
})

export const PUT = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const { display, response } = await loadTvDisplayForUser(db, user, params?.id, 'id, location_id')
  if (response) return response

  const validation = await validateBody(request, TvScheduleSchema)
  if (!validation.ok) return validation.response

  const today = todayStrIn(await boardZoneForLocation(db, display.location_id), Date.now())
  const checked = validateScheduleInput(validation.data, { locationId: display.location_id, today })
  if (!checked.ok) return tvBadRequest(checked.error)

  const { data, error } = await db.from('tv_scheduled_content')
    .upsert({
      tv_display_id: display.id,
      ...checked.value,
      created_by: user.id,
      updated_at: new Date().toISOString(),
      overridden_at: null,
    }, { onConflict: 'tv_display_id,show_on' })
    .select(TV_SCHEDULE_COLUMNS)
    .single()
  if (error || !data) {
    logError('tv-admin', 'schedule not saved', { tvId: display.id, code: error?.code ?? null })
    return tvServerError('Could not save the schedule.')
  }

  // Today's image just changed: wake the screen boxes so they reload now.
  if (checked.value.show_on === today) {
    try { await ringScreensForDisplay(db, display.id) } catch { /* a ring never changes the response */ }
  }

  return NextResponse.json({ success: true, data: tvScheduleEntry(data) })
})
