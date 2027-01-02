// /api/schedule/handovers — handover notes at one studio (HANDOVER.1).
//   GET ?location_id=   the open notes, and what the caller may do there
//       &earlier=1      also the ones off the list, from the last 30 days
//   POST                leave one
// Who may do what is judged at THAT studio (src/lib/shift-handovers.js).
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { AddHandoverSchema, addHandover, handoverAnswer, listHandovers } from '@/lib/shift-handovers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const params = new URL(request.url).searchParams
  const locationId = params.get('location_id')
  if (!uuidLike.safeParse(locationId).success) {
    return NextResponse.json({ success: false, error: 'Choose a studio.' }, { status: 400 })
  }
  return NextResponse.json(...handoverAnswer(await listHandovers(db, user, locationId, { earlier: params.get('earlier') === '1' })))
})

export const POST = withAuth({ permission: null, location: false, schema: AddHandoverSchema }, async ({ user, db, input }) => (
  NextResponse.json(...handoverAnswer(await addHandover(db, user, input)))
))
