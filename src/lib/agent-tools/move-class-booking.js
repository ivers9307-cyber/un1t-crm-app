// MCPWRITES.3 — `move_class_booking`: move a member's booking to another
// class, the way the CRM's Move button does. Only where the platform has a
// one-step move (un1t.online, Hatch Street), with its late-move rule applied
// by the staff code path. At a Glofox studio a move is a cancel and then a
// booking; this tool REFUSES there and never chains the two, because a cancel
// that works followed by a booking that is refused loses the member's place.
// Gate: Contacts at the booking studio. The contact must be readable.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { classBookingGate, classAtStudio, contactInReach, describeClass, settle, ONE_AT_A_TIME } from './_class-booking.js'
import { staffMoveClass } from '@/lib/staff-class-bookings'

export default defineTool({
  name: 'move_class_booking',
  title: 'Move class booking',
  description: 'Moves a member\'s booking from one class to another at the same studio (class ids from get_classes), '
    + 'where the studio\'s booking platform has a one-step move. The platform\'s own rules apply: close to the class '
    + 'it may only allow a move to another class the same day. At a studio without a one-step move this is refused: '
    + 'cancel the one class and book the other as two separate steps, each when the user asks. It does not message '
    + 'the member. This changes a real booking: confirm the member and both classes with the user first. '
    + ONE_AT_A_TIME,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('The studio both classes run at; omit for the default studio.'),
    contact_id: uuidLike.describe('The member (search_contacts).'),
    from_occurrence_id: uuidLike.describe('The class they are booked into now.'),
    to_occurrence_id: uuidLike.describe('The class to move them to.'),
  }),
  gate: (user, studioId) => classBookingGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, zone, nowMs } = ctx
    if (input.from_occurrence_id === input.to_occurrence_id) {
      throw new ToolRefusal('invalid_input', 'The two classes are the same.')
    }
    await contactInReach(db, user, input.contact_id, ctx)
    const from = await classAtStudio(db, studio, input.from_occurrence_id)
    const to = await classAtStudio(db, studio, input.to_occurrence_id, { mustBeAhead: true, nowMs })
    settle(await staffMoveClass(db, user, { locationId: studio.id, contactId: input.contact_id, from, to, nowMs }))
    return {
      moved: true,
      from: describeClass(from, zone),
      to: describeClass(to, zone),
      note: 'The member has not been told.',
    }
  },
})
