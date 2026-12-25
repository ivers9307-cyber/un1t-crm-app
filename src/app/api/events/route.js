// GET /api/events — list every event kind at the active (or ?location_id=)
// location for the mobile events browse surface (EVENT-CHECKIN.E).
//
// Staff-accessible: hasPermission('races') with NO MANAGER_ROLES gate — the
// mobile door-staff use case mirrors web /events (front-of-house). This is
// the deliberate divergence from GET /api/races, which is the manager-only
// race-day CONTROL list. Returns the data a list row needs: kind, date/time,
// status, a rendered signup summary, and an is_upcoming flag (the Dublin
// today boundary is computed server-side so mobile carries no timezone math).
//
// POST /api/events — create a new event. Manager+ permission. Multi-kind:
// race_events.kind discriminates between 'race' (the original Hyrox-sim
// shape — multiple waves, team-name required, race-day control panel, TV
// display) and 'workshop' / 'seminar' / 'open_day' / 'masterclass' (single
// time slot, per-seat capture without a team name). UI gates on kind; the
// underlying data shape (waves[], allowed_team_sizes, race_payments per-seat)
// stays the same — non-race kinds always submit exactly one synthetic wave.

import { NextResponse } from 'next/server'
import { getCurrentUser, assertLocationAccess, hasRoleAtLocation } from '@/lib/auth'
import { judgeVenueStudioForEventLocation } from '@/lib/event-venue-studio'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { validateBody } from '@/lib/validate'
import { ADMIN_ROLES } from '@/lib/schemas'
import { eventSlug, uniqueEventSlug } from '@/lib/event-slug'
import { formatSignupSummary, sumWaveCapacity } from '@/lib/event-signups'
import { isRaceKind, orderEventsForBrowse } from '@shared/events'
import { eventToday } from '@/lib/event-day'
import { sharedEventsOrFilterFor } from '@/lib/event-visibility'
import { EventCreateSchema } from '@/lib/event-save-schemas'
import { getLocationZone } from '@/lib/location-time'
import { runPublishChecks, publishBlockedBody } from '@/lib/event-publish-checks'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'


// The body schema lives in src/lib/event-save-schemas.js (OPENAPI-EVENTS.1),
// where the OpenAPI spec reads the same object; re-exported under its old name.
export const CreateSchema = EventCreateSchema

export async function GET(request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const url = new URL(request.url)
  const filterLocation = url.searchParams.get('location_id')
  if (filterLocation) {
    const guard = assertLocationAccess(user, filterLocation)
    if (guard) return guard
  }
  const activeLocationId = filterLocation || user.activeLocation?.id || null
  if (!activeLocationId) return NextResponse.json({ success: true, data: [] })
  // ROLESWEEP.1b — `races` judged at the location being listed (?location_id,
  // else the active studio), not always at the active studio.
  if (!hasPermissionForLocation(user, activeLocationId, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const db = createServerClient()
  // Scope to the active location PLUS any event flagged `shared` (owned by a
  // sibling location of the same organisation, W0.3) — same rule as the web
  // /events list.
  const orFilter = await sharedEventsOrFilterFor(db, activeLocationId)
  const { data, error } = await db
    .from('race_events')
    .select(`
      id, name, slug, race_date, start_time, capacity, capacity_mode,
      active, kind, shared, location_id,
      locations:location_id ( id, timezone ),
      host:event_hosts!host_id ( id, name, organization_id ),
      waves:race_waves ( capacity ),
      registrations:race_registrations ( id, status, team:teams ( size ) )
    `)
    .or(orFilter)
    .order('race_date', { ascending: false })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })

  // HOST-EDIT.1 — org admins also see their org's HOST events (which live on
  // the host's own anchor location, not the active studio) so hosted events
  // can be found and edited from /events. Org-scoped, additive, deduped.
  // ROLESWEEP.1b — those events sit on a per-host anchor location no staff
  // belongs to, so the ACTIVE studio is the only judgement for them (as in
  // events/[id]'s hostEventOrgAccess): ADMIN_ROLES and `races` there, whatever
  // ?location_id lists. Without the `races` half, an admin with races off at
  // the active studio would get them by listing another studio.
  let rows = data || []
  const orgId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  if (orgId && ADMIN_ROLES.includes(user.role)
      && hasPermissionForLocation(user, user.activeLocation?.id, 'races')) {
    const { data: hosted } = await db
      .from('race_events')
      .select(`
        id, name, slug, race_date, start_time, capacity, capacity_mode,
        active, kind, shared, location_id,
        locations:location_id ( id, timezone ),
        host:event_hosts!host_id ( id, name, organization_id ),
        waves:race_waves ( capacity ),
        registrations:race_registrations ( id, status, team:teams ( size ) )
      `)
      .not('host_id', 'is', null)
      .order('race_date', { ascending: false })
      .limit(200)
    const seen = new Set(rows.map((r) => r.id))
    for (const r of hosted || []) {
      if (!seen.has(r.id) && r.host?.organization_id === orgId) rows.push(r)
    }
  }

  // TZ.9: each event is upcoming by its OWN studio's day (the list mixes the
  // active studio, shared siblings and host anchors); the zone rides the read.
  const todayById = new Map(rows.map((r) => [r.id, eventToday(r)]))
  const shaped = rows.map((r) => {
    const isRace = isRaceKind(r.kind)
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      kind: r.kind || 'race',
      race_date: r.race_date,
      start_time: r.start_time,
      active: r.active,
      shared: r.shared,
      hosted_by: r.host?.name || null,
      signup_summary: formatSignupSummary(r.registrations, {
        isRace,
        capacity: sumWaveCapacity(r.waves) ?? r.capacity,
        mode: r.capacity_mode,
      }),
    }
  })

  // Upcoming first (nearest date asc), then past (most recent desc). Stamp
  // is_upcoming so the client can render a "Past" divider without doing its
  // own timezone-sensitive date math.
  const { upcoming, past } = orderEventsForBrowse(shaped, (e) => todayById.get(e.id))
  const ordered = [
    ...upcoming.map((e) => ({ ...e, is_upcoming: true })),
    ...past.map((e) => ({ ...e, is_upcoming: false })),
  ]
  return NextResponse.json({ success: true, data: ordered })
}

export async function POST(request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const validation = await validateBody(request, CreateSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const guard = assertLocationAccess(user, body.location_id)
  if (guard) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  // ROLESWEEP.1b — judged at body.location_id, not the caller's active studio.
  if (!hasPermissionForLocation(user, body.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const db = createServerClient()

  // EVENTS-HOST.4 — assigning a payee routes ticket money DIRECTLY to that
  // host's Stripe, so it's gated to the host-management bar (ADMIN_ROLES) —
  // the same level that can create/delete the host itself — not the
  // staff-level 'races' permission that guards ordinary event edits.
  // Internal events (host_id null) stay staff-creatable.
  // ROLESWEEP.1b — ADMIN_ROLES judged at body.location_id (the event's own
  // location), not the caller's active studio.
  if (body.host_id && !hasRoleAtLocation(user, body.location_id, ADMIN_ROLES)) {
    return NextResponse.json({ success: false, error: 'Assigning a payment host requires manager access.' }, { status: 403 })
  }

  // EVENTS-HOST.4 — payment-routing security. If the operator assigned a
  // host, verify it's a real event_hosts row in THIS event's organization
  // (resolved from the event's location). Without this, an operator could
  // set host_id to another org's host and route this event's takings to
  // that org's Stripe account (an IDOR on the payout). Rejected BEFORE the
  // insert. host_id NULL/absent = internal UN1T event, no check needed.
  if (body.host_id) {
    const { data: loc } = await db
      .from('locations')
      .select('organization_id')
      .eq('id', body.location_id)
      .single()
    const { data: host } = await db
      .from('event_hosts')
      .select('id, organization_id')
      .eq('id', body.host_id)
      .single()
    if (!loc || !host || host.organization_id !== loc.organization_id) {
      return NextResponse.json({ success: false, error: 'invalid_host' }, { status: 400 })
    }
  }

  // EVENTS-EMAILCFG.1 — email-template IDOR guard. If the operator points
  // this event's confirmation/reminder email at a full email_templates row,
  // that row MUST belong to THIS event's location. Without this, an operator
  // could reference another location's template (leaking its HTML into this
  // event's live transactional emails). NULL/absent = shared shell, no check.
  const emailTemplateIds = [
    body.confirmation_email_template_id,
    body.reminder_email_template_id,
  ].filter(Boolean)
  if (emailTemplateIds.length > 0) {
    const { data: templates } = await db
      .from('email_templates')
      .select('id, location_id')
      .in('id', emailTemplateIds)
    const byId = new Map((templates || []).map((t) => [t.id, t]))
    for (const templateId of emailTemplateIds) {
      const tpl = byId.get(templateId)
      if (!tpl || tpl.location_id !== body.location_id) {
        return NextResponse.json({ success: false, error: 'invalid_template' }, { status: 400 })
      }
    }
  }

  // EVENT-COMMS-LOC (mig 553) — sending-location IDOR guard. The comms
  // identity location must be a real, non-anchor location in THIS event's
  // organization (resolved from the event's location). Without this, an
  // operator could point an event's SMS/email identity at another org's
  // location. NULL/absent = no override, no check needed.
  // SHELLYEVENTS.2 — the studio the event is held at must be one of this
  // organisation's own (it holds that studio's power on).
  const venueStudio = await judgeVenueStudioForEventLocation(db, { eventLocationId: body.location_id, venueLocationId: body.venue_location_id })
  if (!venueStudio.ok) return NextResponse.json({ success: false, error: venueStudio.error }, { status: 400 })

  if (body.sending_location_id) {
    const { data: loc } = await db.from('locations')
      .select('organization_id').eq('id', body.location_id).single()
    const { data: send } = await db.from('locations')
      .select('id, organization_id, is_host_anchor')
      .eq('id', body.sending_location_id).maybeSingle()
    if (!loc || !send || send.is_host_anchor || send.organization_id !== loc.organization_id) {
      return NextResponse.json({ success: false, error: 'invalid_sending_location' }, { status: 400 })
    }
  }

  // PUBLISHCHECK.1 — a staff-made event is born published, so one saved Active
  // is on sale from this insert: it is judged first, on its studio's clock. A
  // blocked create answers 409 with the reasons and inserts nothing. For staff
  // a passed date, a started session or closed booking never blocks (a race is
  // made late on race day): they ride the 201 as `warnings`. One saved with
  // Active off is not on sale and is not judged.
  let publishWarnings = []
  if (body.active !== false) {
    let zone
    try { zone = await getLocationZone(db, body.location_id) } catch { zone = undefined }
    const checks = await runPublishChecks(db, {
      kind: body.kind ?? 'race',
      host_id: body.host_id ?? null,
      race_date: body.kind === 'lead_gen' ? null : body.race_date,
      registration_opens_at: body.registration_opens_at ?? null,
      registration_closes_at: body.registration_closes_at ?? null,
      allowed_team_sizes: body.allowed_team_sizes,
      non_member_fee_cents: body.non_member_fee_cents ?? null,
      member_pricing_enabled: body.member_pricing_enabled ?? false,
      member_fee_cents: body.member_fee_cents ?? null,
      pricing_tiers: body.pricing_tiers ?? null,
      charity_enabled: body.charity_enabled ?? false,
      charity: body.charity ?? null,
      waves: body.waves || [],
    }, { audience: 'staff', zone })
    if (checks.blockers.length > 0) {
      return NextResponse.json(publishBlockedBody(checks.blockers), { status: 409 })
    }
    publishWarnings = checks.warnings
  }

  // EVENT-SLUG.1 — the public URL reads as place-date-time
  // (after every authorisation check above: a refused caller costs no
  // database read; the role sweep pins that).
  // (/event/stillorgan-oct17-1030): studio name + race_date + the earliest
  // wave. An explicit body.slug still wins (and clashes 409 as before);
  // the derived one takes a -2/-3 suffix instead. lead_gen (no date, no
  // waves) falls back to the name-based slug exactly as before.
  let slug = body.slug || null
  if (!slug) {
    const { data: studio } = await db
      .from('locations')
      .select('name')
      .eq('id', body.location_id)
      .maybeSingle()
    const base = eventSlug({
      place: studio?.name,
      date: body.kind === 'lead_gen' ? null : body.race_date,
      times: (body.waves || []).map((w) => w.start_time),
      name: body.name,
    })
    slug = await uniqueEventSlug(db, base)
  } else {
    // HOST-APPROVALS.1 — slugs are globally unique (public /event/[slug] has
    // no location filter; mig 451 enforces it). Pre-check for a clean 409
    // instead of a raw constraint error.
    const { data: slugClash } = await db.from('race_events').select('id').eq('slug', slug).maybeSingle()
    if (slugClash) {
      return NextResponse.json({
        success: false,
        error: `The URL slug "${slug}" is already used by another event. Pick a different name or slug.`,
      }, { status: 409 })
    }
  }

  const { data, error } = await db
    .from('race_events')
    .insert({
      location_id: body.location_id,
      kind: body.kind ?? 'race',
      capacity_mode: body.capacity_mode ?? 'teams',
      staff_required: body.staff_required ?? 1,
      name: body.name,
      slug,
      description: body.description ?? null,
      race_date: body.kind === 'lead_gen' ? null : body.race_date,
      registration_opens_at: body.registration_opens_at ?? null,
      registration_closes_at: body.registration_closes_at ?? null,
      allowed_team_sizes: body.allowed_team_sizes && body.allowed_team_sizes.length > 0
        ? [...body.allowed_team_sizes].sort((a, b) => a - b)
        : [1, 2, 4],
      active: body.active ?? true,
      member_pricing_enabled: body.member_pricing_enabled ?? false,
      members_only: body.members_only ?? false,
      // EVENTFORM.1 (mig 920) — named only when the body states it; otherwise
      // the column's own default decides (a new event does not require a phone).
      ...(typeof body.phone_required === 'boolean' ? { phone_required: body.phone_required } : {}),
      shared: body.shared ?? false,
      // EVENTS-HOST.4 — payment routing. NULL = internal (Revolut).
      host_id: body.host_id ?? null,
      // Only persist member_fee_cents when pricing is on — keeps the
      // table consistent ("if you see member_fee, member pricing is enabled").
      member_fee_cents: (body.member_pricing_enabled && body.member_fee_cents != null) ? body.member_fee_cents : null,
      non_member_fee_cents: body.non_member_fee_cents ?? null,
      payment_currency: body.payment_currency ?? 'EUR',
      tv_logos: Array.isArray(body.tv_logos) ? body.tv_logos : [],
      hero_image_url: body.hero_image_url ?? null,
      accent_hex: body.accent_hex ?? null,
      // EVENTS-EMAILCFG.1 (mig 385) — per-event email config. NULL = default.
      confirmation_email_subject: body.confirmation_email_subject ?? null,
      confirmation_email_intro: body.confirmation_email_intro ?? null,
      reminder_email_subject: body.reminder_email_subject ?? null,
      reminder_email_intro: body.reminder_email_intro ?? null,
      moved_email_subject: body.moved_email_subject ?? null,
      moved_email_intro: body.moved_email_intro ?? null,
      gap_email_subject: body.gap_email_subject ?? null,
      gap_email_intro: body.gap_email_intro ?? null,
      waitlist_email_subject: body.waitlist_email_subject ?? null,
      waitlist_email_intro: body.waitlist_email_intro ?? null,
      confirmation_email_template_id: body.confirmation_email_template_id ?? null,
      reminder_email_template_id: body.reminder_email_template_id ?? null,
      sending_location_id: body.sending_location_id ?? null,
      charity_enabled: body.charity_enabled ?? false,
      charity: body.charity ?? null,
      find_team: body.find_team ?? null,
      pricing_tiers: body.pricing_tiers ?? null,
      registration_questions: body.registration_questions ?? null,
      duration_minutes: body.duration_minutes ?? null,
      // SHELLYEVENTS.2 — where it is held.
      venue_location_id: venueStudio.venueLocationId,
      held_offsite: body.held_offsite ?? false,
      wave_window_minutes: body.wave_window_minutes ?? null,
      entry_policy: body.entry_policy ?? null,
    })
    .select()
    .single()

  if (error) {
    if (error.code === '23505' || /duplicate key|already exists|unique/i.test(error.message || '')) {
      return NextResponse.json({
        success: false,
        error: `A race with slug "${slug}" already exists at this location.`,
        code: 'duplicate_slug',
      }, { status: 409 })
    }
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }

  // Insert the waves (mig 083). Sorted by start_time so display_order
  // defaults match temporal order if the operator didn't set them.
  // lead_gen events have no waves — skip the whole block.
  const sortedWaves = [...(body.waves || [])].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
  if (sortedWaves.length === 0) {
    return NextResponse.json({ success: true, data: { ...data, waves: [] }, ...(publishWarnings.length > 0 ? { warnings: publishWarnings } : {}) }, { status: 201 })
  }
  const waveRows = sortedWaves.map((w, i) => ({
    race_event_id: data.id,
    start_time: w.start_time,
    capacity: w.capacity ?? null,
    label: w.label ?? null,
    display_order: w.display_order ?? i,
  }))
  const { data: insertedWaves, error: wavesErr } = await db
    .from('race_waves')
    .insert(waveRows)
    .select()
  if (wavesErr) {
    // Roll back the race insert so a failed wave create doesn't leave
    // an orphaned race_event with no waves (which would break public
    // signup). Best-effort delete; the race is unusable either way.
    await db.from('race_events').delete().eq('id', data.id)
    if (wavesErr.code === '23505' || /duplicate/i.test(wavesErr.message || '')) {
      return NextResponse.json({
        success: false,
        error: 'Two waves can\'t share the same start time.',
        code: 'duplicate_wave_time',
      }, { status: 409 })
    }
    return NextResponse.json({ success: false, error: `Race created but waves failed: ${wavesErr.message}` }, { status: 400 })
  }

  return NextResponse.json({ success: true, data: { ...data, waves: insertedWaves }, ...(publishWarnings.length > 0 ? { warnings: publishWarnings } : {}) }, { status: 201 })
}
