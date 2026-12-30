// GET /api/me/notifications?before= — the signed-in person's own notifications,
// newest first (NOTIFCENTRE.1). Nobody else's can be asked for, and while
// viewing as somebody the answer is empty with viewing_as: true. can_write says
// whether the phone offers "Write a message"; the send route judges it again.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { listMine } from '@/lib/staff-notifications/mine'
import { studiosToWriteTo } from '@/lib/staff-notifications/messages'
import { readBefore } from '@/lib/staff-notifications/schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const before = readBefore(request)
  if (before === undefined) return NextResponse.json({ success: false, error: 'Unknown page.' }, { status: 400 })
  return NextResponse.json({ success: true, data: { ...(await listMine(db, user, { before })), can_write: studiosToWriteTo(user).length > 0 } })
})
