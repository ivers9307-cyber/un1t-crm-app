// GET /api/public/events/[slug]
//
// Public — no auth. Race details + allowed_team_sizes for the public
// signup form at /race/[slug]. Joins the parent location for the
// info sidebar. Mirrors the shape of /api/public/events/[slug].

import { NextResponse } from 'next/server'
import { resolvePricingTiers, loadSoldByTier, publicPricing } from '@/lib/pricing-tiers'
import { eventCalendarLinks } from '@/lib/event-calendar-links'
import { zoneOfLocation } from '@/lib/location-time'
import { bookingWindow } from '@/lib/event-booking-window'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { createServerClient } from '@/lib/supabase'
import { loadForMode } from '@/lib/event-signups'
import { eventIsPublic } from '@/lib/host-events'
import { bookingFeeCentsPerTicket } from '@/lib/event-hosts'
import { isHostAnchorLocation, pickAudienceVenueName } from '@/lib/event-comms-location'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { getOrgBrandName } from '@/lib/location-branding'
import { resolveCharitySettings, computeCharityTotals, resolveCharityVideo } from '@/lib/charity-donations'
import { resolveEntryAmountSettings } from '@/lib/charity-entry-amount'
import { resolveFindTeamSettings, isSoloClosedForWave } from '@/lib/find-team'
import { loadRaffleForEvent, publicRaffleBlock } from '@/lib/raffle-online'
import { getLocationZone } from '@/lib/location-time'
import { logWarn } from '@/lib/log'
import { eventPhoneRequired } from '@/lib/event-entry-phone'

export const runtime = 'nodejs'
// Force-dynamic so wave / fee edits in the operator UI show up
// immediately on the public page — Next.js' default caching for
// route handlers would otherwise hold stale data for a few minutes.
export const dynamic = 'force-dynamic'

export async function GET(request, props) {
  const params = await props.params;
  const db = createServerClient()

  // Public-browse abuse limiter (audit H2a) — 60-per-5-min per slug+IP: the
  // signup page loads this once (plus reloads while a buyer dithers), so a
  // human never gets near the cap; it only bites scripted scraping of an
  // endpoint that runs per-wave capacity COUNTs. Slug-keyed per SAAS-6.
  // Fails open inside checkRateLimit.
  const ip = getClientIp(request)
  const limit = await checkRateLimit(db, `pubrace:${params.slug}:${ip}`, { max: 60, windowMs: 5 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)

  const { data, error } = await db
    .from('race_events')
    .select(`
      id, name, slug, description, race_date, kind, capacity_mode,
      registration_opens_at, registration_closes_at,
      allowed_team_sizes, location_id,
      venue_name, venue_address,
      member_pricing_enabled, member_fee_cents, non_member_fee_cents,
      members_only, payment_currency,
      hero_image_url, accent_hex, active, status,
      charity_enabled, charity, find_team, pricing_tiers, registration_questions, duration_minutes, wave_window_minutes, phone_required,
      waves:race_waves ( id, start_time, capacity, label, display_order ),
      locations:location_id ( id, name, address, timezone, is_host_anchor, organization_id ),
      host:event_hosts!host_id ( name, payment_provider, platform_fee_cents )
    `)
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    .single()

  if (error || !data) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }

  // Belt-and-suspenders: even with the status=published DB filter above,
  // never surface a non-public (unapproved host) event. Same 404 shape
  // so an unpublished event is indistinguishable from a missing one.
  if (!eventIsPublic(data)) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }

  // Per-wave fullness (mig 083; capacity numbers hidden from public).
  // Public callers only need to know whether each wave is bookable —
  // exposing exact "X of Y spots remaining" is operator-only data
  // (visible inside the CRM /races index). Strip raw capacity +
  // remaining numbers from the response shape; surface a boolean
  // is_full instead. One COUNT per wave is fine for v1 (waves per
  // race < ~10 in any realistic event).
  const wavesIn = (data.waves || []).slice().sort((a, b) =>
    (a.display_order ?? 0) - (b.display_order ?? 0) || (a.start_time || '').localeCompare(b.start_time || '')
  )
  const mode = data.capacity_mode === 'people' ? 'people' : 'teams'
  const publicWaves = []
  // FINDTEAMWAVE.1 — only a race with the option on has solo places to close.
  const soloSettings = data.kind === 'race' ? resolveFindTeamSettings(data) : null
  for (const w of wavesIn) {
    let isFull = false
    if (w.capacity != null) {
      if (mode === 'people') {
        // eslint-disable-next-line guardrails/no-uncapped-supabase-limit -- wave-capacity gate; a single race wave never holds >1000 registrations
        const { data: waveRegs } = await db
          .from('race_registrations')
          .select('status, team:teams ( size )')
          .eq('race_event_id', data.id)
          .eq('wave_id', w.id)
          .eq('status', 'confirmed')
          .limit(2000)
        isFull = loadForMode(waveRegs || [], 'people') >= w.capacity
      } else {
        const { count } = await db
          .from('race_registrations')
          .select('*', { count: 'exact', head: true })
          .eq('race_event_id', data.id)
          .eq('wave_id', w.id)
          .eq('status', 'confirmed')
          // FINDTEAM.3 — a solo still looking for a team is a person, not a
          // team: it never fills a teams-mode wave.
          .eq('looking_for_team', false)
        isFull = (count || 0) >= w.capacity
      }
    }
    // Strip capacity from the per-wave object — only id, start_time,
    // label, display_order, is_full leave the building.
    publicWaves.push({
      id: w.id,
      start_time: w.start_time,
      label: w.label,
      display_order: w.display_order,
      is_full: isFull,
      ...(soloSettings?.enabled && isSoloClosedForWave(soloSettings, w.id) ? { solo_closed: true } : {}),
    })
  }

  // Registration window state — saves the public form a round-trip.
  const now = Date.now()
  // BOOKWINDOW.1 — the window is one rule: no closing time means "shuts when
  // the event starts", on the event studio's clock.
  const windowState = bookingWindow(data, { now, zone: zoneOfLocation(data.locations) }).state
  // Race is "full" when every wave with a cap is full AND there are
  // no uncapped waves to absorb. (An unlimited wave keeps the race
  // open even if every other wave is full.)
  const hasUncapped = wavesIn.some((w) => w.capacity == null)
  const allCappedFull = publicWaves.length > 0 && !hasUncapped && publicWaves.every((w) => w.is_full)
  let registration_state = 'open'
  if (windowState !== 'open') registration_state = windowState
  else if (allCappedFull) registration_state = 'full'

  // Strip the race-level deprecated capacity from the public response
  // too (defensive; the field is supposed to be deprecated but it
  // could still be on existing rows).
   
  // CHARITY.4 — the raw `charity` settings object (receipt copy, include_entries)
  // and the enabled flag are stripped too; the resolved public block is built
  // below and emitted under `charity` only when the event has it switched on.
  // TIERS.1 — the raw tier list (capacities inside) never leaves; `pricing` below is the public view.
  const { capacity: _omit, host: _host, charity: _charityRaw, charity_enabled: _charityOn, find_team: _findTeamRaw, pricing_tiers: _tiersRaw, ...racePublic } = data

  // EVENT-COPY.1 — NEVER let the ops-only anchor label leave this endpoint.
  //
  // `RaceSignupWidget` renders `race.venue_name || location?.name`, which is the
  // exact `venue_name || location.name` pattern the comms modules just stopped
  // using — and the widget cannot judge the row, because it is a client
  // component and this response is all it sees. `ensureAnchorLocation` names a
  // host's anchor "<host> (host events)", so a staff-created host event with no
  // venue name would render that internal string as the venue on
  // /event/[slug] and /embed/event/[slug] — a public, higher-traffic surface
  // than any of the comms paths.
  //
  // Sanitising server-side rather than in the widget is deliberate: this is a
  // PUBLIC endpoint, so the internal label should not be in the payload at all,
  // never mind on the page. Resolve the venue here and blank the anchor's own
  // name/address so no present or future client can fall back onto them.
  const isAnchor = isHostAnchorLocation(racePublic.locations)
  const publicLocation = racePublic.locations
    ? (({ is_host_anchor: _flag, ...loc }) => (isAnchor ? { ...loc, name: null, address: null } : loc))(racePublic.locations)
    : racePublic.locations

  // HOST-CONSENT.1 — names for the two-consent copy on the register form.
  // organization_id is resolved here and stripped from the public payload.
  const { organization_id: _orgId, ...publicLocationSafe } = publicLocation || {}
  const organizationName = await getOrgBrandName(db, publicLocation?.organization_id || null)

  const charity = await buildPublicCharity(db, data)
  const raffle = charity ? await buildPublicRaffle(db, data) : null

  // FINDTEAM.3 — the resolved "find me a team" option, only for a race that has
  // it switched on. The raw settings (confirmation/placed copy) stay server-side.
  const findTeam = soloSettings?.enabled
    ? {
      enabled: true,
      label: soloSettings.label,
      blurb: soloSettings.blurb,
      ...(publicWaves.some((w) => w.solo_closed) ? { closed_note: soloSettings.closed_note } : {}),
    }
    : null

  return NextResponse.json({
    success: true,
    data: {
      ...racePublic,
      ...(charity ? { charity } : {}),
      ...(raffle ? { raffle } : {}),
      ...(findTeam ? { find_team: findTeam } : {}),
      locations: publicLocation ? publicLocationSafe : publicLocation,
      venue_name: pickAudienceVenueName({
        venueName: racePublic.venue_name,
        eventLocation: racePublic.locations,
      }) || null,
      waves: publicWaves,
      registration_state,
      host_name: data.host?.name || null,
      // EVENTFORM.1 — whether the form's phone field is required (mig 920);
      // the register route judges by the same rule (eventPhoneRequired).
      phone_required: eventPhoneRequired(data),
      // EVENTFEE.1 — the flat fee checkout adds to each ticket of a paid order
      // (a host on the Stripe Connect rail), from the charge's own function.
      // Only the number leaves: the host row itself is stripped above.
      booking_fee_cents_per_ticket: bookingFeeCentsPerTicket(data.host) || null,
      organization_name: organizationName,
      pricing: await buildPublicPricing(db, data, now),
      calendar: await buildPublicCalendar(db, data),
    },
  })
}

// CALENDAR.1 — per-session calendar links (the .ics route + Google) on the
// tenant host; the widget shows them for the chosen time. Best-effort: an
// unresolved host falls back to the CRM host inside the resolver.
async function buildPublicCalendar(db, race) {
  const by_wave = {}
  try {
    const baseUrl = await resolveCustomerBaseUrl(db, race.location_id || null)
    const zone = zoneOfLocation(race.locations)
    for (const w of race.waves || []) {
      const links = eventCalendarLinks({ event: { ...race, waves: race.waves }, wave: w, zone, baseUrl })
      if (links) by_wave[w.id] = { ics_url: links.ics_url, google_url: links.google_url }
    }
  } catch (err) {
    // The links are a convenience: a page with no calendar row beats no page.
    logWarn('public-event', 'calendar links unavailable', { err, eventId: race.id })
  }
  return { by_wave }
}

// TIERS.1 — the buyer's view of the tiers: the tier one person gets now, what
// follows, the group price; never a count. A failed sold-count read shows the
// base price (logged), never a failed page: the booking itself re-resolves
// with the count and refuses to price blind.
async function buildPublicPricing(db, race, nowMs) {
  if (resolvePricingTiers(race).length === 0) return publicPricing({ race, nowMs, soldByTier: {} })
  const sold = await loadSoldByTier(db, { eventId: race.id, race, nowMs })
  if (!sold.ok) {
    logWarn('public-event', 'tier sold-count unreadable; showing the base price', { eventId: race.id })
    return { base_cents: race.non_member_fee_cents ?? null, current: null, next: null, group: null, prices_by_headcount: null }
  }
  return publicPricing({ race, nowMs, soldByTier: sold.soldByTier })
}

// CHARITY.4 — the donor-facing charity block, or null when the event has not
// switched donations on (the key is then absent from the response, not
// `{ enabled: false }`). Fields are picked one by one so operator-only settings
// (receipt copy, include_entries) never leave the server. The running total is
// best-effort: a failed read logs and drops the totals keys, never the page.
async function buildPublicCharity(db, race) {
  const s = resolveCharitySettings(race)
  if (!s.enabled) return null

  const block = {
    enabled: true,
    name: s.name,
    heading: s.heading,
    blurb: s.blurb,
    presets_cents: [...s.presets_cents],
    custom_allowed: s.custom_allowed,
    min_cents: s.min_cents,
    max_cents: s.max_cents,
    match_multiplier: s.match_multiplier,
    match_label: s.match_label,
    goal_cents: s.goal_cents,
    show_total: s.show_total,
    // CHARITYSIGNUPOFF.1 — donate + raffle only; the widget drops the sign-up card.
    signup_off: s.signup_off === true,
    consent_label: s.consent_label,
    thank_you_title: s.thank_you_title,
    thank_you_body: s.thank_you_body,
    thank_you_body_unmatched: s.thank_you_body_unmatched,
    // CHARITY.13/14 — the uploaded file (hero image as its poster) or the
    // embeddable form of the link; the raw link stays server-side.
    video: resolveCharityVideo(s, { posterUrl: race.hero_image_url || null }),
    // CHARITYENTRY.1 — choose-your-entry-amount: { enabled, min/max/suggested cents }.
    entry_amount: resolveEntryAmountSettings(race),
  }
  if (!s.show_total) return block

  const [donationsRes, entriesRes, teamsRes] = await Promise.all([
    db
      .from('donations')
      .select('amount_cents, match_multiplier, status')
      .eq('race_event_id', race.id)
      .eq('location_id', race.location_id)
      .eq('status', 'paid')
      .range(0, 999),
    s.include_entries
      ? db
          .from('race_payments')
          .select('amount_cents, status')
          .eq('race_event_id', race.id)
          .eq('status', 'completed')
          .range(0, 999)
      : Promise.resolve({ data: [], error: null }),
    // FINDTEAM.8 (I4) — teams on the donor card: confirmed team entries only.
    // A solo still looking for a team is not a team, and a placed solo's row
    // is history (they count inside the team they joined).
    db
      .from('race_registrations')
      .select('*', { count: 'exact', head: true })
      .eq('race_event_id', race.id)
      .eq('status', 'confirmed')
      .eq('looking_for_team', false),
  ])

  const failed = donationsRes.error || entriesRes.error || teamsRes.error
  if (failed) {
    logWarn('public-event', 'charity totals read failed; serving the block without totals', {
      eventId: race.id,
      err: failed,
    })
    return block
  }

  const totals = computeCharityTotals({
    donations: donationsRes.data || [],
    entries: entriesRes.data || [],
    multiplier: s.match_multiplier,
    includeEntries: !!s.include_entries,
  })
  block.raised_cents = totals.raised_cents
  block.donation_count = totals.donation_count
  block.team_count = teamsRes.count || 0
  return block
}

// RAFFLE.3 — the online raffle card's data, or null. Only on a UN1T event (no
// host: the raffle checkout is Revolut-only) with online sales switched on.
// Display-safe: name, prices, options and whether sales are open; never a
// buyer, a sale or a total. A failed read hides the card, never the page.
async function buildPublicRaffle(db, race) {
  if (race.host_id || race.host) return null
  try {
    const raffle = await loadRaffleForEvent(db, race)
    if (!raffle?.online_enabled) return null
    const zone = await getLocationZone(db, race.location_id)
    return publicRaffleBlock(raffle, zone)
  } catch (e) {
    logWarn('public-event', 'raffle read failed; serving the page without the raffle card', { err: e, raceId: race.id })
    return null
  }
}
