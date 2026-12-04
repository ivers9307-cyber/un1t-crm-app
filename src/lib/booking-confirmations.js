// Booking confirmation send (mig 077).
//
// Fires once at booking creation time, not on a cron. Same
// channel gates as the reminder runner (email_administrative
// opt-out, no-email) and the same merge-tag set. Channels: email
// and WhatsApp (EVENTCONFIRM-WA.1, mig 666 — an approved template
// chosen per event type). The SMS channel was retired with Twilio
// (TWILIO-RETIRE.1), so a legacy 'sms' entry is skipped.
//
// Best-effort: a Postmark / Meta hiccup never breaks the
// customer's "Booking confirmed!" response. Errors land in the
// server logs and the customer sees the on-page confirmation;
// the operator can re-send manually or rely on the reminder
// runner if they spot the gap.
//
// Activity timeline rows go on the contact (kind='event' to
// match mig 074 semantics — these are things that happened,
// not tasks).

import { sendTransactionalEmail, applyMergeTags } from './postmark'
import { logTransactionalWalletState } from './wallet-enforcement'
import { logWarn } from './log'
import { getLocationBranding } from './location-branding'
import { transactionalEmailSuppression, transactionalWhatsappSuppression } from '@/lib/transactional-consent'
import { maybeSendBookingWhatsappConfirm } from '@/lib/automations/booking-whatsapp-confirm'
import { bookingManageUrl } from '@/lib/booking-manage-tokens'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'

// BOOKING.2 — booking_date (YYYY-MM-DD) and start_time (HH:MM:SS) are
// stored as studio-local wall-clock values without timezone semantics
// (the booking's location zone; Europe/Dublin for every UN1T studio).
// The old implementation did `new Date(\`${dateStr}T${timeStr}Z\`)` —
// the trailing `Z` parsed the time as UTC, then
// formatWeekdayShortDateTimeInTZ rendered it in Europe/Dublin which
// in BST (May→Oct) is UTC+1 — adding an hour. 17:00 booking → message
// said 18:00. Don't go through Date at all for the clock time;
// derive only the weekday/date label from a Date and append the
// stored time string verbatim.
//
// Exported so the cancellation email (bookings/[id]/cancel) and the
// reminder runner (event-reminders) render the wall clock the same
// way instead of each re-deriving the (previously buggy) Date-Z parse.
// Zone-free (TZ.7): the date and the time are both printed as stored.
export function fmtBookingTime(dateStr, timeStr) {
  if (!dateStr) return ''
  const timePart = String(timeStr || '').slice(0, 5)  // "17:00"
  // Use noon UTC on the booking date to derive the weekday label, read
  // in UTC: that is the same calendar day, so the label is the stored
  // date's own weekday + day + month in any studio's zone (no time
  // involved). Byte-identical to the Europe/Dublin rendering it replaced.
  try {
    const dayLabel = new Intl.DateTimeFormat('en-IE', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(new Date(`${dateStr}T12:00:00Z`))
    return timePart ? `${dayLabel}, ${timePart}` : dayLabel
  } catch {
    return `${dateStr} ${timePart}`
  }
}

/**
 * W1.S1a — the location merge tags a booking email resolves: {{location_name}}
 * (the sending location's own name) and {{company_name}} (its configured
 * brand: company_settings -> org_settings -> locations.name). The template
 * editor offers both; before this they rendered blank on booking
 * confirmations and event reminders. getLocationBranding never throws.
 * Shared with event-reminders.js.
 * @param {object} db
 * @param {string|null} locationId  the event type's location (the sender)
 * @returns {Promise<{ location_name: string, company_name: string }>}
 */
export async function bookingLocationMergeExtras(db, locationId) {
  const { locationName, companyName } = await getLocationBranding(db, locationId)
  return { location_name: locationName || '', company_name: companyName || '' }
}

/**
 * BOOKINGSELF.1 — {{manage_url}}: the booking's own page (/book/manage/<token>)
 * where the customer can cancel or reschedule, minted on the booking
 * location's customer host. '' when it cannot be built (no signing key, no
 * app URL): the email still goes out, the tag renders empty. Never throws.
 * WhatsApp confirmations cannot carry it: their bodies are fixed, approved
 * Meta templates. Shared with event-reminders.js.
 * @param {object} db
 * @param {string} bookingId
 * @param {string|null} locationId  the event type's location
 * @returns {Promise<string>}
 */
export async function bookingManageMergeUrl(db, bookingId, locationId) {
  try {
    const baseUrl = await resolveCustomerBaseUrl(db, locationId || null)
    return bookingManageUrl(bookingId, { baseUrl }) || ''
  } catch (e) {
    logWarn('booking-confirmation', 'manage link not built; {{manage_url}} renders empty', { bookingId, err: e })
    return bookingManageUrl(bookingId) || ''
  }
}

// Exported for event-reminders.js, which renders the same tag set.
// `options` is applyMergeTags' own: `{ html: false }` for the subject line, so
// the booker's name is escaped in the HTML body and left as written in the
// subject.
export function applyMergeTagsWithExtras(html, contact, extras, options) {
  let out = applyMergeTags(html, contact, {
    location_name: extras.location_name || '',
    company_name: extras.company_name || '',
  }, options)
  out = out.replaceAll('{{event_name}}', extras.event_name || '')
  out = out.replaceAll('{{event_time}}', extras.event_time || '')
  out = out.replaceAll('{{manage_url}}', extras.manage_url || '')
  return out
}

/**
 * Send the booking-confirmation message(s) for a booking.
 * Returns { sent: string[], skipped: string[], failed: string[] }
 * — useful for the booking response so the operator (or the
 * UI in the future) can show "we emailed you a confirmation"
 * vs "couldn't email you, here's a screenshot of the booking".
 *
 * @param {SupabaseClient} db   service-role client
 * @param {string} bookingId
 */
export async function sendBookingConfirmation(db, bookingId) {
  const result = { sent: [], skipped: [], failed: [] }

  // Pull the booking + the event_type's confirmation config + the
  // contact's preferences in one round-trip.
  const { data: booking, error } = await db
    .from('bookings')
    .select(`
      id, contact_id, customer_name, customer_email, customer_phone,
      booking_date, start_time,
      event_types (
        id, name, location_id,
        confirmation_enabled, confirmation_channels,
        confirmation_email_template_id, confirmation_email_subject,
        confirmation_whatsapp_template_id
      ),
      contacts (
        id, first_name, last_name, name, email, phone, wa_phone,
        email_status, wa_status,
        contact_preferences ( email_administrative, whatsapp_administrative )
      )
    `)
    .eq('id', bookingId)
    .single()

  if (error || !booking) {
    result.failed.push(`load:${error?.message || 'booking_not_found'}`)
    return result
  }

  const ev = booking.event_types
  if (!ev?.confirmation_enabled) {
    result.skipped.push('confirmation_disabled')
    return result
  }
  const channels = Array.isArray(ev.confirmation_channels) ? ev.confirmation_channels : []
  if (channels.length === 0) {
    result.skipped.push('no_channels_configured')
    return result
  }

  const ctx = {
    eventName: ev.name,
    locationId: ev.location_id,
    emailTemplateId: ev.confirmation_email_template_id,
    emailSubject: ev.confirmation_email_subject,
    whatsappTemplateId: ev.confirmation_whatsapp_template_id,
  }

  // INTEG-C3 — transactional sends are NEVER blocked by billing: this
  // only logs (loudly at/below the −€10 grace floor) so ops can see a
  // tier-pinned location confirming bookings on credit. Fire-and-forget
  // — the helper swallows everything and the promise never rejects.
  logTransactionalWalletState(db, ev.location_id, 'email_send')

  for (const channel of channels) {
    try {
      let outcome
      if (channel === 'email') outcome = await sendEmailConfirmation(db, booking, ctx)
      else if (channel === 'whatsapp') outcome = await sendWhatsappConfirmation(db, booking, ctx)
      else outcome = { status: 'skipped', reason: `unsupported_channel:${channel}` }

      if (outcome.status === 'sent') result.sent.push(channel)
      else if (outcome.status === 'skipped') result.skipped.push(`${channel}:${outcome.reason}`)
    } catch (e) {
      logWarn('booking-confirmation', `${channel} failed`, { bookingId, err: e })
      result.failed.push(`${channel}:${e.message}`)
    }
  }

  return result
}

async function sendEmailConfirmation(db, booking, ctx) {
  if (!ctx.emailTemplateId) {
    throw new Error('Confirmation channel=email but no template configured on the event type')
  }

  const c = booking.contacts
  // LOCCOMMS.5 — 'unsubscribed' is deliberately NOT a suppressor here. This is
  // a TRANSACTIONAL send: someone who booked a class must get the confirmation
  // regardless of whether they left a marketing list. The email_administrative
  // flag is the correct control.
  //
  // EVENT-CONSENT.1 moved the rule into transactional-consent.js — this path
  // was one of three copies, and a fourth sender (race-confirmations) had no
  // copy at all. Behaviour here is unchanged, byte for byte in its reasons.
  const suppression = transactionalEmailSuppression(c)
  if (suppression) return { status: 'skipped', reason: suppression }

  // The template is read at the booking type's OWN studio, like the WhatsApp
  // leg below: the pointer is a plain foreign key, so a template held by
  // another studio reads as a missing one (the booking itself is unaffected).
  if (!ctx.locationId) throw new Error('Email template not found')
  const { data: tpl } = await db
    .from('email_templates')
    .select('subject, html_content')
    .eq('id', ctx.emailTemplateId)
    .eq('location_id', ctx.locationId)
    .single()
  if (!tpl) throw new Error('Email template not found')

  const to = booking.contacts?.email || booking.customer_email
  if (!to) return { status: 'skipped', reason: 'no_email_address' }

  const mergeContact = booking.contacts || {
    name: booking.customer_name,
    first_name: booking.customer_name?.split(' ')[0],
    email: booking.customer_email,
    phone: booking.customer_phone,
  }

  const extras = {
    ...(await bookingLocationMergeExtras(db, ctx.locationId)),
    event_name: ctx.eventName,
    event_time: fmtBookingTime(booking.booking_date, booking.start_time),
    manage_url: await bookingManageMergeUrl(db, booking.id, ctx.locationId),
  }

  const rawSubject =
    (tpl.subject?.trim() || ctx.emailSubject?.trim() || `Booking confirmed: ${ctx.eventName}`)
  const subject = applyMergeTagsWithExtras(rawSubject, mergeContact, extras, { html: false })
  const htmlBody = applyMergeTagsWithExtras(tpl.html_content || '', mergeContact, extras)

  await sendTransactionalEmail({
    to,
    subject,
    htmlBody,
    contactId: booking.contact_id || null,
    locationId: ctx.locationId,
    tag: 'booking-confirmation',
  })
  return { status: 'sent' }
}

// EVENTCONFIRM-WA.1 — the WhatsApp leg. A booking arrives from a web form,
// so there is no 24h window: it has to be an APPROVED template (UTILITY, since
// Meta refuses MARKETING on transactional paths). The operator picks it per
// event type; its body variables fill positionally — {{1}} first name,
// {{2}} day + time, {{3}} event name — and a template with fewer variables
// just takes the first N. The send itself (feature gate, phone
// normalisation, APPROVED check, wa_phone backfill, inbox log) is the /start
// funnel's helper, so the two paths cannot drift.
async function sendWhatsappConfirmation(db, booking, ctx) {
  if (!ctx.whatsappTemplateId) return { status: 'skipped', reason: 'no_template_configured' }

  const c = booking.contacts
  if (!c?.id) return { status: 'skipped', reason: 'no_contact' }
  const suppression = transactionalWhatsappSuppression(c)
  if (suppression) return { status: 'skipped', reason: suppression }

  const { data: tpl, error: tplErr } = await db
    .from('whatsapp_templates')
    .select('name, status, components')
    .eq('id', ctx.whatsappTemplateId)
    .eq('location_id', ctx.locationId)
    .maybeSingle()
  if (tplErr) throw new Error(`template read failed: ${tplErr.message}`)
  if (!tpl) return { status: 'skipped', reason: 'template_not_found' }

  const body = (tpl.components || []).find((x) => x?.type === 'BODY')
  const varCount = new Set(String(body?.text || '').match(/\{\{\d+\}\}/g) || []).size
  const firstName = c.first_name || (c.name ? c.name.split(' ')[0] : '') || booking.customer_name?.split(' ')[0] || 'there'
  const params = [firstName, fmtBookingTime(booking.booking_date, booking.start_time), ctx.eventName || '']
    .slice(0, varCount)

  const res = await maybeSendBookingWhatsappConfirm({
    db,
    locationId: ctx.locationId,
    contact: { id: c.id, first_name: c.first_name, name: c.name, phone: c.wa_phone || c.phone || booking.customer_phone, wa_phone: c.wa_phone },
    templateName: tpl.name,
    bodyParams: params,
  })
  if (res.sent) return { status: 'sent' }
  // The helper swallows its own send errors and reports them as a reason; a
  // failed SEND is a failure, every other reason is a skip (nothing to send).
  if (res.reason === 'send_failed') throw new Error('WhatsApp send failed')
  return { status: 'skipped', reason: res.reason }
}
