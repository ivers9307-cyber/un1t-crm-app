// POST /api/me/notifications/read — mark one of the person's own notifications
// read ({ id }, or { key } as its push carried it), or all of them ({ up_to }).
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { markRead } from '@/lib/staff-notifications/mine'
import { MarkReadSchema } from '@/lib/staff-notifications/schemas'

export const runtime = 'nodejs'

export const POST = withAuth({ permission: null, location: false, schema: MarkReadSchema }, async ({ user, db, input }) => {
  await markRead(db, user, input)
  return NextResponse.json({ success: true })
})
