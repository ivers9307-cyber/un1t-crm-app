// MCPWRITES.3 — `book_class`: book a member into a class, the way staff do
// from the CRM's Book panel (Richard, 30 Nov 2026). The class's own platform
// does the booking through the staff code path (src/lib/staff-class-bookings.js
// → bookingOpsFor): it takes the credit, checks capacity and refuses when it
// must. This tool adds no rule and gives nothing: no credit, no trial, no
// payment. "Already booked" is success.
// Gate: Contacts at the booking studio. The contact must be readable.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { classBookingGate, classAtStudio, contactInReach, describeClass, settle, ONE_AT_A_TIME } from './_class-booking.js'
import { staffBookClass } from '@/lib/staff-class-bookings'

export default defineTool({
  name: 'book_class',
  title: 'Book class',
  description: 'Books a member into a class at the studio (contact id from search_contacts, class id from get_classes). '
    + 'The booking platform takes one of the member\'s credits and refuses if they have none or the class cannot take '
    + 'them; its own words come back. It never adds credits, starts a trial or takes payment, and it does not message '
    + 'the member. This changes a real booking: confirm the member, the class and its time with the user first. '
    + ONE_AT_A_TIME,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('The studio the class runs at; omit for the default studio.'),
    contact_id: uuidLike.describe('The member (search_contacts).'),
    occurrence_id: uuidLike.describe('The class (the id get_classes returns).'),
  }),
  gate: (user, studioId) => classBookingGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, zone, nowMs } = ctx
    await contactInReach(db, user, input.contact_id, ctx)
    const klass = await classAtStudio(db, studio, input.occurrence_id, { mustBeAhead: true, nowMs })
    const r = settle(await staffBookClass(db, user, { locationId: studio.id, contactId: input.contact_id, klass }))
    return {
      booked: true,
      already_booked: r.already_booked === true,
      class: describeClass(klass, zone),
      platform: klass.platform,
      note: 'The member has not been told. Send them a confirmation yourself if they should have one.',
    }
  },
})
