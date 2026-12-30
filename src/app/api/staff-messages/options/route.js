// GET /api/staff-messages/options?location_id= — who a message at this studio
// can go to, and whose phone would ring (NOTIFCENTRE.1). With no location_id,
// the studio the write screen starts on, and the others it may switch to.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { sendRefusal, studioAsked, writeOptions } from '@/lib/staff-notifications/messages'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const locationId = studioAsked(user, new URL(request.url).searchParams.get('location_id'))
  const refusal = sendRefusal(user, locationId)
  if (refusal) return NextResponse.json({ success: false, error: refusal.error }, { status: refusal.status })
  return NextResponse.json({ success: true, data: await writeOptions(db, user, locationId) })
})
