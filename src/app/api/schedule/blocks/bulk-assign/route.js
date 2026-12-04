// BULK-ASSIGN.1 — POST /api/schedule/blocks/bulk-assign
//
// Assign a single coach to multiple shift_blocks in one request.
// Replaces the open-modal-per-block workflow that operators had been
// using to staff a week's worth of recurring shifts. Per-block
// outcome is reported so the operator sees exactly which ones
// landed and which were skipped.
//
// Body shape:
//   { block_ids: string[]      — UUIDs of blocks to assign to
//     profile_id: string       — the coach
//     notes?: string | null    — applied to every successful assignment
//     allow_over_capacity?: boolean — override the per-block max_coaches gate
//     confirm_clashes?: boolean — CROSSGAP.1: put the coach on shifts that clash
//   }
//
// Returns:
//   { success: true,
//     assigned: [{ block_id, assignment_id }],
//     skipped:  [{ block_id, reason }],   // 'at_capacity' | 'already_assigned' | 'not_found' | 'cross_location' | 'not_at_location' | 'clash'
//                                         // ('clash' also carries message + clashes: held until confirm_clashes)
//     warnings: string[]                  // aggregated time-off advisories
//   }
//
// Per-block error handling matches the single-block POST shape:
//   - already-assigned → skip silently with reason (UNIQUE constraint
//     catch wraps the 23505)
//   - over-capacity → skip with reason (unless allow_over_capacity)
//   - missing/cross-location → skip with reason (defence in depth
//     alongside the SELECT-by-id-IN gate)
//
// Time-off warnings aggregate to a single returned array — the
// operator sees "Sarah has approved holiday from 12 → 19 May" once,
// not three times if Sarah was assigned to three blocks during that
// window.
//
// Manager+ gated (matches the single-block assignment route).
//
// SCHEDROLES.1 — judged PER BLOCK at that block's location
// (hasRoleAtLocation), not from `user.role` (the ACTIVE studio's role). A
// block at a studio where the caller is not a manager — including one where
// they are merely staff — is skipped as `cross_location`, exactly as a block
// at a studio they don't belong to always was. The request-level pre-check
// is only "manages somewhere".
//
// CROSSGAP.1 — a shift that would put the coach on two shifts at once, or two
// class shifts at two studios less than 30 minutes apart (shared/studio-travel),
// is HELD (reason 'clash') until the caller confirms; the shifts of this same
// request are judged against each other. A confirmed clash with another
// studio's shift tells that studio's managers (src/lib/shift-clash-notices.js).

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { validateBody } from '@/lib/validate'
import { uuidLike, MANAGER_ROLES } from '@/lib/schemas'
import { findShiftClashes, clashQuestion, clashForClient, CLASH_UNCHECKED_LINE } from '@/lib/shift-overlaps'
import { recordAndSendClashNotices } from '@/lib/shift-clash-notices'
import { logRosterChange } from '@/lib/roster-change-log'
import { notifyRosterChanges } from '@/lib/roster-change-notify'
import { isRosterableProfile, notRosterableError } from '@/lib/roster-write'
import { readAvailabilityLeave } from '@/lib/availability-leave'
import { leaveWarningLine, availabilityUncheckedLine } from '@shared/unavailable-days'
import { logWarn } from '@/lib/log'

const BulkAssignSchema = z.object({
  block_ids: z.array(uuidLike).min(1, 'At least one block_id is required').max(200, 'Max 200 blocks per request'),
  profile_id: uuidLike,
  notes: z.string().max(2000).nullable().optional(),
  allow_over_capacity: z.boolean().optional(),
  confirm_clashes: z.boolean().optional(),
})

export const runtime = 'nodejs'

export async function POST(request) {
  const user = await getCurrentUser()
  if (!user || !hasRoleAtAnyLocation(user, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  const validation = await validateBody(request, BulkAssignSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const db = createServerClient()

  // Pull every requested block in one query, with their current
  // assignment count + the coach's existing membership flag so we
  // can decide per-block disposition without N round-trips.
  const { data: blocks, error: blocksErr } = await db
    .from('shift_blocks')
    .select(`
      id, location_id, block_date, start_time, end_time, max_coaches,
      roster_id, rosters:roster_id ( status ),
      shift_templates ( name, kind ),
      locations:location_id ( name ),
      shift_assignments ( id, profile_id, status )
    `)
    .in('id', body.block_ids)
  if (blocksErr) {
    return NextResponse.json({ success: false, error: blocksErr.message }, { status: 500 })
  }


  // SCHEDROLES.1 — the coach must belong to each block's studio, master
  // included. Read once, before any leave read or insert; a block at a studio
  // the coach is not on is skipped as `not_at_location`, so nothing about a
  // foreign profile (name, leave, other shifts) reaches the warnings. Fail
  // closed on a read error.
  const { data: coachLinks, error: coachLinksErr } = await db
    .from('profile_locations')
    .select('location_id')
    .eq('profile_id', body.profile_id)
  if (coachLinksErr) {
    return NextResponse.json({ success: false, error: coachLinksErr.message }, { status: 500 })
  }
  const coachLocationIds = new Set((coachLinks || []).map((l) => l.location_id))

  // STAFFDELETE.1 — the same rule as every other write path
  // (isRosterableProfile): a deactivated or permanently deleted coach cannot
  // be put on a shift, even while still linked. Only read for a coach who is
  // at a studio of a requested block that the CALLER manages — every other
  // block is skipped below as not_at_location / cross_location, so nothing
  // could be written, and a foreign coach is never named (SCHEDROLES.1).
  // Fail closed on a read error.
  const couldAssignSomewhere = (blocks || []).some((b) =>
    coachLocationIds.has(b.location_id) && hasRoleAtLocation(user, b.location_id, MANAGER_ROLES))
  if (couldAssignSomewhere) {
    const { data: coach, error: coachErr } = await db
      .from('profiles')
      .select('id, full_name, active, deleted_at')
      .eq('id', body.profile_id)
      .maybeSingle()
    if (coachErr) {
      return NextResponse.json({ success: false, error: coachErr.message }, { status: 500 })
    }
    if (!isRosterableProfile(coach)) {
      return NextResponse.json({ success: false, error: notRosterableError(coach).message }, { status: 400 })
    }
  }

  const blocksById = new Map((blocks || []).map((b) => [b.id, b]))
  const skipped = []
  const candidates = []

  for (const requestedId of body.block_ids) {
    const block = blocksById.get(requestedId)
    if (!block) {
      skipped.push({ block_id: requestedId, reason: 'not_found' })
      continue
    }
    if (!hasRoleAtLocation(user, block.location_id, MANAGER_ROLES)) {
      skipped.push({ block_id: requestedId, reason: 'cross_location' })
      continue
    }
    if (!coachLocationIds.has(block.location_id)) {
      skipped.push({ block_id: requestedId, reason: 'not_at_location' })
      continue
    }
    const activeAssignments = (block.shift_assignments || []).filter((a) => a.status !== 'cancelled')
    const alreadyAssigned = activeAssignments.some((a) => a.profile_id === body.profile_id)
    if (alreadyAssigned) {
      skipped.push({ block_id: requestedId, reason: 'already_assigned' })
      continue
    }
    const currentCount = activeAssignments.length
    if (currentCount >= block.max_coaches && !body.allow_over_capacity) {
      skipped.push({ block_id: requestedId, reason: 'at_capacity' })
      continue
    }
    candidates.push(block)
  }

  // CROSSGAP.1 — every shift that passed the gates above, judged against the
  // coach's other shifts that day (this studio and its siblings) and against
  // each other. Fails open: an unreadable check writes and says so.
  const clashCheck = candidates.length > 0
    ? await findShiftClashes(db, candidates.map((b) => ({
      key: b.id,
      profileId: body.profile_id,
      locationId: b.location_id,
      locationName: b.locations?.name ?? null,
      blockId: b.id,
      blockDate: b.block_date,
      start_time: b.start_time,
      end_time: b.end_time,
      kind: b.shift_templates?.kind,
      shiftName: b.shift_templates?.name,
    })), { logTag: 'schedule-bulk-assign' })
    : { byKey: new Map(), checked: true }

  const insertRows = []
  const dateSet = new Set()  // dates for the time-off lookup later
  for (const block of candidates) {
    const clashes = clashCheck.byKey.get(block.id) || []
    if (clashes.length > 0 && body.confirm_clashes !== true) {
      skipped.push({ block_id: block.id, reason: 'clash', message: clashQuestion(clashes), clashes: clashes.map(clashForClient) })
      continue
    }
    insertRows.push({
      block_id: block.id,
      profile_id: body.profile_id,
      notes: body.notes || null,
      assigned_by: user.id,
    })
    dateSet.add(block.block_date)
  }

  let assigned = []
  if (insertRows.length > 0) {
    const { data: inserted, error: insertErr } = await db
      .from('shift_assignments')
      .insert(insertRows)
      .select('id, block_id')
    if (insertErr) {
      // Defensive — the only realistic remaining failure mode is a
      // race where someone else assigned the same coach between our
      // SELECT and our INSERT. Surface as a top-level error rather
      // than try to recover per-row; the operator can re-try and
      // the second attempt will see the now-assigned rows in the
      // already_assigned skip path.
      return NextResponse.json({
        success: false,
        error: `Bulk insert failed: ${insertErr.message}. ${assigned.length} assignments may have landed before the failure.`,
      }, { status: 500 })
    }
    assigned = (inserted || []).map((r) => ({ block_id: r.block_id, assignment_id: r.id }))
  }

  // Aggregated time-off warnings — fetch any approved leave that
  // overlaps ANY of the dates we just assigned. Mirrors the
  // single-block route's advisory pattern; deduped by date range so
  // the operator sees one line per leave window, not N copies.
  let warnings = []
  if (assigned.length > 0 && dateSet.size > 0) {
    const dates = [...dateSet]
    const minDate = dates.reduce((a, b) => (a < b ? a : b))
    const maxDate = dates.reduce((a, b) => (a > b ? a : b))
    const { data: timeOff } = await db
      .from('time_off_requests')
      .select('type, start_date, end_date, profiles!profile_id(full_name)')
      .eq('profile_id', body.profile_id)
      .eq('status', 'approved')
      .lte('start_date', maxDate)
      .gte('end_date', minDate)
    // AVAIL.3 D1 (Richard, 3 Oct 2026: "treat like leave") — an all-day
    // "can't work" availability date warns like approved leave. Advisory:
    // a failed read never blocks the assign, and it SAYS it could not check.
    const { rows: unavailable, error: availErr } = await readAvailabilityLeave(db, {
      profileIds: [body.profile_id], startDate: minDate, endDate: maxDate,
    })
    const seen = new Set()
    warnings = [...(timeOff || []), ...(unavailable || [])]
      .filter((t) => {
        // Only warn if the leave window actually intersects at
        // least one assigned date — not just the date range bounds.
        return dates.some((d) => d >= t.start_date && d <= t.end_date)
      })
      .map((t) => leaveWarningLine(t.profiles?.full_name, t))
      .filter((line) => {
        if (seen.has(line)) return false
        seen.add(line)
        return true
      })
    if (availErr) {
      logWarn('schedule-bulk-assign', 'availability read failed; assigned without the can\'t-work check', { err: availErr.message })
      warnings.push(availabilityUncheckedLine(minDate, maxDate))
    }
  }

  // CROSSGAP.1 — the clashes the manager confirmed stay in the warnings, and
  // each studio whose shift they clash with is told. A clash with a shift of
  // this same request names that shift's new assignment.
  if (!clashCheck.checked && candidates.length > 0) warnings.push(CLASH_UNCHECKED_LINE)
  if (assigned.length > 0) {
    const assignmentOf = new Map(assigned.map((a) => [a.block_id, a.assignment_id]))
    const byWrite = new Map()
    for (const a of assigned) {
      const block = blocksById.get(a.block_id)
      const clashes = clashCheck.byKey.get(a.block_id) || []
      for (const c of clashes) {
        if (!warnings.includes(c.text)) warnings.push(c.text)
        const otherId = c.other.pending ? assignmentOf.get(c.other.block_id) : c.other.assignment_id
        if (!otherId) continue
        const k = `${block.location_id}|${block.block_date}`
        if (!byWrite.has(k)) byWrite.set(k, { fromLocationId: block.location_id, blockDate: block.block_date, clashes: [] })
        byWrite.get(k).clashes.push({ ...c, assignmentId: a.assignment_id, other: { ...c.other, assignment_id: otherId } })
      }
    }
    for (const w of byWrite.values()) {
      await recordAndSendClashNotices(db, { ...w, actorId: user.id })
    }
  }

  // SCHEDULE-CHANGE-LOG.1 — record assignments to blocks on a published roster.
  // NOTIFY.1 — and tell the coach now, one message per location.
  const publishedByLocation = new Map()
  for (const a of assigned) {
    const block = blocksById.get(a.block_id)
    if (block?.rosters?.status !== 'published') continue
    await logRosterChange(db, {
      isPublished: true,
      locationId: block.location_id,
      blockId: block.id,
      blockDate: block.block_date,
      actorId: user.id,
      coachId: body.profile_id,
      action: 'assigned',
    })
    if (!publishedByLocation.has(block.location_id)) publishedByLocation.set(block.location_id, [])
    publishedByLocation.get(block.location_id).push({
      coachId: body.profile_id, blockId: block.id, blockDate: block.block_date, action: 'assigned',
    })
  }
  for (const [locationId, changes] of publishedByLocation) {
    await notifyRosterChanges(db, { locationId, actorId: user.id, changes })
  }

  return NextResponse.json({
    success: true,
    assigned,
    skipped,
    warnings,
  })
}
