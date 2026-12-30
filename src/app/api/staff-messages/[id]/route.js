// GET /api/staff-messages/[id] — one sent message and who it reached
// (NOTIFCENTRE.1). One the person may not see answers 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { getSent } from '@/lib/staff-notifications/messages'
import { uuidLike } from '@/lib/schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const message = uuidLike.safeParse(params.id).success ? await getSent(db, user, params.id) : null
  if (!message) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  return NextResponse.json({ success: true, data: message })
})
