// GET /api/public/event-registrations/[id]
//
// Public — no auth. Read-only summary of a single registration for
// the post-payment confirmation page (/race/[slug]/confirmed).
//
// Privacy: returns ONLY the team-visible fields (team name, size,
// wave, member roster names + role + verified flag). Does NOT
// return the captain's email or phone — even though the buyer just
// went through checkout, exposing PII via a UUID-keyed public route
// would leak if the URL got shared.
//
// End states for the confirmed page (it must never say "finalising" forever):
//   lapsed          an unpaid entry past the event's hold (`pendingLapsed`, the
//                   entry page's rule), with the operator's `lapsed_message`.
// No payment id leaves (CHECKOUTEND.2): a registration id is not a secret
// (check-in and entry tokens carry it), so this read never names a checkout.
// An unpaid entry is sent back to the event page, where registering again
// resumes or replaces it.
//
// EVENTCONFIRM.1 — for the same reason NO entry-manage token or manage link
// leaves here: /event/entry/<token> is opened by a signed token that travels
// only in the confirmation email. This read says only, as two booleans,
// whether a confirmation email was SENT for this entry (`email.sent`: the
// send-once stamp race_payments.confirmation_email_sent_at on the entry's own
// entry payment, never a top-up's) and whether that email carries the link
// (`email.manage_link`), so the page points at an email only when one went.
// A free or paid entry is stamped by sendRaceConfirmations (the register
// route for a free one, the Revolut and Stripe settle paths for a paid one);
// a lead-gen sign-up has no payment and no email, an entry confirmed by hand
// has no stamp, and an email the consent gate held is not stamped. The
// share and map links are built from public facts (event name, day, page,
// venue address) on the event location's tenant host.

import { NextResponse } from 'next/server'
import { eventCalendarLinks, eventLocationText } from '@/lib/event-calendar-links'
import { zoneOfLocation } from '@/lib/location-time'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { createServerClient } from '@/lib/supabase'
import { pendingLapsed, lapsedMessage } from '@/lib/entry-policy'
import { signCheckinToken } from '@/lib/event-checkin-tokens'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { eventPublicUrl, eventShareText, eventWhatsappShareUrl, mapsSearchUrl } from '@/lib/event-share-links'
import { eventDateLong } from '@/lib/event-day'
import { confirmationEmailHasManageLink } from '@/lib/event-email'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'

export const runtime = 'nodejs'

export async function GET(request, props) {
  const params = await props.params;
  const db = createServerClient()

  // Id-enumeration guard (audit H2a). Keyed on IP alone — an enumerator varies
  // the UUID, so a per-id bucket would never fill (deposit-view convention).
  // Sized 60-per-5-min, double the usual 30: RaceConfirmedPage polls this at
  // 2s for up to 20s while the payment webhook lands (≈11 requests per buyer),
  // so a couple of buyers behind one NAT must fit comfortably. Fails open
  // inside checkRateLimit so a limiter outage never hides a confirmation.
  const ip = getClientIp(request)
  const limit = await checkRateLimit(db, `event-reg:${ip}`, { max: 60, windowMs: 5 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)

  const { data, error } = await db
    .from('race_registrations')
    .select(`
      id, status, registered_at, team_composition,
      race:race_event_id (
        id, name, slug, kind, race_date, location_id, venue_name, venue_address, duration_minutes, entry_policy,
        confirmation_email_template_id, confirmation_email_intro,
        locations:location_id ( name, address, timezone, is_host_anchor )
      ),
      wave:wave_id ( id, start_time, label ),
      teams:team_id ( id, name, size,
        team_members ( id, name, role, is_member ) )
    `)
    .eq('id', params.id)
    .maybeSingle()

  if (error || !data) {
    return NextResponse.json({ success: false, error: 'Registration not found' }, { status: 404 })
  }

  // On-screen check-in QR — mint the SAME per-attendee signed token the
  // confirmation email already uses (event-checkin-tokens + the public
  // checkin-qr PNG route), so the buyer can show their pass on this page
  // too. Same exposure as the email they just received; the token only
  // opens a staff-gated scan page (identity, not authorisation). Minted
  // only once the registration is confirmed (paid) — never for pending.
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || null
  const eventId = data.race?.id || null
  const canMintQr = data.status === 'confirmed' && !!secret && !!eventId
  const withQr = (rawMembers) => (rawMembers || []).map((m) => {
    const base = { id: m.id, name: m.name, role: m.role, is_member: m.is_member }
    if (!canMintQr || !m?.id) return base
    const token = signCheckinToken({ eventId, registrationId: data.id, memberId: m.id }, secret)
    return { ...base, qr_url: `/api/public/events/checkin-qr?t=${encodeURIComponent(token)}` }
  })
  const team = data.teams
    ? { id: data.teams.id, name: data.teams.name, size: data.teams.size, team_members: withQr(data.teams.team_members) }
    : null

  // ENTRYPOLICY.1 — an unpaid entry past its hold is lapsed (the entry page's
  // rule): it is never resumed, so the page offers "Register again", not pay.
  const lapsed = pendingLapsed(data, Date.now(), data.race || null)

  const emailed = await confirmationEmailSent(db, data)

  // One resolve for the calendar and the share links: the EVENT LOCATION's
  // tenant host (floors to the CRM host), never the request's own host.
  const baseUrl = await resolveCustomerBaseUrl(db, data.race?.location_id || null)

  return NextResponse.json({
    success: true,
    data: {
      id: data.id,
      status: data.status,
      registered_at: data.registered_at,
      team_composition: data.team_composition,
      lapsed,
      lapsed_message: lapsed ? lapsedMessage(data.race || null) : null,
      // EVENT-COPY.1 / CALENDAR.1 — the page's "Where" is the venue text
      // (venue address → venue name → the public location); a host anchor's
      // internal label never leaves, and the zone/anchor flags stay server-side.
      race: publicRace(data.race),
      wave: data.wave,
      team,
      // CALENDAR.1 — the entry's session as calendar links on the tenant host.
      calendar: eventCalendarLinks({ event: data.race, wave: data.wave, zone: zoneOfLocation(data.race?.locations), baseUrl }),
      // EVENTCONFIRM.1 — the event's page to pass on, and what the email holds.
      share: publicShare(data.race, baseUrl),
      email: { sent: emailed, manage_link: emailed && confirmationEmailHasManageLink(data.race) },
    },
  })
}

// Was a confirmation email sent for this entry? Only the stamp answers: a
// read that fails, or no stamped entry payment, is "no" (the page then says
// nothing about an email). Never for a lead-gen sign-up.
async function confirmationEmailSent(db, registration) {
  if (registration.status !== 'confirmed' || registration.race?.kind === 'lead_gen') return false
  const { data, error } = await db
    .from('race_payments')
    .select('kind, confirmation_email_sent_at')
    .eq('race_registration_id', registration.id)
    .not('confirmation_email_sent_at', 'is', null)
    .limit(20)
  if (error || !Array.isArray(data)) return false
  return data.some((p) => p.kind !== GAP_PAYMENT_KIND && !!p.confirmation_email_sent_at)
}

// The event's canonical page, a ready share sentence and a wa.me link. Public
// facts only. null for a registration whose event is gone.
function publicShare(race, baseUrl) {
  const url = eventPublicUrl(baseUrl, race?.slug)
  if (!url) return null
  const facts = { name: race.name, dateLabel: eventDateLong(race.race_date), url }
  return { url, title: eventShareText({ ...facts, url: null }), text: eventShareText(facts), whatsapp_url: eventWhatsappShareUrl(facts) }
}

// The race as the confirmed page may see it: identity, the safe venue text,
// and the location's public name/address only when it is a real studio.
function publicRace(race) {
  if (!race) return null
  const anchor = race.locations?.is_host_anchor === true
  return {
    id: race.id, name: race.name, slug: race.slug, kind: race.kind, race_date: race.race_date, location_id: race.location_id,
    where: eventLocationText(race),
    // A maps search for the venue's ADDRESS only (the host's typed address,
    // else a real studio's): never an anchor's label, never a bare name.
    map_url: mapsSearchUrl((typeof race.venue_address === 'string' && race.venue_address.trim()) || (anchor ? null : race.locations?.address) || null),
    locations: { name: anchor ? null : (race.locations?.name ?? null), address: anchor ? null : (race.locations?.address ?? null) },
  }
}
