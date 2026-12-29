// /api/events/[id]
//
// Single-race read / update / soft-delete (active=false). Manager+
// at the race's location.

import { NextResponse } from 'next/server'
import { getCurrentUser, assertLocationAccessOr404, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { validateBody } from '@/lib/validate'
import { ADMIN_ROLES, MANAGER_ROLES } from '@/lib/schemas'
import { judgeEventOwnerChange } from '@/lib/event-owner'
import { EventUpdateSchema } from '@/lib/event-save-schemas'
import { judgeVenueStudioForEventLocation } from '@/lib/event-venue-studio'
import { getLocationZone } from '@/lib/location-time'
import { bookingWindow } from '@/lib/event-booking-window'
import { eventCanonicalUrl } from '@/lib/event-share'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { PUBLISH_CHECK_COLS, runPublishChecks, publishBlockedBody, saveMakesChargeable } from '@/lib/event-publish-checks'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The body schema lives in src/lib/event-save-schemas.js (OPENAPI-EVENTS.1),
// where the OpenAPI spec reads the same object; re-exported under its old name.
export const UpdateSchema = EventUpdateSchema

// PUBLISHCHECK.1 — the body keys that decide whether a booking charges
// anything and who is paid (eventTakesMoney, the host).
const CHARGE_KEYS = ['non_member_fee_cents', 'member_pricing_enabled', 'member_fee_cents', 'pricing_tiers', 'charity_enabled', 'charity', 'host_id']

async function loadRace(db, id) {
  return db
    .from('race_events')
    .select(`
      id, location_id, name, slug, description, race_date, kind, staff_required,
      registration_opens_at, registration_closes_at,
      allowed_team_sizes, active, capacity_mode, created_at, updated_at,
      member_pricing_enabled, member_fee_cents, non_member_fee_cents,
      members_only, phone_required, payment_currency, tv_logos, shared, host_id,
      hero_image_url, accent_hex,
      confirmation_email_subject, confirmation_email_intro,
      reminder_email_subject, reminder_email_intro,
      moved_email_subject, moved_email_intro,
      gap_email_subject, gap_email_intro,
      waitlist_email_subject, waitlist_email_intro,
      confirmation_email_template_id, reminder_email_template_id,
      sending_location_id, charity_enabled, charity, find_team, entry_policy, pricing_tiers, registration_questions, duration_minutes, wave_window_minutes,
      venue_location_id, held_offsite, venue_hire_fee_cents,
      waves:race_waves ( id, start_time, capacity, label, display_order ),
      registrations:race_registrations (
        id, status, race_started_at, race_finished_at, registered_at, wave_id,
        team_composition, active_payment_id,
        teams ( id, name, size, captain_contact_id,
          team_members ( id, name, email, role, is_member, member_validation_status )
        )
      )
    `)
    .eq('id', id)
    .single()
}


// HOST-EDIT.1 — org admins may manage a HOST event even though it lives on
// the host's own anchor location (no profile_locations row there): allowed
// when the event's host belongs to the caller's active org and the caller
// is ADMIN_ROLES. Falls back to the normal location guard otherwise.
async function hostEventOrgAccess(db, user, eventRow) {
  if (!eventRow?.host_id || !ADMIN_ROLES.includes(user.role)) return false
  const orgId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  if (!orgId) return false
  const { data: host } = await db
    .from('event_hosts')
    .select('id, organization_id')
    .eq('id', eventRow.host_id)
    .maybeSingle()
  return host?.organization_id === orgId
}

export async function GET(_request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const db = createServerClient()
  const { data, error } = await loadRace(db, params.id)
  if (error || !data) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }
  const guard = assertLocationAccessOr404(user, data.location_id)
  if (guard && !(await hostEventOrgAccess(db, user, data))) return guard
  // ROLESWEEP.1b — `races` judged at the event's location on the member path.
  // The host path (guard set, hostEventOrgAccess passed: ADMIN_ROLES at the
  // active studio + the active org) acts from the active studio, as before.
  if (!hasPermissionForLocation(user, guard ? user.activeLocation?.id : data.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  // EVENTFORM.APP — the phone says whether booking is open and shares the
  // page's one address; both rules stay here.
  const [zone, base] = await Promise.all([getLocationZone(db, data.location_id), resolveCustomerBaseUrl(db, data.location_id)])
  const { state } = bookingWindow(data, { zone })
  return NextResponse.json({ success: true, data: { ...data, booking_state: state, public_url: eventCanonicalUrl(base, data.slug) } })
}

export async function PUT(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const validation = await validateBody(request, UpdateSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const db = createServerClient()
  const { data: existing, error: lookupErr } = await db
    .from('race_events')
    .select('id, location_id, host_id, active, status, venue_hire_fee_cents, confirmation_email_template_id, reminder_email_template_id')
    .eq('id', params.id)
    .single()
  if (lookupErr || !existing) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }
  const guard = assertLocationAccessOr404(user, existing.location_id)
  if (guard && !(await hostEventOrgAccess(db, user, existing))) return guard
  // ROLESWEEP.1b — `races` judged at the event's location on the member path.
  // The host path (guard set, hostEventOrgAccess passed: ADMIN_ROLES at the
  // active studio + the active org) acts from the active studio, as before.
  if (!hasPermissionForLocation(user, guard ? user.activeLocation?.id : existing.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  // EVENTS-HOST.4 — changing the payee (assign, switch, or clear) routes
  // ticket money, so it's gated to ADMIN_ROLES — matching who can manage the
  // host itself. An UNCHANGED host_id (staff editing other fields of a
  // hosted event) passes untouched; only an actual payee change is gated.
  // ROLESWEEP.1b — ADMIN_ROLES judged at the event's location on the member
  // path. The host path (guard set) already required ADMIN_ROLES in
  // hostEventOrgAccess, so it is not re-judged here.
  if (body.host_id !== undefined
      && (body.host_id || null) !== (existing.host_id || null)
      && !guard && !hasRoleAtLocation(user, existing.location_id, ADMIN_ROLES)) {
    return NextResponse.json({ success: false, error: 'Changing the payment host requires manager access.' }, { status: 403 })
  }

  // HIREFEE.1 — the per-event venue hire fee override. A change (an unchanged
  // value re-sent by the form passes) is ADMIN_ROLES only, judged like a payee
  // change, and only on an event that has a host after this save. Only this
  // column changes: a host_hire_fees row that already exists keeps its frozen
  // amount (the charge run re-prices a row only while it is still pending).
  if (body.venue_hire_fee_cents !== undefined
      && (body.venue_hire_fee_cents ?? null) !== (existing.venue_hire_fee_cents ?? null)) {
    if (!guard && !hasRoleAtLocation(user, existing.location_id, ADMIN_ROLES)) {
      return NextResponse.json({ success: false, error: 'Changing the venue hire fee requires manager access.' }, { status: 403 })
    }
    const hostAfter = body.host_id !== undefined ? body.host_id : existing.host_id
    if (!hostAfter) {
      return NextResponse.json({ success: false, error: 'Only an event with a host has a venue hire fee.' }, { status: 400 })
    }
  }

  // EVENT-OWNER.1 — moving the event to another studio. Every location-bound
  // check below (host org, templates, sending location) judges the TARGET.
  const ownerChanging = Boolean(body.location_id) && body.location_id !== existing.location_id
  if (ownerChanging) {
    const verdict = await judgeEventOwnerChange({ db, user, existing, targetLocationId: body.location_id, nextHostId: body.host_id })
    if (!verdict.ok) return NextResponse.json({ success: false, error: verdict.error }, { status: verdict.status })
  }
  const ownerLocationId = ownerChanging ? body.location_id : existing.location_id

  // EVENTS-HOST.4 — payment-routing security. When the caller reassigns the
  // payee, verify the target host is a real event_hosts row in THIS event's
  // organization (resolved from the event's location). Otherwise an operator
  // could route this event's takings to another org's Stripe account (IDOR).
  // host_id flows through the generic `updates` patch below; validate it
  // here first. host_id NULL/absent = internal UN1T event, no check needed.
  if (body.host_id) {
    const { data: loc } = await db
      .from('locations')
      .select('organization_id')
      .eq('id', ownerLocationId)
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

  // EVENTS-EMAILCFG.1 — email-template IDOR guard. A confirmation/reminder
  // template pointer must reference an email_templates row in THIS event's
  // location, otherwise an operator could pull another location's template
  // HTML into this event's live transactional emails. NULL/absent = shared
  // shell (no check). Runs before the scalar patch below persists the ids.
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
      if (!tpl || tpl.location_id !== ownerLocationId) {
        return NextResponse.json({ success: false, error: 'invalid_template' }, { status: 400 })
      }
    }
  }
  // EVENT-OWNER.1 — a template is per studio, so a move drops a stored
  // pointer the caller did not replace (back to the shared shell) rather
  // than leave the event on the old studio's template.
  const ownerTemplateResets = {}
  if (ownerChanging) {
    for (const k of ['confirmation_email_template_id', 'reminder_email_template_id']) {
      if (body[k] === undefined && existing[k]) ownerTemplateResets[k] = null
    }
  }

  // EVENT-COMMS-LOC (mig 553) — sending-location IDOR guard. The comms
  // identity location must be a real, non-anchor location in THIS event's
  // organization (resolved from the event's location). Without this, an
  // operator could point an event's SMS/email identity at another org's
  // location. NULL/absent = no override, no check needed. Value reaches the
  // DB through the generic `updates = { ...body }` patch below.
  if (body.sending_location_id) {
    const { data: loc } = await db.from('locations')
      .select('organization_id').eq('id', ownerLocationId).single()
    const { data: send } = await db.from('locations')
      .select('id, organization_id, is_host_anchor')
      .eq('id', body.sending_location_id).maybeSingle()
    if (!loc || !send || send.is_host_anchor || send.organization_id !== loc.organization_id) {
      return NextResponse.json({ success: false, error: 'invalid_sending_location' }, { status: 400 })
    }
  }

  // SHELLYEVENTS.2 — same guard for the studio the event is held at (it holds
  // that studio's power on). Reaches the DB through the same generic patch.
  if (body.venue_location_id) {
    const venueStudio = await judgeVenueStudioForEventLocation(db, { eventLocationId: ownerLocationId, venueLocationId: body.venue_location_id })
    if (!venueStudio.ok) return NextResponse.json({ success: false, error: venueStudio.error }, { status: 400 })
  }

  // PUBLISHCHECK.1 — two moments of this save are judged, on the event AS THE
  // SAVE WOULD LEAVE IT, before anything is written (blocked = 409, the reasons):
  //   - switching Active back ON puts a published event on sale again: the full
  //     checks. For staff a passed date or closed booking never blocks (a past
  //     event must be able to come back): those are `warnings` on the 200.
  //   - a save that leaves an event ON SALE but makes it chargeable where it
  //     was not (saveMakesChargeable: a free event given a price, a paid one
  //     given another host): the Stripe part alone.
  // Any other save asks nothing: an event left on sale, paid as it was with
  // the host it had, is never judged again, nor one left off sale.
  let publishWarnings = []
  const published = existing.status === 'published'
  const turningOn = published && body.active === true && existing.active === false
  const staysOnSale = published && existing.active === true && body.active !== false
  const touchesCharge = CHARGE_KEYS.some((k) => body[k] !== undefined)
  if (turningOn || (staysOnSale && touchesCharge)) {
    const { data: stored, error: storedErr } = await db
      .from('race_events')
      .select(PUBLISH_CHECK_COLS)
      .eq('id', params.id)
      .single()
    if (storedErr || !stored) {
      return NextResponse.json({ success: false, error: 'The event could not be checked. Nothing changed. Try again.' }, { status: 500 })
    }
    const after = { ...stored, active: true }
    for (const k of ['race_date', 'registration_opens_at', 'registration_closes_at', 'allowed_team_sizes', ...CHARGE_KEYS]) {
      if (body[k] !== undefined) after[k] = body[k]
    }
    if (body.waves) after.waves = body.waves
    if (turningOn || saveMakesChargeable(stored, after)) {
      // A move to another studio is judged on that studio's clock; an unread
      // zone leaves the stored studio's.
      let zone
      if (ownerChanging) {
        try { zone = await getLocationZone(db, ownerLocationId) } catch { zone = undefined }
      }
      const checks = await runPublishChecks(db, after, { audience: 'staff', zone, only: turningOn ? null : 'stripe' })
      if (checks.blockers.length > 0) return NextResponse.json(publishBlockedBody(checks.blockers), { status: 409 })
      publishWarnings = checks.warnings
    }
  }

  // Pull waves out before building the race_events update payload —
  // they go to a different table.
  const wavesInput = body.waves
  const updates = { ...body, ...ownerTemplateResets }
  delete updates.waves
  if (!ownerChanging) delete updates.location_id
  if (Array.isArray(updates.allowed_team_sizes)) {
    updates.allowed_team_sizes = [...updates.allowed_team_sizes].sort((a, b) => a - b)
  }
  for (const k of Object.keys(updates)) if (updates[k] === undefined) delete updates[k]

  // Race-event scalar updates first (if any).
  if (Object.keys(updates).length > 0) {
    const { error: raceErr } = await db
      .from('race_events')
      .update(updates)
      .eq('id', params.id)
    if (raceErr) {
      return NextResponse.json({ success: false, error: raceErr.message }, { status: 400 })
    }
  }

  // Wave diff-and-apply (mig 083). When the caller submits waves[],
  // it's the new authoritative set:
  //   - Rows with id matching an existing wave  → UPDATE
  //   - Rows with no id (or unmatched id)       → INSERT
  //   - Existing waves not present in the new set → DELETE
  // We fetch existing waves first to compute the delete set. Wave
  // deletes cascade to set race_registrations.wave_id = NULL on any
  // already-registered teams that pointed at the dropped wave —
  // operator should be aware before doing this in a live race.
  if (wavesInput) {
    const { data: existingWaves } = await db
      .from('race_waves')
      .select('id')
      .eq('race_event_id', params.id)
    const existingIds = new Set((existingWaves || []).map(w => w.id))
    const submittedIds = new Set(wavesInput.filter(w => w.id).map(w => w.id))

    // Delete waves not in the submitted set.
    const toDelete = [...existingIds].filter(id => !submittedIds.has(id))
    if (toDelete.length > 0) {
      const { error: delErr } = await db
        .from('race_waves')
        .delete()
        .in('id', toDelete)
      if (delErr) {
        return NextResponse.json({ success: false, error: `Wave delete failed: ${delErr.message}` }, { status: 400 })
      }
    }

    // Apply each submitted wave (insert or update).
    const sorted = [...wavesInput].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
    for (let i = 0; i < sorted.length; i++) {
      const w = sorted[i]
      const row = {
        start_time: w.start_time,
        capacity: w.capacity ?? null,
        label: w.label ?? null,
        display_order: w.display_order ?? i,
      }
      if (w.id && existingIds.has(w.id)) {
        const { error: upErr } = await db
          .from('race_waves')
          .update(row)
          .eq('id', w.id)
        if (upErr) {
          return NextResponse.json({ success: false, error: `Wave update failed: ${upErr.message}` }, { status: 400 })
        }
      } else {
        const { error: insErr } = await db
          .from('race_waves')
          .insert({ ...row, race_event_id: params.id })
        if (insErr) {
          if (insErr.code === '23505' || /duplicate/i.test(insErr.message || '')) {
            return NextResponse.json({
              success: false,
              error: 'Two waves can\'t share the same start time.',
              code: 'duplicate_wave_time',
            }, { status: 409 })
          }
          return NextResponse.json({ success: false, error: `Wave insert failed: ${insErr.message}` }, { status: 400 })
        }
      }
    }
  }

  // Re-load with waves joined for the response.
  const { data: refreshed } = await loadRace(db, params.id)
  return NextResponse.json({ success: true, data: refreshed, ...(publishWarnings.length > 0 ? { warnings: publishWarnings } : {}) })
}

export async function DELETE(_request, props) {
  const params = await props.params;
  // Soft delete via active=false — preserves race_registrations
  // for historical record.
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasRoleAtAnyLocation(user, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Manager+ required' }, { status: 403 })
  }
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const db = createServerClient()
  const { data: existing } = await db
    .from('race_events')
    .select('id, location_id')
    .eq('id', params.id)
    .single()
  if (!existing) return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  const guard = assertLocationAccessOr404(user, existing.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the event's location, not the caller's active studio.
  if (!hasRoleAtLocation(user, existing.location_id, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Manager+ required' }, { status: 403 })
  }
  if (!hasPermissionForLocation(user, existing.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const { error } = await db
    .from('race_events')
    .update({ active: false })
    .eq('id', params.id)

  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
