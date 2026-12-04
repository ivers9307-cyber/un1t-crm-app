// /api/schedule/blocks/[id]/assignments — POST
//
// Assigns one or more coaches to a shift_block. shift_blocks +
// shift_assignments are the source of truth; mobile + reports read them
// (normalised to the legacy shape). The old public.shifts mirror + its
// mig 068 trigger were dropped in mig 238.
//
// Two modes, picked by which field the client sends:
//   { profile_id }           — legacy single-coach mode. Response is
//                              { success, data, warnings? } and 4xx on
//                              already-assigned / at-capacity, matching
//                              the original contract used by existing
//                              callers.
//   { profile_ids: [uuid] }  — SCHEDULE-MULTI-COACH.1. Iterates the list,
//                              capacity-checks per-coach (running count
//                              advances as we go), inserts each. Returns
//                              { success, assigned, skipped, warnings? }
//                              with per-coach outcomes — the operator
//                              sees exactly who was added and who wasn't.
//
// Capacity (block.max_coaches) is enforced at this layer, not via CHECK,
// so an admin override ("we really do need a 16th coach today") stays
// possible by passing { allow_over_capacity: true }.
//
// SCHEDROLES.1 — authority is the caller's role at the BLOCK's location, not
// `user.role` (the ACTIVE studio's). The pre-check is only "manages
// somewhere"; the real decision runs once the block is loaded.
//
// Time-off conflicts are surfaced as warnings (advisory; mirrors the
// legacy /api/schedule/shifts POST), not a hard block.
//
// CROSSGAP.1 — a CLASH is a question, asked before the save: a coach who
// would overlap another of their shifts (any studio of the organisation), or
// be due at the other studio less than STUDIO_TRAVEL_MINUTES after a class
// here (or before), is HELD, not assigned, until the caller confirms with
// { confirm_clashes: true }. Single-coach mode answers 409 code 'shift_clash'
// with the sentence; multi-coach mode assigns the clear coaches and returns
// the held ones in `skipped` (reason 'clash') and `clashes`. A confirmed clash
// with another studio's shift tells that studio's managers
// (src/lib/shift-clash-notices.js). The rule: src/lib/shift-overlaps.js.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccessOr404, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { validateBody } from '@/lib/validate'
import { uuidLike, MANAGER_ROLES } from '@/lib/schemas'
import { logRosterChange } from '@/lib/roster-change-log'
import { notifyRosterChanges } from '@/lib/roster-change-notify'
import { isLiveAssignment, liveAssignments } from '@/lib/roster'
import { isRosterableProfile, notRosterableError } from '@/lib/roster-write'
import { findShiftClashes, clashQuestion, clashForClient, SHIFT_CLASH_CODE, CLASH_UNCHECKED_LINE } from '@/lib/shift-overlaps'
import { recordAndSendClashNotices } from '@/lib/shift-clash-notices'
import { readAvailabilityLeave } from '@/lib/availability-leave'
import { leaveWarningLine, availabilityUncheckedLine } from '@shared/unavailable-days'
import { logWarn } from '@/lib/log'

const AssignSchema = z.object({
  profile_id: uuidLike.optional(),
  profile_ids: z.array(uuidLike).min(1).max(50).optional(),
  notes: z.string().max(2000).nullable().optional(),
  allow_over_capacity: z.boolean().optional(),
  // CROSSGAP.1 — "assign anyway": the manager has seen the clash.
  confirm_clashes: z.boolean().optional(),
}).refine(
  (d) => Boolean(d.profile_id) !== (Array.isArray(d.profile_ids) && d.profile_ids.length > 0),
  { message: 'Provide exactly one of profile_id or profile_ids' },
)

const ASSIGNMENT_SELECT = `
  id, block_id, profile_id, notes, status, assigned_at,
  profiles:profile_id(id, full_name, email, avatar_url, role)
`

export async function POST(request, props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user || !hasRoleAtAnyLocation(user, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  const validation = await validateBody(request, AssignSchema)
  if (!validation.ok) return validation.response
  const body = validation.data
  const isLegacySingle = Boolean(body.profile_id)

  const db = createServerClient()

  // Block lookup — also our location-ownership gate.
  const { data: block, error: blockErr } = await db
    .from('shift_blocks')
    .select('id, location_id, block_date, max_coaches, start_time, end_time, roster_id, rosters:roster_id(status), shift_templates(name, kind)')
    .eq('id', params.id)
    .single()

  if (blockErr || !block) {
    return NextResponse.json({ success: false, error: 'Block not found' }, { status: 404 })
  }

  // SCHEDROLES.1 — an outsider to the block's studio gets 404 (the id is not
  // confirmed); a member who is not a manager THERE gets 403. Master bypasses
  // both inside the helpers.
  const notHere = assertLocationAccessOr404(user, block.location_id)
  if (notHere) return notHere
  if (!hasRoleAtLocation(user, block.location_id, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  // Normalise to an array; dedupe so a doubled-up client send doesn't
  // produce ambiguous outcomes.
  const allRequestedIds = isLegacySingle
    ? [body.profile_id]
    : Array.from(new Set(body.profile_ids))

  // SCHEDROLES.1 — only a coach who belongs to the BLOCK's studio can be put
  // on it, master included. Checked before any leave or double-booking read
  // and before the insert, so a foreign profile id never produces a warning
  // naming someone at another studio, their leave, or their other shifts.
  // Fail closed: an unreadable membership list assigns nobody.
  const { data: memberRows, error: memberErr } = await db
    .from('profile_locations')
    .select('profile_id')
    .eq('location_id', block.location_id)
    .in('profile_id', allRequestedIds)
  if (memberErr) {
    return NextResponse.json({ success: false, error: memberErr.message }, { status: 500 })
  }
  const membersHere = new Set((memberRows || []).map((r) => r.profile_id))
  if (isLegacySingle && !membersHere.has(body.profile_id)) {
    return NextResponse.json(
      { success: false, error: 'This coach is not on the staff of this studio.' },
      { status: 400 },
    )
  }
  // STAFFDELETE.1 — the same rule as every other write path
  // (isRosterableProfile): a deactivated or permanently deleted coach cannot
  // be put on a shift, even while still linked to the studio. Members only, so
  // nothing about a foreign profile is read. Fail closed on a read error.
  const memberIds = allRequestedIds.filter((id) => membersHere.has(id))
  const peopleById = new Map()
  if (memberIds.length > 0) {
    const { data: people, error: peopleErr } = await db
      .from('profiles')
      .select('id, full_name, active, deleted_at')
      .in('id', memberIds)
    if (peopleErr) {
      return NextResponse.json({ success: false, error: peopleErr.message }, { status: 500 })
    }
    for (const p of people || []) peopleById.set(p.id, p)
  }
  const notRosterableIds = memberIds.filter((id) => !isRosterableProfile(peopleById.get(id)))
  if (isLegacySingle && notRosterableIds.includes(body.profile_id)) {
    return NextResponse.json(
      { success: false, error: notRosterableError(peopleById.get(body.profile_id)).message },
      { status: 400 },
    )
  }
  const requestedIds = memberIds.filter((id) => !notRosterableIds.includes(id))

  // Who's already on this block? Skip them silently — same posture
  // as bulk-assign. Pulled once up-front to avoid an N+1.
  //
  // ROSTER-FIX.1 — this used to read profile_id only, and capacity came from
  // a `shift_assignments(count)` embed, so a CANCELLED row (an approved
  // swap-drop tombstone, pre-D4) both consumed a slot and made the coach look
  // already-assigned — the block was full of people who weren't working it and
  // the dropped coach could never be put back on.
  //
  // ROSTER-FIX.1 — the error is checked, not discarded. A failed read here
  // resolves `data: null`, which reads as "the block is empty": every coach
  // clears the capacity gate, nothing looks already-assigned, and the
  // tombstone map is empty so a re-assign hits the unique key instead. Fail
  // the request the way the block lookup above does.
  const { data: existingAssigns, error: existingErr } = await db
    .from('shift_assignments')
    .select('id, profile_id, status')
    .eq('block_id', params.id)

  if (existingErr) {
    return NextResponse.json({ success: false, error: existingErr.message }, { status: 400 })
  }

  const liveExisting = liveAssignments(existingAssigns)
  const alreadyAssignedIds = new Set(liveExisting.map((a) => a.profile_id))
  // Tombstone → its row id. Cleared just before the insert so the
  // (block_id, profile_id) unique key doesn't fire on the re-assign.
  const cancelledByProfile = new Map(
    (existingAssigns || []).filter((a) => !isLiveAssignment(a)).map((a) => [a.profile_id, a.id]),
  )

  let runningCount = liveExisting.length

  const assigned = []
  const skipped = allRequestedIds
    .filter((id) => !membersHere.has(id))
    .map((id) => ({ profile_id: id, reason: 'not_at_location' }))
  for (const id of notRosterableIds) skipped.push({ profile_id: id, reason: 'not_rosterable' })
  const warnings = []

  // CROSSGAP.1 — every coach who could be put on, judged BEFORE any write.
  // Members of this studio only (above), so a clash never names a stranger.
  const toJudge = requestedIds.filter((id) => !alreadyAssignedIds.has(id))
  const clashCheck = block.start_time && block.end_time && toJudge.length > 0
    ? await findShiftClashes(db, toJudge.map((profileId) => ({
      key: profileId,
      profileId,
      locationId: block.location_id,
      blockId: block.id,
      blockDate: block.block_date,
      start_time: block.start_time,
      end_time: block.end_time,
      kind: block.shift_templates?.kind,
      name: peopleById.get(profileId)?.full_name,
    })), { logTag: 'schedule-assign' })
    : { byKey: new Map(), clashes: [], checked: true }
  if (!clashCheck.checked) warnings.push(CLASH_UNCHECKED_LINE)
  const held = []
  const confirmed = []

  for (const profileId of requestedIds) {
    if (alreadyAssignedIds.has(profileId)) {
      skipped.push({ profile_id: profileId, reason: 'already_assigned' })
      continue
    }
    const clashes = clashCheck.byKey.get(profileId) || []
    if (clashes.length > 0 && body.confirm_clashes !== true) {
      skipped.push({ profile_id: profileId, reason: 'clash', message: clashQuestion(clashes) })
      held.push(...clashes)
      continue
    }
    if (runningCount >= block.max_coaches && !body.allow_over_capacity) {
      skipped.push({ profile_id: profileId, reason: 'at_capacity' })
      continue
    }

    // Per-coach time-off advisory. Mirrors the legacy shifts POST.
    // `profileId` is a verified member of the block's studio (above).
    const { data: timeOff } = await db
      .from('time_off_requests')
      .select('type, start_date, end_date, profiles!profile_id(full_name)')
      .eq('profile_id', profileId)
      .eq('status', 'approved')
      .lte('start_date', block.block_date)
      .gte('end_date', block.block_date)
    // AVAIL.3 D1 (Richard, 3 Oct 2026: "treat like leave") — an all-day
    // "can't work" availability date warns like approved leave. Advisory:
    // a failed read never blocks the assign, and it SAYS it could not check
    // (a silent miss would read as "free that day").
    const { rows: unavailable, error: availErr } = await readAvailabilityLeave(db, {
      profileIds: [profileId], startDate: block.block_date, endDate: block.block_date,
    })
    for (const t of [...(timeOff || []), ...(unavailable || [])]) {
      warnings.push(leaveWarningLine(t.profiles?.full_name, t))
    }
    if (availErr) {
      logWarn('schedule-assign', 'availability read failed; assigned without the can\'t-work check', { blockId: block.id, err: availErr.message })
      warnings.push(availabilityUncheckedLine(block.block_date, block.block_date))
    }

    // ROSTER-FIX.1 — clear this coach's tombstone first; the unique key is on
    // (block_id, profile_id) and does not care that the old row is cancelled.
    const tombstoneId = cancelledByProfile.get(profileId)
    if (tombstoneId) {
      const { error: delErr } = await db.from('shift_assignments').delete().eq('id', tombstoneId)
      if (delErr) {
        // Say so rather than let the insert fail as a misleading
        // "already_assigned" — the operator needs to know the row is stuck.
        skipped.push({ profile_id: profileId, reason: delErr.message || 'tombstone_clear_failed' })
        continue
      }
      cancelledByProfile.delete(profileId)
    }

    const { data: ins, error: insErr } = await db
      .from('shift_assignments')
      .insert({
        block_id: params.id,
        profile_id: profileId,
        notes: body.notes || null,
        assigned_by: user.id,
      })
      .select(ASSIGNMENT_SELECT)
      .single()

    if (insErr) {
      // 23505 = unique-constraint race: another writer added this
      // coach between our pre-check and our insert. Treat as a
      // silent already_assigned, matching the pre-check branch.
      if (insErr.code === '23505') {
        skipped.push({ profile_id: profileId, reason: 'already_assigned' })
      } else {
        skipped.push({ profile_id: profileId, reason: insErr.message || 'insert_failed' })
      }
      continue
    }

    assigned.push(ins)
    alreadyAssignedIds.add(profileId)
    runningCount += 1
    // Confirmed: the manager saw it. It stays in the answer, and another
    // studio whose shift it clashes with is told.
    for (const c of clashes) {
      warnings.push(c.text)
      confirmed.push({ ...c, assignmentId: ins.id })
    }
  }

  const assignedIds = assigned.map((a) => a.profile_id).filter(Boolean)
  if (confirmed.length > 0) {
    await recordAndSendClashNotices(db, {
      clashes: confirmed,
      fromLocationId: block.location_id,
      blockId: block.id,
      blockDate: block.block_date,
      actorId: user.id,
    })
  }

  // SCHEDULE-CHANGE-LOG.1 — record each new assignment on a published roster
  // (audit, and the re-publish safety net). NOTIFY.1 — and tell the coach now.
  if (block.rosters?.status === 'published' && assignedIds.length > 0) {
    for (const coachId of assignedIds) {
      await logRosterChange(db, {
        isPublished: true,
        locationId: block.location_id,
        blockId: block.id,
        blockDate: block.block_date,
        actorId: user.id,
        coachId,
        action: 'assigned',
      })
    }
    await notifyRosterChanges(db, {
      locationId: block.location_id,
      actorId: user.id,
      changes: assignedIds.map((coachId) => ({ coachId, blockId: block.id, blockDate: block.block_date, action: 'assigned' })),
    })
  }

  // Legacy single-coach response shape — preserve byte-for-byte so
  // existing callers (handleAssignCoach historical, any mobile call)
  // don't notice the route changed.
  if (isLegacySingle) {
    if (assigned.length === 1) {
      return NextResponse.json(
        { success: true, data: assigned[0], warnings: warnings.length > 0 ? warnings : undefined },
        { status: 201 },
      )
    }
    const skip = skipped[0]
    if (skip?.reason === 'clash') {
      return NextResponse.json(
        { success: false, code: SHIFT_CLASH_CODE, error: clashQuestion(held), clashes: held.map(clashForClient) },
        { status: 409 },
      )
    }
    if (skip?.reason === 'already_assigned') {
      return NextResponse.json(
        { success: false, error: 'This coach is already assigned to this block.' },
        { status: 409 },
      )
    }
    if (skip?.reason === 'at_capacity') {
      // ROSTER-FIX.1 — report the live occupancy the gate refused on. In this
      // legacy single-coach branch nothing was inserted, so runningCount equals
      // liveExisting.length; the running value keeps the message right if the
      // branch ever serves a batch.
      const currentCount = runningCount
      return NextResponse.json(
        {
          success: false,
          error: `Block is at capacity (${currentCount}/${block.max_coaches}). Pass allow_over_capacity: true to override.`,
        },
        { status: 409 },
      )
    }
    return NextResponse.json(
      { success: false, error: skip?.reason || 'Failed to assign coach' },
      { status: 400 },
    )
  }

  // Multi-coach response — per-coach outcomes. Always 201 with
  // success: true; the operator inspects assigned/skipped to see
  // exactly what happened.
  return NextResponse.json(
    {
      success: true,
      assigned,
      skipped,
      ...(held.length > 0 ? { clashes: held.map(clashForClient) } : {}),
      warnings: warnings.length > 0 ? warnings : undefined,
    },
    { status: 201 },
  )
}
