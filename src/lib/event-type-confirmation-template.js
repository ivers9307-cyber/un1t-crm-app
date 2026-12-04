// A booking type's confirmation email template is one of the booking type's
// OWN studio's templates.
//
// event_types.confirmation_email_template_id is a plain foreign key to
// email_templates(id) (mig 077): the database does not bind the template to
// the booking type's studio, and the routes that write it run on the service
// role. So the two writers (POST /api/bookings/event-types and PUT
// /api/bookings/event-types/[id]) ask here before they save, for a session and
// an organisation API key alike. The booking-type form only ever offers the
// studio's own templates (GET /api/templates?location_id=), so a legitimate
// save always passes. Same rule as race_events (EVENTS-EMAILCFG.1), and
// sendBookingConfirmation reads the template at the studio too, so a pointer
// saved before this rule cannot send another studio's template either.

export const TEMPLATE_NOT_AT_STUDIO = 'Choose an email template from this studio.'

/**
 * @param {object} db  service-role client
 * @param {{ templateId?: string|null, locationId?: string|null }} args  the template named and the booking type's studio
 * @returns {Promise<null | { status: number, error: string }>} null when the pointer may be saved (or none was sent)
 */
export async function confirmationEmailTemplateRefusal(db, { templateId, locationId }) {
  if (!templateId) return null
  if (!locationId) return { status: 400, error: TEMPLATE_NOT_AT_STUDIO }
  const { data, error } = await db
    .from('email_templates')
    .select('id')
    .eq('id', templateId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (error) return { status: 500, error: 'Could not check the email template.' }
  return data ? null : { status: 400, error: TEMPLATE_NOT_AT_STUDIO }
}
