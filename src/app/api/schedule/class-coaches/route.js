// CLASSCOACH.1 — GET /api/schedule/class-coaches?location_id=<uuid>&start_date=<YYYY-MM-DD>
//
// The class coach preview: for the Mon-Sun week holding start_date, which
// rostered coach would go on each un1t.online class. Read-only; nothing is
// sent to un1t.online.
//
// Gate: MANAGER_ROLES AT location_id (hasRoleAtLocation, never user.role),
// after assertLocationAccess, because the answer names coaches on unpublished
// rosters. location_id is a query param, so a foreign studio is a 403.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { assertLocationAccess, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { uuidLike, realIsoDate, MANAGER_ROLES } from '@/lib/schemas'
import { mondayOf } from '@/lib/payroll'
import { loadClassCoachPreview } from '@/lib/class-coach-preview-data'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const QuerySchema = z.object({ location_id: uuidLike, start_date: realIsoDate })

export const GET = withAuth(
  { permission: null, location: false, allow: (user) => hasRoleAtAnyLocation(user, MANAGER_ROLES), forbiddenMessage: 'Unauthorized' },
  async ({ user, db, request }) => {
    const url = new URL(request.url)
    const parsed = QuerySchema.safeParse({
      location_id: url.searchParams.get('location_id'),
      start_date: url.searchParams.get('start_date'),
    })
    if (!parsed.success) {
      return NextResponse.json({
        success: false,
        error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      }, { status: 400 })
    }
    const { location_id, start_date } = parsed.data

    const guard = assertLocationAccess(user, location_id)
    if (guard) return guard
    if (!hasRoleAtLocation(user, location_id, MANAGER_ROLES)) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
    }

    const { data, error } = await loadClassCoachPreview(db, { locationId: location_id, weekStart: mondayOf(start_date) })
    if (error) {
      logError('api/schedule/class-coaches', 'preview read failed', { location_id, err: error.message })
      return NextResponse.json({ success: false, error: 'Could not load the class coaches. Try again.' }, { status: 500 })
    }
    return NextResponse.json({ success: true, data })
  },
)
