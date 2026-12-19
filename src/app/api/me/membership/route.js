// GET /api/me/membership — a member reads their own membership in the phone
// app's Membership screen (MEMBER-MEMBERSHIP.1). Auth is the member's own
// Supabase session (withMemberAuth → resolveCustomerContact): it resolves to
// THEIR contacts row, and nothing in the request chooses whose data is read.
// No staff session is involved.
//
// Response: { success: true, data: { studios: [ … ] } }, one entry per studio
// the member holds a membership at (the shape is documented on
// loadMemberMembership, src/lib/member-membership.js). An empty list means
// every read succeeded and found nothing.
//
// A membership that could NOT be read is never an empty list: the route
// answers 503 with a plain sentence and the app shows its retry state. One
// studio or one fact that could not be read comes back marked unknown inside a
// 200 instead.
//
// NOTE (pulse-scope-no-booking): read-only. The payload names no action except
// the pay link a studio's own overdue-payment reminder already holds.

import { NextResponse } from 'next/server'
import { withMemberAuth } from '@/lib/with-member-auth'
import { loadMemberMembership } from '@/lib/member-membership'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withMemberAuth(async ({ contact, db }) => {
  const result = await loadMemberMembership(db, contact.id)
  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: 'We couldn\'t load your membership just now. Please try again.' },
      { status: 503 },
    )
  }
  return NextResponse.json({ success: true, data: { studios: result.studios } })
})
