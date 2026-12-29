// GET loads the host's own event for the edit form; PUT applies edits (every
// field) and PATCH applies only the fields it names (the staff app).
// host_id === session.host.id or 404. (HOST-PORTAL.3)
// HOSTAUTOPUB.1 — an edit never changes the status: a published event stays
// published whatever changes (the re-review transition is gone).
// HOSTSTUDIONOTICE.1 — after a saved edit to a PUBLISHED event that links it to
// a studio, moves it to another, or makes it use its studio for longer, the
// org's admins are TOLD (push + email). Never a check: fire-and-forget, after
// the save, and a failed notice never changes the response.
// DELETE hard-deletes the host's own event, but ONLY when it is not published
// (unpublish first — closes the register-vs-delete race) AND has zero
// registrations — paid registrations mean money. (HOST-PORTAL.10; since REFUNDCANCEL.2 a host
// refunds their own entries one at a time from the attendee list, never by deleting an event.)
import { NextResponse } from 'next/server'
import { getCurrentHost } from '@/lib/host-auth'
import { getHostSession } from '@/lib/app-host-auth'
import { hostEventFormInitial } from '@/lib/host-event-form-initial'
import { createServerClient } from '@/lib/supabase'
import { HostEventSchema, studioUseGrew, studioHoursGrowth, studioChangesFromInput } from '@/lib/host-events'
import { eventSlug, uniqueEventSlug, shouldRederiveSlug } from '@/lib/event-slug'
import { publishChecks, publishBlockedBody, saveMakesChargeable } from '@/lib/event-publish-checks'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'
import { syncEventSessions, judgeSessions, sessionsFromWaves } from '@/lib/event-sessions'
import { hostOwnsSeries } from '@/lib/event-series'
import { judgeVenueStudio } from '@/lib/event-venue-studio'
import { notifyAdminsEventStudioChange } from '@/lib/host-notifications'
import { loadEventHoldMinutes } from '@/lib/event-hold'
import { logError, logWarn } from '@/lib/log'
import { readStudioLock, STUDIO_LOCKED_MESSAGE, readFeeDeleteBlock, removeUnrecordedFees, isFeeDeleteRefusal, EVENT_FEE_ON_RECORD_MESSAGE } from '@/lib/host-hire-fee-lock'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function loadOwn(db, session, id) {
  const { data } = await db
    .from('race_events')
    .select('id, host_id, location_id, status, kind, name, slug, description, race_date, registration_opens_at, registration_closes_at, allowed_team_sizes, non_member_fee_cents, hero_image_url, accent_hex, venue_name, venue_address, venue_location_id, confirmation_email_subject, confirmation_email_intro, reminder_email_subject, reminder_email_intro, rating_email_subject, rating_email_intro, series_id, pricing_tiers, registration_questions, duration_minutes, phone_required, submitted_at, reviewed_at, active, member_pricing_enabled, member_fee_cents, charity_enabled, charity, race_waves ( id, start_time, capacity, label, display_order ), locations:location_id ( is_host_anchor )')
    .eq('id', id)
    .maybeSingle()
  if (!data || data.host_id !== session.host.id) return null
  return data
}

export async function GET(_request, props) {
  const params = await props.params
  const session = await getCurrentHost()
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  const db = createServerClient()
  const event = await loadOwn(db, session, params.id)
  if (!event) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  // HOSTSERIES.1 — the form reads sessions (HH:MM), not raw waves.
  // SLUGFREEZE.1 — the three facts the slug rule reads stay server-side.
  const {
    race_waves: waves, location_id: _locationId, submitted_at: _submittedAt, reviewed_at: _reviewedAt, locations: _location,
    // PUBLISHCHECK.1 — read for the Stripe check below; never the form's.
    active: _active, member_pricing_enabled: _memberPricing, member_fee_cents: _memberFee, charity_enabled: _charityOn, charity: _charity,
    ...rest
  } = event
  return NextResponse.json({ success: true, data: { ...rest, sessions: sessionsFromWaves(waves) } })
}

// Where a save starts: a signed-in host and the JSON they sent.
async function readSave(request, props, session) {
  const params = await props.params
  if (!session) return { response: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) }
  try {
    return { id: params.id, body: await request.json() }
  } catch {
    return { response: NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 }) }
  }
}

const invalid = (parsed) => NextResponse.json({ success: false, error: 'Invalid event', issues: parsed.error.issues }, { status: 400 })
const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

export async function PUT(request, props) {
  const session = await getCurrentHost()
  const { id, body, response } = await readSave(request, props, session)
  if (response) return response
  const parsed = HostEventSchema.safeParse(body)
  if (!parsed.success) return invalid(parsed)

  const db = createServerClient()
  const current = await loadOwn(db, session, id)
  if (!current) return notFound()
  return saveEvent(db, session, current, parsed.data)
}

// The keys an event holds that a PATCH does not repeat for the caller: PUT
// leaves each of these alone when the body does not name it.
const LEFT_ALONE = ['series_id', 'venue_location_id', 'phone_required']
const asIso = (value) => (value ? new Date(value).toISOString() : null)

// HOSTAPP.1 — PATCH: only what changed, from the staff app. The phone does not
// draw every field (early bird prices, sign-up questions, the booking window),
// so the rest is the event's own, filled in here and saved by the PUT's rules.
export async function PATCH(request, props) {
  const session = await getHostSession()
  const { id, body, response } = await readSave(request, props, session)
  if (response) return response
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 })

  const db = createServerClient()
  const current = await loadOwn(db, session, id)
  if (!current) return notFound()
  const { non_member_fee_cents: price, ...stored } = hostEventFormInitial(current)
  for (const key of LEFT_ALONE) delete stored[key]
  const parsed = HostEventSchema.safeParse({
    ...stored,
    ticket_price_cents: price ?? 0,
    registration_opens_at: asIso(stored.registration_opens_at),
    registration_closes_at: asIso(stored.registration_closes_at),
    ...body,
  })
  if (!parsed.success) return invalid(parsed)
  return saveEvent(db, session, current, parsed.data)
}

async function saveEvent(db, session, current, input) {
  // HOSTSERIES.1 — a series id from the body must be this host's own.
  if (input.series_id) {
    const owns = await hostOwnsSeries(db, { seriesId: input.series_id, hostId: session.host.id })
    if (!owns.ok) {
      return owns.error === 'load_failed'
        ? NextResponse.json({ success: false, error: 'load_failed', message: 'The series could not be read. Try again.' }, { status: 500 })
        : NextResponse.json({ success: false, error: 'invalid_series', message: 'That series is not one of yours.' }, { status: 400 })
    }
  }

  // SHELLYEVENTS.1 — the studio it is held at must be one of the host's
  // organisation's own. Only judged (and only written, below) when the body
  // carries the key: a form loaded before the picker existed must not clear it.
  let venuePatch = {}
  // HIREFEE.1 — once a hire fee row exists the studio is fixed for the host.
  // Repeating the stored value (or omitting the key) is fine; a change is
  // refused, and an unreadable fee row refuses it too (fail closed). Only a
  // change reads the fee row, so every other edit saves as before.
  if ('venue_location_id' in input && (input.venue_location_id ?? null) !== (current.venue_location_id ?? null)) {
    const lock = await readStudioLock(db, current)
    if (!lock.ok) {
      logWarn('host-event-studio-lock', 'fee row read failed; studio change refused', { eventId: current.id })
      return NextResponse.json({ success: false, error: 'load_failed', message: 'The studio could not be checked. Try again.' }, { status: 500 })
    }
    if (lock.locked) return NextResponse.json({ success: false, error: 'studio_locked', message: STUDIO_LOCKED_MESSAGE }, { status: 409 })
  }
  if ('venue_location_id' in input) {
    const venue = await judgeVenueStudio(db, { organizationId: session.host.organization_id, venueLocationId: input.venue_location_id })
    if (!venue.ok) return NextResponse.json({ success: false, error: venue.error, message: 'That studio is not available. Pick another, or choose somewhere else.' }, { status: 400 })
    venuePatch = { venue_location_id: venue.venueLocationId }
  }

  // PUBLISHCHECK.1 — an event ON SALE that this save turns from charging
  // nothing into charging something needs a host who can take a card payment:
  // the Stripe part of the publish checks, before anything is written. An
  // event left paid as it was (or off sale) is not judged.
  const after = { ...current, non_member_fee_cents: input.ticket_price_cents, pricing_tiers: input.pricing_tiers ?? null }
  if (saveMakesChargeable(current, after)) {
    const { blockers } = publishChecks(after, { host: session.host, audience: 'host', only: 'stripe' })
    if (blockers.length > 0) return NextResponse.json(publishBlockedBody(blockers), { status: 409 })
  }

  // HOSTSERIES.1 — judge the session change BEFORE the event row is written:
  // a refused swap or removal must not leave the event row half-edited.
  const judged = await judgeSessions(db, { eventId: current.id, sessions: input.sessions, currentWaves: current.race_waves || [] })
  if (!judged.ok) {
    const status = judged.error === 'write_failed' ? 500 : 409
    return NextResponse.json({ success: false, error: judged.error, message: judged.message, session_time: judged.session_time ?? null }, { status })
  }

  // EVENT-SLUG.1 / SLUGFREEZE.1 — the URL follows the venue, date and time
  // only until the event is FIRST published. After that it is frozen for
  // good: an event taken off sale is a 'draft' again, and its link is out.
  const slugPatch = shouldRederiveSlug(current)
    ? { slug: await uniqueEventSlug(db, eventSlug({ place: input.venue_name, date: input.race_date, time: input.sessions[0].start_time, name: input.name }), { excludeId: current.id }) }
    : {}

  const { error } = await db.from('race_events').update({
    ...slugPatch,
    kind: input.kind,
    name: input.name,
    description: input.description ?? null,
    race_date: input.race_date,
    registration_opens_at: input.registration_opens_at ?? null,
    registration_closes_at: input.registration_closes_at ?? null,
    allowed_team_sizes: input.allowed_team_sizes,
    non_member_fee_cents: input.ticket_price_cents,
    pricing_tiers: input.pricing_tiers ?? null,
    registration_questions: input.registration_questions ?? null,
    duration_minutes: input.duration_minutes ?? null,
    hero_image_url: input.hero_image_url ?? null,
    accent_hex: input.accent_hex ?? null,
    venue_name: input.venue_name,
    venue_address: input.venue_address ?? null,
    ...venuePatch,
    confirmation_email_subject: input.confirmation_email_subject ?? null,
    confirmation_email_intro: input.confirmation_email_intro ?? null,
    reminder_email_subject: input.reminder_email_subject ?? null,
    reminder_email_intro: input.reminder_email_intro ?? null,
    rating_email_subject: input.rating_email_subject ?? null,
    rating_email_intro: input.rating_email_intro ?? null,
    ...('series_id' in input ? { series_id: input.series_id ?? null } : {}),
    // EVENTFORM.1 (mig 920) — only when the body states it: a form loaded
    // before the switch existed must not change the event's setting.
    ...(typeof input.phone_required === 'boolean' ? { phone_required: input.phone_required } : {}),
  }).eq('id', current.id)
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })

  // HOSTSERIES.1 — the writes (judged above; a write that still fails is 500).
  const synced = await syncEventSessions(db, { eventId: current.id, sessions: input.sessions, currentWaves: current.race_waves || [] })
  if (!synced.ok) {
    const status = synced.error === 'write_failed' ? 500 : 409
    return NextResponse.json({ success: false, error: synced.error, message: synced.message, session_time: synced.session_time ?? null }, { status })
  }

  // HOSTSTUDIONOTICE.1 — tell staff when a published event's studio use grew.
  if (current.status === 'published') {
    await noticeStudioChange(db, { session, current, input, venuePatch })
  }

  return NextResponse.json({ success: true, data: { id: current.id, status: current.status } })
}

// Fire-and-forget: never throws, never changes the save.
async function noticeStudioChange(db, { session, current, input, venuePatch }) {
  try {
    const changes = studioChangesFromInput(input)
    // The judged studio, not the raw body (same value when judged ok).
    if ('venue_location_id' in venuePatch) changes.venue_location_id = venuePatch.venue_location_id
    const before = {
      venue_location_id: current.venue_location_id ?? null,
      duration_minutes: current.duration_minutes ?? null,
      waves: current.race_waves || [],
    }
    // The hold is the studio's own setting; an unread setting falls back to
    // the default (a notice, so the default's direction is harmless).
    let studioHoldMinutes = null
    if (before.venue_location_id && !('venue_location_id' in changes && changes.venue_location_id !== before.venue_location_id)) {
      const hold = await loadEventHoldMinutes(db, before.venue_location_id)
      if (hold.ok) studioHoldMinutes = hold.minutes
      else logWarn('host-event-studio-notice', 'hold read failed; using the default', { err: hold.error })
    }
    const reasons = studioUseGrew(before, changes, { studioHoldMinutes })
    if (reasons.length === 0) return
    const growth = studioHoursGrowth(before, changes, { studioHoldMinutes })
    const studioId = changes.venue_location_id ?? before.venue_location_id
    await notifyAdminsEventStudioChange({
      db,
      event: { id: current.id, name: input.name || current.name, location_id: current.location_id ?? null },
      host: session.host,
      orgId: session.host.organization_id,
      reasons,
      growth,
      studioId,
      previousStudioId: reasons.includes('studio') ? before.venue_location_id : null,
      sessionTimes: changes.session_times,
    })
  } catch (e) {
    logError('host-event-studio-notice', 'notify admins failed', { err: e })
  }
}

export async function DELETE(_request, props) {
  const params = await props.params
  const session = await getCurrentHost()
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const db = createServerClient()
  const { data: race } = await db
    .from('race_events')
    .select('id, host_id, status, name')
    .eq('id', params.id)
    .maybeSingle()
  if (!race || race.host_id !== session.host.id) {
    return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  }

  // Published events must come off sale BEFORE deletion. Public registration
  // only works on status='published', so a fresh registration could race in
  // between the zero-count check below and the delete — cascading away a
  // registration/payment row while the customer's Stripe checkout session
  // still exists (they'd pay for a deleted event). Non-published events can't
  // take new registrations, which makes the count check race-free.
  if (race.status === 'published') {
    return NextResponse.json(
      { success: false, error: 'Take the event off sale first, then delete it.' },
      { status: 409 }
    )
  }

  // ANY registration row (confirmed, pending, even cancelled) blocks the
  // delete — those rows carry payment history a host must not erase.
  // NOTE: head/count options are only read on the FIRST .select() after
  // .from(), and embedded-resource filters break under head:true — keep this
  // a bare count with plain .eq filters.
  const { count, error: countErr } = await db
    .from('race_registrations')
    .select('id', { count: 'exact', head: true })
    .eq('race_event_id', race.id)
  if (countErr) return NextResponse.json({ success: false, error: countErr.message }, { status: 500 })
  if ((count ?? 0) > 0) {
    // W1.S1c: the host's organisation is who cancels an event fully.
    const brand = await resolveHostOrgBrand(db, session.host)
    return NextResponse.json(
      { success: false, error: `This event has registrations. Take it off sale instead, and contact ${brand.name} to cancel it fully.` },
      { status: 409 }
    )
  }

  // HIREFEE.1/.2 — an event with a venue hire fee row that records anything
  // (money charged, owed or in flight, or an attempt's history) is kept. A
  // failed read refuses the delete.
  const feeBlock = await readFeeDeleteBlock(db, { raceEventId: race.id })
  if (!feeBlock.ok) {
    logError('host-event-delete', 'hire fee read failed', { raceEventId: race.id })
    return NextResponse.json({ success: false, error: 'Could not check this event. Please try again.' }, { status: 500 })
  }
  if (feeBlock.blocked) return NextResponse.json({ success: false, error: EVENT_FEE_ON_RECORD_MESSAGE }, { status: 409 })
  // HIREFEE.2 — mig 900: the fee key is RESTRICT, so the event's fee rows that
  // record nothing (pending or skipped, never attempted, no payment) are
  // removed here first; any other row makes the delete below a 409.
  const removed = await removeUnrecordedFees(db, { raceEventId: race.id })
  if (!removed.ok) {
    logError('host-event-delete', 'removing the event\'s unrecorded hire fee row failed', { raceEventId: race.id, code: removed.error?.code ?? null })
    return NextResponse.json({ success: false, error: 'Could not delete this event. Please try again.' }, { status: 500 })
  }

  // Zero registrations → hard delete. Children clean up via FK cascades:
  // race_waves (mig 083), race_registrations/race_payments (migs 082/084) and
  // promo_codes.event_id (mig 383) are all ON DELETE CASCADE.
  const { error: delErr } = await db.from('race_events').delete().eq('id', race.id)
  // HIREFEE.1/.2 — a charge that landed after the check (mig 896, HF001) or a
  // fee row made after the removal (mig 900, 23503) makes the database refuse
  // the delete; same answer as the check.
  if (isFeeDeleteRefusal(delErr)) return NextResponse.json({ success: false, error: EVENT_FEE_ON_RECORD_MESSAGE }, { status: 409 })
  if (delErr) return NextResponse.json({ success: false, error: delErr.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
