// GET /api/attendance/clock-in: the signed-in person's shifts that are open to
// clock in to now, usually one. POST { assignment_id }: "I'm here" (ONBOARD.7).
// Theirs only: the rows are read by their own id, and nobody clocks in for the
// person they are viewing as.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { isViewingAs } from '@/lib/my-setup'
import { clockIn, clockInCard, loadClockInShifts } from '@/lib/clock-in'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({ assignment_id: uuidLike })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  const shifts = isViewingAs(user) ? [] : await loadClockInShifts(db, user.id)
  return NextResponse.json({ success: true, data: { shifts: shifts.map(clockInCard) } })
})

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input }) => {
  if (isViewingAs(user)) return NextResponse.json({ success: false, error: 'Only they can do this, signed in as themselves.' }, { status: 403 })
  const res = await clockIn({ db, user, assignmentId: input.assignment_id })
  if (!res.ok) return NextResponse.json({ success: false, error: res.error }, { status: res.status })
  return NextResponse.json({ success: true, data: res.shift })
})
