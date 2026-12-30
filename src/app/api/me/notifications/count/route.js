// GET /api/me/notifications/count — the unread count for the menu and the bell
// (NOTIFCENTRE.1). Polled by every signed-in screen; 0 while viewing as somebody.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { countUnread } from '@/lib/staff-notifications/mine'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => (
  NextResponse.json({ success: true, data: { count: await countUnread(db, user) } })
))
