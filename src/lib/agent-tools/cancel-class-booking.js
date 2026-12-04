// MCPWRITES.3 — `cancel_class_booking`: cancel a member's booking for a class,
// the way staff do. "Follow the platform standard" (Richard, 30 Nov 2026): the
// cancel goes to the class's platform and ITS rules decide. Glofox refuses a
// cancel its own rules do not allow; un1t.online applies its window, and the
// studio's fee rules then do what they do for any staff cancel. There is no
// second-confirmation step here, because staff have none.
// After a un1t.online cancel the answer says when those fee rules will apply a
// late fee or a lost credit. It never charges, waives or changes a fee.
// The member's booking is found by member and class (live at Glofox).
// Gate: Contacts at the booking studio. The contact must be readable.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { classBookingGate, classAtStudio, contactInReach, describeClass, settle, ONE_AT_A_TIME } from './_class-booking.js'
import { staffCancelClass } from '@/lib/staff-class-bookings'

function lateCancelSentence(note) {
  if (!note) return null
  if (note.unreadable) return 'Whether a late-cancellation fee applies could not be checked. Look at Class fees in the CRM.'
  if (!note.applies) return null
  return note.penalty === 'fee'
    ? `This was a late cancellation. Under the studio's fee rules a late fee of €${(note.amount_cents / 100).toFixed(2)} may be charged to the member.`
    : 'This was a late cancellation. Under the studio\'s rules the class credit used for it is not given back.'
}

export default defineTool({
  name: 'cancel_class_booking',
  title: 'Cancel class booking',
  description: 'Cancels a member\'s booking for a class at the studio (contact id from search_contacts, class id from '
    + 'get_classes). The booking platform\'s own rules apply, as for a cancel made by staff in the CRM: it may refuse a '
    + 'late cancellation, and at some studios a late cancellation leads to a fee or a lost credit, which the answer '
    + 'says. It never waives, charges or refunds anything and does not message the member. This changes a real '
    + 'booking: confirm the member, the class and its time with the user first. ' + ONE_AT_A_TIME,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('The studio the class runs at; omit for the default studio.'),
    contact_id: uuidLike.describe('The member (search_contacts).'),
    occurrence_id: uuidLike.describe('The class they are booked into (the id get_classes returns).'),
  }),
  gate: (user, studioId) => classBookingGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, zone, nowMs } = ctx
    await contactInReach(db, user, input.contact_id, ctx)
    const klass = await classAtStudio(db, studio, input.occurrence_id)
    const r = settle(await staffCancelClass(db, user, { locationId: studio.id, contactId: input.contact_id, klass, nowMs }))
    const late = lateCancelSentence(r.late_cancel)
    return {
      cancelled: true,
      class: describeClass(klass, zone),
      platform: klass.platform,
      ...(late ? { late_cancellation: late } : {}),
      note: 'The member has not been told.',
    }
  },
})
