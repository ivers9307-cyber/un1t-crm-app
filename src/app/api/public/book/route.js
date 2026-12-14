import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { recordContactIp, requestAddress } from '@/lib/contact-ip-log'
import { validateBody, uuidLike } from '@/lib/validate'
import { validateCustomResponses } from '@/lib/booking-validation'
import { logWarn, logError } from '@/lib/log'
import { createBooking } from '@/lib/bookings-write'
import { publicBookingRefusal } from '@/lib/public-booking-limits'
import { stampFirstTouchSource } from '@/lib/contact-first-touch-source'
import { refuseUnlessHuman } from '@/lib/turnstile'

export const runtime = 'nodejs'

const BookingSchema = z.object({
  event_type_id: uuidLike,
  booking_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  start_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM'),
  customer_name: z.string().min(1).max(200),
  customer_email: z.string().email().max(320),
  customer_phone: z.string().max(50).nullable().optional(),
  custom_responses: z.record(z.string(), z.unknown()).optional(),
  source: z.string().max(50).optional(),
  // CONSENT.4 — soft opt-in for marketing comms. Defaulted true
  // client-side; missing/undefined here is treated as true to
  // preserve back-compat for any older form deployments still in
  // a customer's browser cache.
  marketing_consent: z.boolean().optional(),
  // ADS-REPORT.2 — optional first-touch ad-click attribution captured by the
  // /start funnel from the landing URL's UTM/meta_ad_id params. Low-trust:
  // sanitised + length-capped before it ever reaches the DB (see below).
  attribution: z.object({
    utm_campaign: z.string().max(200).optional(),
    utm_content: z.string().max(200).optional(),
    utm_term: z.string().max(200).optional(),
    // UTMSOURCE.1 — measurement only, never an ad signal. The /start funnel
    // has sent both since TRIALLEAK.1; this schema used to strip them.
    utm_source: z.string().max(200).optional(),
    utm_medium: z.string().max(200).optional(),
    ad_provider: z.string().max(50).optional(),
    ad_external_id: z.string().max(200).optional(),
  }).optional(),
})

// POST /api/public/book — Public: create a booking
// No auth required — this is called from the public booking page
// The database trigger (handle_new_booking) automatically:
//   1. Creates or finds the contact
//   2. Creates a deal at "New Lead" stage
//   3. Fires the event's webhook URL (for external automations)
export async function POST(request) {
  const db = createServerClient()

  const ip = getClientIp(request)

  const validation = await validateBody(request, BookingSchema)
  if (!validation.ok) return validation.response
  // TURNSTILE.1 — bot check before anything is written (src/lib/turnstile.js).
  const notHuman = await refuseUnlessHuman(request, 'book')
  if (notHuman) return notHuman
  const body = validation.data

  // Look up event to calculate end_time and validate custom_responses
  // against the event's declared custom_fields. Tier 2 of the Calendly
  // alignment — previously we accepted any shape because Zod only
  // validated the wrapper.
  // Mig 144 (GLOFOX3.2): also pull create_in_glofox + location_id so
  // we can fire the opt-in CRM → Glofox push after the booking lands.
  // BOOKINGSELF.1: plus the slot rules (availability, buffer, max advance,
  // the studio zone) so findBookableSlot judges the requested time below.
  const { data: event } = await db.from('event_types')
    .select('id, name, active, duration_minutes, buffer_minutes, availability, max_advance_days, custom_fields, create_in_glofox, location_id, locations:location_id ( timezone )')
    .eq('id', body.event_type_id)
    .single()

  // A booking type that is switched off takes no bookings, as on every public
  // read of it and in the WhatsApp Flow (createEventBooking): the same answer
  // as an unknown type.
  if (!event || event.active === false) {
    return NextResponse.json({ success: false, error: 'Event type not found' }, { status: 404 })
  }

  // 5 booking attempts per IP per 15 minutes — generous enough that a real
  // user retrying after a typo or a lost slot won't hit it, tight enough
  // that scripted booking spam is throttled.
  // SAAS-6: tenant-keyed (the event's location) — one tenant's booking
  // traffic can never consume another tenant's window for the same IP.
  // Runs after the event lookup (a single indexed read, the same cost
  // class as the limiter RPC itself); malformed/unknown submissions
  // 400/404 above without consuming the window.
  const limit = await checkRateLimit(db, `book:${event.location_id}:${ip}`, { max: 5, windowMs: 15 * 60_000 })
  if (!limit.allowed) {
    return rateLimitResponse(limit, 'Too many booking attempts. Please wait a few minutes and try again.')
  }

  // Validate custom_responses against the event's custom_fields:
  //   - required fields must be non-empty
  //   - dropdown / radio fields: value must be in options[]
  //   - checkbox fields: must be boolean (or 'true'/'false' strings)
  // Unknown response keys (fields removed from the event since the
  // booking form was loaded) are tolerated rather than rejected so a
  // mid-flight schema change doesn't break the customer's booking.
  const customFieldsErr = validateCustomResponses(event.custom_fields, body.custom_responses)
  if (customFieldsErr) {
    return NextResponse.json({ success: false, error: customFieldsErr, field: 'custom_responses' }, { status: 400 })
  }

  // The daily budgets and the held-bookings ceiling of the public form
  // (src/lib/public-booking-limits.js), after the cheap refusals above so a
  // mistyped form spends nothing from them.
  const overLimit = await publicBookingRefusal(db, { event, ip, email: body.customer_email, phone: body.customer_phone || null })
  if (overLimit?.reason === 'budget') {
    return rateLimitResponse(overLimit.limit, 'Too many booking attempts today. Please try again tomorrow, or contact us and we will book you in.')
  }
  if (overLimit?.reason === 'held') {
    return NextResponse.json({ success: false, error: 'You already have upcoming bookings for this. Please change or cancel one of them, or contact us and we will help.' }, { status: 409 })
  }

  // BOOKINGSELF.1 — the requested time must be one the widget would offer
  // right now: inside the day's availability window, on the duration +
  // buffer grid, within max_advance_days, not past on the studio's clock,
  // not blocked and not overlapping another confirmed/completed booking.
  // findBookableSlot is the ONE check, shared with the customer reschedule
  // (/api/public/booking-manage/[token]/reschedule). Before it this route
  // checked only the overlap, so a scripted POST could book outside opening
  // hours or months ahead. An unreadable occupancy read fails closed.
  // BOOKONE.1 — the shared create (src/lib/bookings-write.js) runs that
  // check and inserts; the database refuses an overlap that slips between
  // the two (mig 842), answered as the same 409.
  const created = await createBooking(db, {
    event,
    date: body.booking_date,
    startTime: body.start_time,
    customer: { name: body.customer_name, email: body.customer_email, phone: body.customer_phone || null },
    customResponses: body.custom_responses || {},
    source: body.source || 'booking_page',
  })
  if (!created.ok) {
    if (created.code === 'slot_check_failed') {
      logError('booking', 'slot check failed', { err: created.error, eventTypeId: body.event_type_id })
      return NextResponse.json({ success: false, error: 'We could not check that time. Please try again.' }, { status: 500 })
    }
    if (created.code === 'insert_failed') {
      return NextResponse.json({ success: false, error: created.error?.message || 'Could not create the booking.' }, { status: 400 })
    }
    return NextResponse.json({ success: false, error: 'This time slot is no longer available' }, { status: 409 })
  }
  const data = created.booking

  // CONSENT.4 — soft opt-in for marketing. The handle_new_booking
  // trigger has already created/matched a contact for this email +
  // location, so look it up and apply the form's consent value.
  // ClassPass contacts are skipped server-side by the helper. Best-
  // effort: a consent-write hiccup never breaks the booking response.
  try {
    const consent = body.marketing_consent !== false  // default true
    const { data: c } = await db.from('contacts')
      .select('id')
      .eq('email', body.customer_email.toLowerCase().trim())
      .eq('location_id', event.location_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (c?.id) {
      const { applyFormMarketingConsent } = await import('@/lib/marketing-consent')
      await applyFormMarketingConsent(db, {
        contactId: c.id,
        consent,
        source:    'booking_form',
        ipAddress: ip,
        locationId: event.location_id,
      })
    }
  } catch (e) {
    logWarn('booking', `marketing consent write error`, { err: e })
  }

  // Fire booking_created + first_booking triggers for active
  // sequences. Best-effort — a sequence misconfig must never break
  // the booking response. The helpers themselves swallow + log
  // errors internally. first_booking checks prior bookings count
  // server-side and short-circuits when not the first.
  try {
    const { triggerSequencesForBooking, triggerSequencesForFirstBooking } = await import('@/lib/sequences')
    await triggerSequencesForBooking(data.id)
    await triggerSequencesForFirstBooking(data.id)
  } catch (e) {
    logWarn('booking', `sequence trigger error`, { err: e })
  }

  // Fire the per-event_type confirmation message (mig 077). Best-
  // effort: a Postmark hiccup never breaks the customer's
  // success response; the on-page confirmation still shows. The
  // helper writes its own activity row + handles channel gates.
  let confirmation = null
  try {
    const { sendBookingConfirmation } = await import('@/lib/booking-confirmations')
    confirmation = await sendBookingConfirmation(db, data.id)
  } catch (e) {
    logWarn('booking', `confirmation send error`, { err: e })
  }

  // Attribute /start (source='meta_book') leads so the funnel is measurable,
  // mirroring /free-class: stamp lead_source + apply a campaign tag. Values are
  // hard-coded server-side (gated on source), so the client can't inject them.
  // Best-effort; never blocks the booking.
  try {
    if (body.source === 'meta_book' && data?.contact_id) {
      await db.from('contacts').update({ lead_source: 'meta_book' }).eq('id', data.contact_id).is('lead_source', null)
      const { writeContactTag } = await import('@/lib/contact-tags')
      await writeContactTag(db, { contactId: data.contact_id, locationId: data.location_id, tag: 'stillorgan-start' })
    }
  } catch (e) { logWarn('book', 'meta_book attribution failed', { err: e }) }

  // UTMSOURCE.1 — first-touch utm_source / utm_medium (mig 837). Before the ad
  // stamp below, which sets attributed_at for this same visit. Never throws.
  if (data?.contact_id) await stampFirstTouchSource(db, data.contact_id, body.attribution, { module: 'book' })

  // IPLOG.1 — the address this person used, on their contact's IP log. Never throws.
  if (data?.contact_id) await recordContactIp(db, { contactId: data.contact_id, locationId: event.location_id, action: 'booking', detail: event.name, ...requestAddress(request) })

  // ADS-REPORT.2 — first-touch ad-click attribution (stamp-if-null). Marketing
  // params are low-trust: sanitised + length-capped. Only stamp when a real ad
  // signal is present so organic /start visitors never get ad_provider='meta'.
  try {
    if (data?.contact_id) {
      const a = body.attribution || {}
      const patch = {}
      for (const k of ['utm_campaign', 'utm_content', 'utm_term', 'ad_external_id']) {
        if (a[k] && String(a[k]).length <= 200) patch[k] = String(a[k])
      }
      if (Object.keys(patch).length) {
        if (a.ad_provider && String(a.ad_provider).length <= 50) patch.ad_provider = String(a.ad_provider)
        patch.attributed_at = new Date().toISOString()
        await db.from('contacts').update(patch).eq('id', data.contact_id).is('ad_external_id', null)
      }
    }
  } catch (e) { logWarn('attribution', 'utm persist failed', { err: e }) }

  // CAPI: /start consult bookings emit website Lead + Schedule (booking-keyed
  // event_ids so retries dedupe at Meta). meta_book only — this route serves
  // every public booking page. Dataset gating lives in the helper.
  try {
    if (body.source === 'meta_book') {
      const { sendWebsiteConversion } = await import('@/lib/meta-capi')
      const capi = {
        locationId: data.location_id,
        email: data.customer_email,
        phone: data.customer_phone,
        eventSourceUrl: 'https://www.un1tdublin.com/start',
        contentName: event.name || 'Consultation',
      }
      await sendWebsiteConversion(db, { ...capi, eventName: 'Lead', eventId: `bookinglead-${data.id}` })
      await sendWebsiteConversion(db, { ...capi, eventName: 'Schedule', eventId: `booking-${data.id}` })
    }
  } catch (e) { logWarn('book', 'capi events failed', { err: e }) }

  // Campaign WhatsApp confirmation (the /start funnel sends source='meta_book').
  // Best-effort; never blocks the booking response. UTILITY template; Dublin
  // day/time formatted the same way as the email confirmation.
  // EVENTCONFIRM-WA.1 — skipped when the event type's own confirmation already
  // went out on WhatsApp above, so a /start booker never gets it twice.
  try {
    const alreadyWhatsapped = Array.isArray(confirmation?.sent) && confirmation.sent.includes('whatsapp')
    if (body.source === 'meta_book' && data?.contact_id && !alreadyWhatsapped) {
      const { fmtBookingTime } = await import('@/lib/booking-confirmations')
      const { maybeSendBookingWhatsappConfirm } = await import('@/lib/automations/booking-whatsapp-confirm')
      const { data: c } = await db.from('contacts')
        .select('id, first_name, name, phone, wa_phone').eq('id', data.contact_id).maybeSingle()
      if (c) {
        const firstName = c.first_name || (c.name ? c.name.split(' ')[0] : '') || 'there'
        const whenLabel = fmtBookingTime(data.booking_date, data.start_time)
        await maybeSendBookingWhatsappConfirm({
          db, locationId: data.location_id, contact: c,
          purpose: 'consult_confirmed', bodyParams: [firstName, whenLabel],
        })
      }
    }
  } catch (e) { logWarn('book', 'whatsapp confirm failed', { err: e }) }

  // GLOFOX3.2 (mig 144). When the event_type is opted in, push the
  // booking customer to Glofox in create-and-trial mode. The
  // handle_new_booking trigger has already created (or matched) the
  // contact row by email + location_id, so we look it up and feed
  // it to the orchestrator. Best-effort, fire-and-forget — never
  // blocks the booking response. Failures land in
  // glofox_push_events for the operator's Review tab (mig 143).
  if (event.create_in_glofox && body.customer_email) {
    ;(async () => {
      try {
        const { findOrCreateGlofoxMember } = await import('@/lib/glofox-push')
        // Find the contact the trigger just upserted. Match on
        // email + location_id so we don't pick up a same-email
        // contact at a different studio.
        let contactQuery = db.from('contacts')
          .select('id, name, email, first_name, last_name, phone, dob, location_id, glofox_member_id')
          .eq('email', body.customer_email.toLowerCase().trim())
          .order('created_at', { ascending: false })
          .limit(1)
        if (event.location_id) contactQuery = contactQuery.eq('location_id', event.location_id)
        const { data: contact } = await contactQuery.maybeSingle()
        if (!contact) {
          logWarn('booking.glofox', `no contact found for ${body.customer_email} after booking ${data.id}`)
          return
        }
        // handle_new_booking only writes `name` (not split into
        // first/last). Glofox /2.0/register insists on both, so
        // we split out of name here as a fallback. The booking-
        // form input already has the customer's full name in one
        // field — splitting on whitespace covers the common case;
        // single-word names get a "—" last_name placeholder.
        let { first_name, last_name } = contact
        if ((!first_name || !last_name) && (contact.name || body.customer_name)) {
          const full = (contact.name || body.customer_name).trim().split(/\s+/)
          first_name = first_name || full[0] || ''
          last_name = last_name || (full.slice(1).join(' ') || '—')
        }
        await findOrCreateGlofoxMember({
          db,
          locationId: contact.location_id,
          contact: { ...contact, first_name, last_name },
          source: 'booking_form',
          createIfMissing: true,
          attachTrial: true,
        })
      } catch (e) {
        logWarn('booking.glofox', `push failed for ${body.customer_email}`, { err: e })
      }
    })()
  }

  return NextResponse.json({
    success: true,
    data,
    confirmation,
    message: 'Booking confirmed! You will receive a confirmation shortly.'
  })
}
