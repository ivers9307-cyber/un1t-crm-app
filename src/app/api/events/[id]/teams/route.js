// /api/events/[id]/teams
//
// GET   — list all registrations for a race with team + members, plus the
//         move history (EVENT-MOVE.1): `last_move` per registration and a
//         top-level `moved_out`
// POST  — manually create a team registration (no payment flow)
//
// GET is open to anyone holding `races` at the event's studio (the phone app
// reads it too). POST is manager+ there (MANAGER_ROLES at the event's studio,
// the rule of the move, cancel and place routes beside it): 404 for an event
// outside the caller's studios, 403 for a person there without the role.
//
// POST respects the time's capacity, by the count the host's "Add attendee"
// uses (manualCapacityGate): a full time answers 409 `over_capacity` with
// `spots_left`, and only `confirm_over_capacity: true` adds anyway; a count
// that could not be read answers 503 `capacity_unknown` unless already
// confirmed.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser, assertLocationAccessOr404, hasRoleAtLocation } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { validateBody } from '@/lib/validate'
import { createManualEntry } from '@/lib/manual-entry'
import { manualCapacityGate, placesLeftLine } from '@/lib/manual-entry-capacity'
import { MANAGER_ROLES } from '@/lib/schemas'
import { triggerSequencesForRaceRegistered } from '@/lib/sequences'
import { addEventAttendeesToHostList } from '@/lib/host-contact-list'
import { logError } from '@/lib/log'
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { loadMoveHistory } from '@/lib/registration-move-history'
import { resolveRegistrationQuestions, answersForDisplay } from '@/lib/registration-questions'
import { entryLeadName } from '@/lib/registration-entry'
import { pendingLapsed } from '@/lib/entry-policy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Entry ids per payments query: keeps the `in.(…)` URL short.
const PAYMENT_ID_CHUNK = 200

const CreateTeamSchema = z.object({
  team_name: z.string().trim().min(1).max(200),
  team_size: z.number().int().positive().max(50),
  wave_id: z.string().uuid(),
  members: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().email().max(320).nullable().optional(),
    role: z.enum(['captain', 'member']).optional(),
  })).min(1).max(50),
  confirm_over_capacity: z.boolean().optional(),
})

async function loadRaceForAccess(db, raceId) {
  return db
    .from('race_events')
    .select('id, location_id, allowed_team_sizes, capacity_mode, entry_policy, registration_questions, waves:race_waves ( id, capacity )')
    .eq('id', raceId)
    .single()
}

export async function GET(_request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const db = createServerClient()
  const { data: race, error: raceErr } = await loadRaceForAccess(db, params.id)
  if (raceErr || !race) return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  const guard = assertLocationAccessOr404(user, race.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the event's location, not the caller's active studio.
  if (!hasPermissionForLocation(user, race.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  // Every entry and every payment, paged: a select returns at most 1,000 rows
  // and says nothing when it stops there. Each page is ordered on a unique key
  // (the row's id breaks a tie on the time). A page that fails fails the whole
  // read: never a part of the list.
  let regs
  let payments = []
  try {
    regs = await selectAll((from, to) => db
      .from('race_registrations')
      .select(`
      id, status, registered_at, team_composition, wave_id, answers,
      race_started_at, race_finished_at,
      looking_for_team, placed_into_registration_id, placed_at,
      contact:contact_id ( first_name, last_name, email, phone ),
      teams:team_id (
        id, name, size, captain_contact_id,
        team_members ( id, name, email, role, is_member, member_validation_status, answers )
      ),
      wave:wave_id ( id, start_time, label )
    `)
      .eq('race_event_id', params.id)
      .order('registered_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to))
    // RACE2.6 — attach each registration's latest payment (id, status,
    // checkout url) so the manage UI can surface a "copy payment link"
    // action for teams still awaiting payment. Read in chunks of entries (an
    // id list in the URL has its own limit); an entry's payments all sit in
    // its chunk, newest first.
    payments = await selectAllByKeys(regs.map((r) => r.id), (ids, from, to) => db
      .from('race_payments')
      .select('id, race_registration_id, kind, status, payment_checkout_url, contact_email, contact_phone, contact_name, created_at')
      .in('race_registration_id', ids)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to), { chunkSize: PAYMENT_ID_CHUNK })
  } catch (err) {
    logError('races-teams', 'entries read failed', { err, eventId: params.id })
    return NextResponse.json({ success: false, error: 'Could not load the entries. Try again.' }, { status: 500 })
  }

  const regIds = regs.map((r) => r.id)
  if (regIds.length > 0) {
    const byReg = {}
    for (const pmt of payments) {
      // EVENT-MOVE.5 — `payment` is the ENTRY's payment (its link, its
      // status); a price-difference payment for a move is not it.
      if ((pmt.kind || 'entry') !== 'entry') continue
      if (!byReg[pmt.race_registration_id]) {
        byReg[pmt.race_registration_id] = {
          id: pmt.id,
          status: pmt.status,
          checkout_url: pmt.payment_checkout_url || null,
          // Who the entry's payment names, for the card and the confirm
          // dialogs (render only).
          contact_phone: pmt.contact_phone || null,
          contact_name: pmt.contact_name || null,
          contact_email: pmt.contact_email || null,
        }
      }
    }
    for (const r of regs) r.payment = byReg[r.id] || null
  }
  // EVENT-MOVE.5 — the person a payment link for the difference is emailed
  // to, so the confirm names the recipient (entryLeadEmail's order).
  for (const r of regs) r.lead_name = entryLeadName({ registration: r, payment: r.payment || null })

  const { lastMoveByReg, movedOut } = await loadMoveHistory(db, { eventId: params.id, regIds })
  for (const r of regs) r.last_move = lastMoveByReg[r.id] || null
  // QUESTIONS.1 — answers as label/value rows: the entry's and each person's.
  const questions = resolveRegistrationQuestions(race)
  for (const r of regs) {
    r.answers_display = answersForDisplay(questions.filter((q) => q.per !== 'person'), r.answers, null)
    for (const m of r.teams?.team_members || []) m.answers_display = answersForDisplay(questions.filter((q) => q.per === 'person'), null, m.answers)
  }
  // ENTRYPOLICY.1 — an unpaid entry past the event's hold no longer holds its
  // place; the Teams page shows it as "Lapsed (unpaid)". The row stays: staff
  // may still confirm it by hand or delete it.
  const nowMs = Date.now()
  for (const r of regs) r.lapsed = pendingLapsed(r, nowMs, race)

  return NextResponse.json({ success: true, data: regs, moved_out: movedOut })
}

export async function POST(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }

  const validation = await validateBody(request, CreateTeamSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const db = createServerClient()
  const { data: race, error: raceErr } = await loadRaceForAccess(db, params.id)
  if (raceErr || !race) return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  const guard = assertLocationAccessOr404(user, race.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the event's location, not the caller's active studio.
  if (!hasPermissionForLocation(user, race.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature is disabled at this location' }, { status: 403 })
  }
  // Manager+ AT THE EVENT'S studio, as the routes beside this one ask.
  if (!hasRoleAtLocation(user, race.location_id, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  // Capacity, by the count the host's "Add attendee" uses. A time that is not
  // this event's is left to createManualEntry's own refusal below.
  const wave = (race.waves || []).find((w) => w.id === body.wave_id) || null
  if (wave) {
    const gate = await manualCapacityGate(db, { race, wave, partySize: body.team_size, confirmed: body.confirm_over_capacity === true })
    if (!gate.ok) {
      if (gate.code === 'capacity_unknown') {
        return NextResponse.json({ success: false, code: 'capacity_unknown', error: 'The places left could not be checked. Try again.' }, { status: 503 })
      }
      return NextResponse.json({
        success: false,
        code: 'over_capacity',
        // Full, or places left but not enough for this party (the host door's own sentence).
        error: gate.spotsLeft > 0
          ? placesLeftLine('That time', gate.spotsLeft, body.team_size)
          : 'That time is full. If you add them anyway, the event will be over its limit.',
        spots_left: gate.spotsLeft,
      }, { status: 409 })
    }
  }

  // HOSTTOOLS.1 — the entry itself (size, roster and wave checks, contacts,
  // the team row, the confirmed registration) is createManualEntry, the one
  // core this route shares with the host's "Add attendee". No payment flow.
  const entry = await createManualEntry(db, {
    race,
    teamName: body.team_name,
    teamSize: body.team_size,
    waveId: body.wave_id,
    members: body.members,
  })
  if (!entry.ok) {
    return NextResponse.json({
      success: false,
      error: entry.error,
      ...(entry.code ? { code: entry.code } : {}),
    }, { status: entry.status })
  }
  const registration = { id: entry.registrationId, registered_at: entry.registeredAt }
  const { teamId, teamName } = entry

  // Fire the race_registered sequence trigger (Tier 1A). Best-effort.
  try {
    await triggerSequencesForRaceRegistered(registration.id)
  } catch (e) {
    console.warn(`[races-teams] race_registered trigger failed: ${e?.message || e}`)
  }

  // HOST-EMAIL.1 — operator-added teams are confirmed immediately: sync this
  // event's attendees into the host's contact list (no-op for internal
  // events). Fire-and-forget with its own catch — never affects the response.
  try {
    await addEventAttendeesToHostList(db, params.id)
  } catch (e) {
    logError('races-teams', 'host contact list sync (manual add) failed', { err: e })
  }

  return NextResponse.json({
    success: true,
    data: {
      registration_id: registration.id,
      team_id: teamId,
      team_name: teamName,
      registered_at: registration.registered_at,
    },
  })
}
