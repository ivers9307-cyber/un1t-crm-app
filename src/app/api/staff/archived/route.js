// STAFFARCH.1 — GET /api/staff/archived: people who no longer work at a studio
// the caller owns or manages. Names, role, studio, when and by whom; no email.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { archiveStudioIds, listArchivedStaff } from '@/lib/staff-archive'

export const runtime = 'nodejs'

export const GET = withAuth({
  permission: null, location: false,
  allow: (user) => user.isMaster || archiveStudioIds(user).length > 0,
  forbiddenMessage: 'The archive is for owners and managers.',
}, async ({ user, db }) => {
  const res = await listArchivedStaff({ db, user })
  if (!res.ok) return NextResponse.json({ success: false, error: 'The archive could not be loaded. Try again.' }, { status: 500 })
  return NextResponse.json({ success: true, data: res.data })
})
