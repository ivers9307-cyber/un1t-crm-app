// /api/staff-messages — messages from managers and owners to staff (NOTIFCENTRE.1).
//   GET ?location_id=&before=  what was sent at a studio (a manager: their own)
//   POST                       send one
// Both are judged by the role AT that studio, never at the one that is open.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { listSent, sendMessage, sendRefusal, studioAsked, studiosToWriteTo } from '@/lib/staff-notifications/messages'
import { SendMessageSchema, readBefore } from '@/lib/staff-notifications/schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const refuse = ({ status, error }) => NextResponse.json({ success: false, error }, { status })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const locationId = studioAsked(user, new URL(request.url).searchParams.get('location_id'))
  const refusal = sendRefusal(user, locationId)
  if (refusal) return refuse(refusal)
  const before = readBefore(request)
  if (before === undefined) return refuse({ status: 400, error: 'Unknown page.' })
  return NextResponse.json({ success: true, data: { ...(await listSent(db, user, locationId, { before })), location_id: locationId, studios: studiosToWriteTo(user) } })
})

export const POST = withAuth({ permission: null, location: false, schema: SendMessageSchema }, async ({ user, db, input }) => {
  const refusal = sendRefusal(user, input.location_id)
  if (refusal) return refuse(refusal)
  const result = await sendMessage(db, user, input)
  if (result.error) return refuse(result)
  return NextResponse.json({ success: true, data: result.message })
})
