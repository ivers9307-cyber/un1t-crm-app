// POST /api/un1t-online/classes/cancel — UN1TWRITE.14.
//
// Cancel a contact's un1t.online booking from the staff Book panel. Same gate
// as the book route; the booking must be THIS contact's at THIS studio in the
// mirror (un1t_bookings), else 404. Then the `cancel` primitive (an empty
// body, never a refund flag) with origin 'staff' and the actor. UN1TMOVE.2:
// the primitive refuses a booking moved inside the late-cancel window (and
// refuses when it cannot tell), answered here as a 409 in staff words.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { gateUn1tStaffBooking, staffWriteAnswer, UN1T_STAFF_COPY, findUn1tStaffBooking } from '@/lib/un1t-staff-booking'
import { Un1tSettingsReadError } from '@/lib/un1t-online-settings'
import { bookingOpsFor } from '@/lib/booking-ops'

export const runtime = 'nodejs'
export const maxDuration = 120

const Schema = z.object({
  contact_id: uuidLike,
  location_id: uuidLike,
  booking_id: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Must be a un1t.online booking id'),
})

// Sign-in only: every check stays below in its old order with its old
// answers (body 400, then gateUn1tStaffBooking at the body's studio). What
// is written to un1t.online is unchanged. A signed-out call answers
// withAuth's 401 'Unauthorized' (was 'Unauthorised').
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  const b = validation.data

  const gate = await gateUn1tStaffBooking(db, user, { locationId: b.location_id, contactId: b.contact_id })
  if (!gate.ok) return NextResponse.json({ success: false, error: gate.error }, { status: gate.status })

  // MCPWRITES.3 — the lookup lives in findUn1tStaffBooking, shared with the staff MCP tool.
  const found = await findUn1tStaffBooking(db, { locationId: b.location_id, un1tUserId: gate.un1tUserId, bookingId: b.booking_id })
  if (!found.ok) return NextResponse.json({ success: false, error: 'Could not read the booking just now. Try again.' }, { status: 503 })
  const booking = found.booking
  if (!booking) return NextResponse.json({ success: false, error: 'Booking not found' }, { status: 404 })

  let r
  try {
    // BOOKINGOPS.1 — through the shared booking layer.
    r = await bookingOpsFor('un1t_online').cancel({ db }, {
      locationId: b.location_id, contactId: b.contact_id, un1tUserId: gate.un1tUserId, bookingId: b.booking_id,
      origin: 'staff', actor: { id: user.id },
    })
  } catch (err) {
    if (err instanceof Un1tSettingsReadError) return NextResponse.json({ success: false, error: UN1T_STAFF_COPY.settingsUnreadable }, { status: 503 })
    throw err
  }
  const { status, body } = staffWriteAnswer(r, { op: 'cancel' })
  return NextResponse.json(body, { status })
})
