// POST / DELETE /api/events/[id]/checkin — per-person event attendance.
//
// POST   { team_member_id, race_registration_id }  → mark present (idempotent)
// POST   { code }  → the same, for a ticket QR the web door scanned (DOORMODE.1):
//        `code` is untrusted text; anything but a ticket this server signed
//        for THIS event answers 404 not_a_ticket and reads and writes nothing
// DELETE ?team_member_id=…&race_registration_id=…  → undo
// GET    the door list (the phone app and the web door's refresh)
//
// A repeat of a check-in already made answers 200 with already_checked_in and
// checked_in_at, writes nothing and emits nothing.
//
// Gated by the 'races' feature permission (door staff use it) + per-location
// access. Writes go through the service-role client; race_checkins has a
// UNIQUE(registration, member) so a double-tap is a no-op. Each check-in
// emits the race.checked_in contact-event (best-effort) for tag rules.

import { z } from 'zod'
import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { sumWaveCapacity } from '@/lib/event-signups'
import { checkinStatusRefusal } from '@/lib/placed-checkin'
import { resolveCheckinTarget as resolve, readDoorCode, writeCheckin, checkinAnswer, loadCheckinRoster, doorListAnswer, DOOR_EVENT_COLUMNS, NOT_A_TICKET } from '@/lib/event-checkin-write'
import { DOOR_CODE_MAX } from '@/lib/door-code'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

const Schema = z.union([
  z.object({ team_member_id: uuidLike, race_registration_id: uuidLike }),
  z.object({ code: z.string().min(1).max(DOOR_CODE_MAX) }),
])

export async function POST(request, props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  let { team_member_id, race_registration_id } = validation.data
  const scanned = typeof validation.data.code === 'string'
  if (scanned) {
    const named = readDoorCode(validation.data.code, params.id)
    if (!named) return NextResponse.json(NOT_A_TICKET, { status: 404 })
    team_member_id = named.memberId
    race_registration_id = named.registrationId
  }

  const db = createServerClient()
  const r = await resolve(db, params.id, race_registration_id, team_member_id)
  if (r.error) return NextResponse.json({ success: false, error: r.error }, { status: r.status })
  const guard = assertLocationAccessOr404(user, r.locationId)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the event's location, not the caller's active studio.
  if (!hasPermissionForLocation(user, r.locationId, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  // CHECKINSTATUS.1 — a cancelled or unpaid entry is not checked in (undo,
  // the DELETE below, is unaffected).
  const refusal = checkinStatusRefusal(r.registrationStatus)
  if (refusal) return NextResponse.json({ success: false, error: refusal, code: 'not_checkable', status: r.registrationStatus }, { status: 409 })

  const written = await writeCheckin(db, r, { eventId: params.id, checkedInBy: user.id, via: scanned ? 'web_scan' : null })
  if (written.error) {
    logError('event-checkin', 'check-in insert failed', { err: written.error, eventId: params.id, registrationId: r.registrationId })
    return NextResponse.json({ success: false, error: 'Could not check them in. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: checkinAnswer(r, written) })
}

export async function DELETE(request, props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const url = new URL(request.url)
  const team_member_id = url.searchParams.get('team_member_id') || ''
  const race_registration_id = url.searchParams.get('race_registration_id') || ''
  if (!team_member_id || !race_registration_id) {
    return NextResponse.json({ success: false, error: 'team_member_id and race_registration_id are required' }, { status: 400 })
  }

  const db = createServerClient()
  const r = await resolve(db, params.id, race_registration_id, team_member_id)
  if (r.error) return NextResponse.json({ success: false, error: r.error }, { status: r.status })
  const guard = assertLocationAccessOr404(user, r.locationId)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the event's location, not the caller's active studio.
  if (!hasPermissionForLocation(user, r.locationId, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const { error } = await db
    .from('race_checkins')
    .delete()
    .eq('race_registration_id', r.registrationId)
    .eq('team_member_id', r.member.id)
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 400 })

  return NextResponse.json({ success: true, data: { checked_in: false } })
}

// GET — the confirmed roster + per-member check-in state + live counts.
// Powers the mobile check-in screen and the web door's refresh (DOORMODE.1);
// service-role read avoids client-side RLS/embed pitfalls. Every field the
// phone app reads is unchanged; `others`, and each member's `pay`,
// `checked_in_at` and paid_* fields, are additions.
export async function GET(_request, props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const db = createServerClient()
  const { data: race } = await db
    .from('race_events')
    .select(`id, name, location_id, race_date, kind, slug, start_time, capacity, capacity_mode, active, ${DOOR_EVENT_COLUMNS}`)
    .eq('id', params.id)
    .single()
  if (!race) return NextResponse.json({ success: false, error: 'Event not found' }, { status: 404 })
  const guard = assertLocationAccessOr404(user, race.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the event's location, not the caller's active studio.
  if (!hasPermissionForLocation(user, race.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Events feature is disabled at this location' }, { status: 403 })
  }

  const roster = await loadCheckinRoster(db, race, { withPaid: true })
  if (roster.error) {
    logError('event-checkin', 'door list read failed', { err: roster.error, eventId: params.id })
    return NextResponse.json({ success: false, error: 'Could not load the list. Try again.' }, { status: 500 })
  }
  return NextResponse.json({
    success: true,
    data: {
      event: {
        id: race.id,
        name: race.name,
        kind: race.kind,
        isRace: (race.kind || 'race') === 'race',
        slug: race.slug,
        race_date: race.race_date,
        start_time: race.start_time,
        capacity: sumWaveCapacity(race.waves) ?? race.capacity,
        capacity_mode: race.capacity_mode,
        active: race.active,
      },
      ...doorListAnswer(roster),
    },
  })
}
