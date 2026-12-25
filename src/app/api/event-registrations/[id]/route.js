// /api/event-registrations/[id]
//
// PUT    — move a registration to a different wave, change status,
//          or update team_composition. Manager+ at race location.
// DELETE — remove the registration entirely (and ON DELETE CASCADE
//          from race_registrations doesn't take the team — teams
//          live across events).
//
// FINDTEAM.8 (I3, M4): a placed solo's row (status 'placed') is history — it
// holds their payment and placement record — so PUT and DELETE refuse it (409
// not_active). DELETE also refuses a team entry that solos were placed into
// (409 has_placed_solos): deleting it would leave their placement pointing at
// nothing.
//
// Note: race-day timing routes (start/finish/reset) live at
// /api/registrations/[id]/race-* — they're a separate concern.
// This route is for team management edits.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { validateBody } from '@/lib/validate'
import { placedSolosRefusal, releaseCancelledEntryPromo } from '@/lib/race-cancel'
import { entryEverPaid, releasePromoForDeletedEntry } from '@/lib/promo-codes'
import { triggerSequencesForRaceRegistered } from '@/lib/sequences'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UpdateSchema = z.object({
  wave_id: z.string().uuid().optional(),
  status: z.enum(['pending_payment', 'confirmed', 'cancelled', 'no_show']).optional(),
})

const placedRefusal = (verb) => NextResponse.json({
  success: false,
  error: 'not_active',
  message: `This entrant has been placed in a team, so their own entry is no longer active and cannot be ${verb}.`,
}, { status: 409 })

async function loadReg(db, regId) {
  return db
    .from('race_registrations')
    .select(`
      id, status, wave_id, race_event_id, team_id, promo_code_id,
      race:race_event_id ( id, location_id, waves:race_waves ( id ) )
    `)
    .eq('id', regId)
    .single()
}

export async function PUT(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature not enabled for your account' }, { status: 403 })
  }

  const validation = await validateBody(request, UpdateSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const db = createServerClient()
  const { data: reg, error: lookupErr } = await loadReg(db, params.id)
  if (lookupErr || !reg) {
    return NextResponse.json({ success: false, error: 'Registration not found' }, { status: 404 })
  }
  const guard = assertLocationAccessOr404(user, reg.race?.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the registration's event location, not the caller's active studio.
  if (!hasPermissionForLocation(user, reg.race?.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature not enabled for your account' }, { status: 403 })
  }
  if (reg.status === 'placed') return placedRefusal('changed')

  const updates = {}
  if (body.wave_id) {
    // Wave must belong to the same race.
    const validWaves = (reg.race?.waves || []).map((w) => w.id)
    if (!validWaves.includes(body.wave_id)) {
      return NextResponse.json({
        success: false,
        error: 'Wave does not belong to this race.',
      }, { status: 400 })
    }
    updates.wave_id = body.wave_id
  }
  if (body.status) updates.status = body.status
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ success: true, data: { unchanged: true } })
  }

  // EVENTSEQ.1 — confirming a pending entry by hand (paid another way). The
  // move from pending_payment is written on its own, conditionally, so exactly
  // one writer makes it: this route or the entry's payment landing at the same
  // moment (markRacePaymentStatus). Whoever moved the row starts the
  // race_registered follow-up, straight away: the entry IS confirmed now, and
  // if the general update below then failed, a retry would read `confirmed`
  // and start nothing, so waiting would lose the follow-up for good.
  if (body.status === 'confirmed' && reg.status === 'pending_payment') {
    const { data: moved, error: moveErr } = await db
      .from('race_registrations')
      .update({ status: 'confirmed' })
      .eq('id', params.id)
      .eq('status', 'pending_payment')
      .select('id')
    if (moveErr) {
      return NextResponse.json({ success: false, error: moveErr.message }, { status: 400 })
    }
    if (Array.isArray(moved) && moved.length > 0) {
      // Best-effort: never fails the save.
      try {
        await triggerSequencesForRaceRegistered(params.id)
      } catch (e) {
        logWarn('event-registrations', 'race_registered trigger failed after a confirm by hand', { err: e, registrationId: params.id })
      }
    }
  }

  const { error } = await db
    .from('race_registrations')
    .update(updates)
    .eq('id', params.id)
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }
  // EVENTSEQ.1 — an entry cancelled while unpaid gives its promo use back
  // (once; a paid entry keeps it). Best-effort: the save is done.
  if (body.status === 'cancelled') await releaseCancelledEntryPromo(db, params.id, reg.status)
  return NextResponse.json({ success: true, data: { applied: updates } })
}

export async function DELETE(_request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  if (!hasPermissionAtAnyLocation(user, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature not enabled for your account' }, { status: 403 })
  }

  const db = createServerClient()
  const { data: reg, error: lookupErr } = await loadReg(db, params.id)
  if (lookupErr || !reg) {
    return NextResponse.json({ success: false, error: 'Registration not found' }, { status: 404 })
  }
  const guard = assertLocationAccessOr404(user, reg.race?.location_id)
  if (guard) return guard
  // ROLESWEEP.1b — judged at the registration's event location, not the caller's active studio.
  if (!hasPermissionForLocation(user, reg.race?.location_id, 'races')) {
    return NextResponse.json({ success: false, error: 'Races feature not enabled for your account' }, { status: 403 })
  }
  if (reg.status === 'placed') return placedRefusal('deleted')

  const { count: placedCount, error: placedErr } = await db
    .from('race_registrations')
    .select('id', { count: 'exact', head: true })
    .eq('placed_into_registration_id', params.id)
  if (placedErr) {
    return NextResponse.json({ success: false, error: 'Could not check for placed entrants. Nothing was deleted.' }, { status: 500 })
  }
  if ((placedCount || 0) > 0) {
    // FINDTEAM.9 — the same body the cancel route answers (placedSolosRefusal).
    return NextResponse.json(placedSolosRefusal(placedCount, 'deleted'), { status: 409 })
  }

  // EVENTSEQ.1 — an unpaid entry that is deleted gives its promo use back.
  // The paid check comes first (while the entry's payments are still there),
  // then the delete, asking for the row it removed, then the use of THAT row
  // (releasePromoForDeletedEntry): a delete that fails removes nothing and
  // gives nothing back. Best effort after the delete; its answer stands.
  const paid = reg.promo_code_id ? await entryEverPaid(db, params.id) : undefined
  const { data: gone, error } = await db
    .from('race_registrations')
    .delete()
    .eq('id', params.id)
    .select('id, promo_code_id')
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }
  try {
    const released = await releasePromoForDeletedEntry(db, Array.isArray(gone) ? gone[0] : gone, { statusBefore: reg.status, paid })
    if (!released.ok) logWarn('event-registrations', 'promo use not given back for a deleted unpaid entry', { registrationId: params.id, promo_code_id: released.codeId, err: released.error })
  } catch (e) {
    logWarn('event-registrations', 'promo use not given back for a deleted unpaid entry', { registrationId: params.id, err: e })
  }
  return NextResponse.json({ success: true })
}
