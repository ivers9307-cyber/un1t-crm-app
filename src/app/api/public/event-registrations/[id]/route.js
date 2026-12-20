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
//   payment_id      the entry's open checkout, so the page can link "Complete
//                   payment" to /event-pay/<id>. Only for an unpaid entry still
//                   inside its hold whose active payment is an entry payment
//                   still `pending`; null otherwise. A registration id is not
//                   a secret (check-in and entry tokens carry it), so what the
//                   id opens must be harmless: it names only a checkout nobody
//                   has paid, and the payment read behind it returns no contact
//                   detail. All a stranger could do with it is pay for someone
//                   else's unpaid entry. A confirmed, cancelled, placed or
//                   lapsed entry answers null, so no paid payment, receipt or
//                   refund is ever reachable this way.

import { NextResponse } from 'next/server'
import { eventCalendarLinks, eventLocationText } from '@/lib/event-calendar-links'
import { zoneOfLocation } from '@/lib/location-time'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { createServerClient } from '@/lib/supabase'
import { pendingLapsed, lapsedMessage } from '@/lib/entry-policy'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { logWarn } from '@/lib/log'
import { signCheckinToken } from '@/lib/event-checkin-tokens'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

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
      id, status, registered_at, team_composition, active_payment_id,
      race:race_event_id (
        id, name, slug, kind, race_date, location_id, venue_name, venue_address, duration_minutes, entry_policy,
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
  const paymentId = await openPaymentId(db, data, lapsed)

  return NextResponse.json({
    success: true,
    data: {
      id: data.id,
      status: data.status,
      registered_at: data.registered_at,
      team_composition: data.team_composition,
      lapsed,
      lapsed_message: lapsed ? lapsedMessage(data.race || null) : null,
      payment_id: paymentId,
      // EVENT-COPY.1 / CALENDAR.1 — the page's "Where" is the venue text
      // (venue address → venue name → the public location); a host anchor's
      // internal label never leaves, and the zone/anchor flags stay server-side.
      race: publicRace(data.race),
      wave: data.wave,
      team,
      // CALENDAR.1 — the entry's session as calendar links on the tenant host.
      calendar: eventCalendarLinks({ event: data.race, wave: data.wave, zone: zoneOfLocation(data.race?.locations), baseUrl: await resolveCustomerBaseUrl(db, data.race?.location_id || null) }),
    },
  })
}

// The id of the entry's open checkout, or null. Only an unpaid entry inside
// its hold has one, and only while its active payment is an entry payment
// still `pending` (a failed, expired, paid or refunded one cannot be paid at
// /event-pay). A read that fails answers null: the page then offers "Check
// again" and the event page instead of a pay link.
async function openPaymentId(db, reg, lapsed) {
  if (reg.status !== 'pending_payment' || lapsed || !reg.active_payment_id) return null
  const { data: pay, error } = await db
    .from('race_payments')
    .select('id, status, kind')
    .eq('id', reg.active_payment_id)
    .maybeSingle()
  if (error) {
    logWarn('public-event-registration', 'active payment unreadable; no pay link offered', { err: error, registrationId: reg.id })
    return null
  }
  if (!pay || pay.status !== 'pending' || pay.kind === GAP_PAYMENT_KIND) return null
  return pay.id
}

// The race as the confirmed page may see it: identity, the safe venue text,
// and the location's public name/address only when it is a real studio.
function publicRace(race) {
  if (!race) return null
  const anchor = race.locations?.is_host_anchor === true
  return {
    id: race.id, name: race.name, slug: race.slug, kind: race.kind, race_date: race.race_date, location_id: race.location_id,
    where: eventLocationText(race),
    locations: { name: anchor ? null : (race.locations?.name ?? null), address: anchor ? null : (race.locations?.address ?? null) },
  }
}
