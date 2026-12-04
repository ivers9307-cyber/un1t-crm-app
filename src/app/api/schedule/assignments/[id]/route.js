// /api/schedule/assignments/[id] — PUT, DELETE
//
// PUT — partial-shift edits (mig 099/100). Operator can override the
//       assignment's start/end times when they differ from the parent
//       block, and add a free-text reason. Overrides live on the
//       assignment row; payroll + reports read them from
//       shift_assignments (the public.shifts mirror was dropped in mig 238).
//
// DELETE — removes a coach from a shift_block (deletes the
//       shift_assignment row).
//
// ROSTER-FIX.3 (D2, D3) — BOTH handlers are manager-only. A coach is paid
// for a window a manager set, so only a manager moves it; and a coach who
// cannot work a shift raises a swap rather than deleting themselves off a
// published roster. Managers act on locations they own (a foreign location
// 404s, the detail-route rule); master acts anywhere.
//
// SCHEDROLES.1 — "manager" means manager AT THE SHIFT's location
// (hasRoleAtLocation), not `user.role` (the ACTIVE studio's role). The early
// refusal is now "manages nowhere"; a member of the shift's studio who is not
// a manager THERE gets the same 403 after the row is loaded, and a
// non-member still gets the 404.
//
// CROSSGAP.1 — new hours that put the coach on two shifts at once, or leave
// too little time to reach a class at the other studio, are asked about
// before the save (409, code shift_clash) unless `confirm_clashes`; only the
// clashes the new hours CREATE are asked. A confirmed clash with another
// studio's shift tells that studio's managers.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, getUserLocationIds, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { validateBody } from '@/lib/validate'
import { MANAGER_ROLES, timeOfDay, assignmentStatusSchema } from '@/lib/schemas'
import { notifyUsersOnce } from '@/lib/push-dedup'
import { logRosterChange } from '@/lib/roster-change-log'
import { markRosterChangesNotified } from '@/lib/roster-change-notify'
import { startsWithinNoticeWindow } from '@/lib/roster-notice-window'
import { logWarn } from '@/lib/log'
import { unassignShiftAssignments, SHIFT_CHANGED_ERROR } from '@/lib/shift-unassign'
import { findShiftClashes, newClashes, clashQuestion, clashForClient, SHIFT_CLASH_CODE, CLASH_UNCHECKED_LINE } from '@/lib/shift-overlaps'
import { recordAndSendClashNotices } from '@/lib/shift-clash-notices'
import { minutesOfDay } from '@shared/studio-travel'

// Shared by PUT and DELETE: the assignment's block location decides.
// Returns a response to send, or null to carry on.
function gateOnShiftLocation(user, assignment, forbiddenMessage) {
  const blockLocation = assignment.shift_blocks?.location_id
  const isMaster = user.profileRole === 'master'
  // ROSTER-FIX.3 — an unscopeable row (no location_id) 404s for everyone
  // but master; a foreign location 404s so the id is never confirmed.
  if (!isMaster && (!blockLocation || !getUserLocationIds(user).includes(blockLocation))) {
    return NextResponse.json({ success: false, error: 'Assignment not found' }, { status: 404 })
  }
  if (!isMaster && !hasRoleAtLocation(user, blockLocation, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: forbiddenMessage }, { status: 403 })
  }
  return null
}

// All fields optional. To CLEAR an override, send null explicitly
// (z.nullable() vs .optional() — PUT body should pass null to remove
// a previously-set override; omit the key to leave it unchanged).
const UpdateAssignmentSchema = z.object({
  start_time_override: timeOfDay.nullable().optional(),
  end_time_override: timeOfDay.nullable().optional(),
  partial_reason: z.string().max(200).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  // SCHEDSTATUS.1 — validated against what the DATABASE accepts. This used to
  // read z.enum([… 'declined' …]), and 'declined' is not in
  // shift_assignments_status_check (mig 067/337), so the route passed the body
  // and Postgres refused the write: the caller got a 400 quoting a constraint
  // name. assignmentStatusSchema is the subset of the DB set this route owns.
  status: assignmentStatusSchema.optional(),
  // CROSSGAP.1 — "save anyway": not a column, never written.
  confirm_clashes: z.boolean().optional(),
})

// The fields whose VALUE decides whether this PUT is an override change —
// i.e. whether the coach is pushed and a `time_changed` row is logged.
const OVERRIDE_FIELDS = ['start_time_override', 'end_time_override', 'partial_reason']

export async function PUT(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  // ROSTER-FIX.3 (D3) — refuse before touching the body or the database:
  // a non-manager has nothing to say about a paid window.
  if (!hasRoleAtAnyLocation(user, MANAGER_ROLES)) {
    return NextResponse.json(
      { success: false, error: 'Only a manager can change shift hours' },
      { status: 403 }
    )
  }

  const validation = await validateBody(request, UpdateAssignmentSchema)
  if (!validation.ok) return validation.response
  const { confirm_clashes: confirmClashes, ...updates } = validation.data
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ success: false, error: 'Empty update' }, { status: 400 })
  }

  const db = createServerClient()

  const { data: assignment, error: fetchErr } = await db
    .from('shift_assignments')
    .select('id, profile_id, block_id, start_time_override, end_time_override, partial_reason, shift_blocks!block_id(location_id, start_time, end_time, block_date, roster_id, rosters:roster_id(status), locations(timezone), shift_templates(kind))')
    .eq('id', params.id)
    .single()
  if (fetchErr || !assignment) {
    return NextResponse.json({ success: false, error: 'Assignment not found' }, { status: 404 })
  }

  // Per-location ownership. A shift at a location the caller does not belong
  // to is invisible, not forbidden — 404, matching the rest of the detail
  // routes, so the response never confirms it exists. ROSTER-FIX.3 — a block
  // with no location_id 404s too. SCHEDROLES.1 — a member who is not a
  // manager at the shift's studio is refused.
  const putGate = gateOnShiftLocation(user, assignment, 'Only a manager can change shift hours')
  if (putGate) return putGate

  // Soft sanity check on overrides — if both are set and end <= start
  // (and neither crosses midnight), the operator's typo'd. Reject
  // rather than silently saving a 0-or-negative-duration shift.
  // Overnight shifts (end < start, e.g. 22:00→06:00) stay valid.
  // We only enforce when the override is the same calendar day as
  // the block — if the operator clearly wants something exotic, let
  // them through.
  const newStart = Object.prototype.hasOwnProperty.call(updates, 'start_time_override')
    ? updates.start_time_override
    : null
  const newEnd = Object.prototype.hasOwnProperty.call(updates, 'end_time_override')
    ? updates.end_time_override
    : null
  if (newStart && newEnd && newStart === newEnd) {
    return NextResponse.json(
      { success: false, error: 'Override start and end cannot be identical.' },
      { status: 400 }
    )
  }

  // CROSSGAP.1 — the coach's window before and after this save (an override,
  // or the shift's own time when there is none or it is cleared). Judged only
  // when it moves, and only the clashes it creates are asked about.
  const shift = assignment.shift_blocks || {}
  const has = (k) => Object.prototype.hasOwnProperty.call(updates, k)
  const before = {
    start_time: assignment.start_time_override || shift.start_time,
    end_time: assignment.end_time_override || shift.end_time,
  }
  const after = {
    start_time: (has('start_time_override') ? updates.start_time_override : assignment.start_time_override) || shift.start_time,
    end_time: (has('end_time_override') ? updates.end_time_override : assignment.end_time_override) || shift.end_time,
  }
  const moves = minutesOfDay(before.start_time) !== minutesOfDay(after.start_time)
    || minutesOfDay(before.end_time) !== minutesOfDay(after.end_time)
  let made = []
  let clashUnchecked = false
  if (moves) {
    const item = (key, w) => ({
      key, profileId: assignment.profile_id, locationId: shift.location_id, blockId: assignment.block_id,
      blockDate: shift.block_date, start_time: w.start_time, end_time: w.end_time, kind: shift.shift_templates?.kind,
    })
    const check = await findShiftClashes(db, [item('after', after), item('before', before)], { logTag: 'assignment-update' })
    clashUnchecked = !check.checked
    made = newClashes(check.byKey.get('after') || [], check.byKey.get('before') || [])
    if (made.length > 0 && confirmClashes !== true) {
      return NextResponse.json({
        success: false, code: SHIFT_CLASH_CODE,
        error: clashQuestion(made),
        clashes: made.map(clashForClient),
      }, { status: 409 })
    }
  }

  // REPLACE.1a review 2 — pinned to the coach that was READ: a replace hands
  // this row to another coach under the same id, and the hours (and the push
  // below) belong to the coach the manager was looking at. Zero rows = it
  // changed hands meanwhile: 409, nobody pushed, nothing logged.
  const { data, error } = await db
    .from('shift_assignments')
    .update(updates)
    .eq('id', params.id)
    .eq('profile_id', assignment.profile_id)
    .select(`
      id, block_id, profile_id, notes, status, assigned_at, updated_at,
      start_time_override, end_time_override, partial_reason,
      shift_blocks!block_id (
        block_date, start_time, end_time,
        shift_templates ( name )
      ),
      profiles:profile_id(id, full_name, email, avatar_url, role)
    `)
    .maybeSingle() // zero rows is a legitimate answer: the row changed hands

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }
  if (!data) {
    return NextResponse.json({ success: false, code: 'changed', error: SHIFT_CHANGED_ERROR }, { status: 409 })
  }

  // Push the affected coach, and log the change, only when an override
  // VALUE actually moved — key presence is not a change. ROSTER-FIX.3: the
  // edit form posts all three fields back on every save, so presence alone
  // meant a manager re-saving unchanged times wrote a `time_changed` row
  // (which makes the next re-publish re-notify the coach) and pushed the
  // coach about a non-change. `?? null` folds an absent/`undefined` value
  // onto the cleared value, so "no override" compares equal either way.
  // ROSTER-FIX.3 — every caller here is a manager, so there is no longer a
  // self-edit to suppress: a manager editing their own shift notifies
  // themselves, which is noise, not a wrong hours record.
  const overrideChanged = OVERRIDE_FIELDS.some((field) => (
    Object.prototype.hasOwnProperty.call(updates, field) &&
    (updates[field] ?? null) !== (assignment[field] ?? null)
  ))
  if (overrideChanged) {
    // PUBSUMMARY.1 — told now only when the roster is published AND the
    // shift (its old or its new start) is within 24 hours. Otherwise the next
    // Publish tells the coach: a draft's first publish, or a published week's
    // one change summary, which reads the `time_changed` row logged below.
    // Before this every save emailed a coach who has no app, draft or not.
    const published = assignment.shift_blocks?.rosters?.status === 'published'
    const zone = assignment.shift_blocks?.locations?.timezone ?? null
    const blockDate = data.shift_blocks?.block_date || assignment.shift_blocks?.block_date
    const tellNow = published && [
      assignment.start_time_override || assignment.shift_blocks?.start_time,
      data.start_time_override || data.shift_blocks?.start_time,
    ].some((startTime) => startsWithinNoticeWindow({ blockDate, startTime }, { zone }))
    // NOTIFY.1 review — the result decides whether the `time_changed` row
    // below gets stamped: a re-publish must not send a second "your shift
    // changed" message for something this PUT already delivered. `undefined`
    // (the catch below fired, or notifyUsersOnce itself never ran) means
    // delivery can't be judged, so the row is deliberately left unstamped.
    let deliveryResult
    if (tellNow) {
      try {
        const block = data.shift_blocks
        const tplName = block?.shift_templates?.name || 'Shift'
        const date = block?.block_date || ''
        const dateLabel = date
          ? new Date(date + 'T00:00:00').toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
          : ''
        const blockStart = (block?.start_time || '').slice(0, 5)
        const blockEnd = (block?.end_time || '').slice(0, 5)
        const newStart = (data.start_time_override || block?.start_time || '').slice(0, 5)
        const newEnd = (data.end_time_override || block?.end_time || '').slice(0, 5)
        const cleared = !data.start_time_override && !data.end_time_override
        const body = cleared
          ? `${tplName} ${dateLabel}: back to block default ${blockStart}–${blockEnd}.`
          : `${tplName} ${dateLabel}: now ${newStart}–${newEnd}` +
            (data.partial_reason ? ` · ${data.partial_reason}` : '')

        // NOTIF.9 — migrated to notifyUsers. Shift changes are
        // important enough to email-fallback when the coach doesn't
        // have the app (they need to know their hours changed before
        // they show up to the wrong shift).
        // PUSH.2 — keyed on the adjustment CONTENT, not just the assignment:
        // the same shift can legitimately be adjusted twice (each should
        // notify); only an identical re-submit of the same times dedupes.
        deliveryResult = await notifyUsersOnce(db, `shift_adjusted:${data.id}:${date}:${cleared ? 'cleared' : `${newStart}-${newEnd}`}`, [data.profile_id], {
          title: 'Shift adjusted',
          body,
          category: 'shift_adjusted',
          emailSubject: `Shift adjustment — ${tplName} ${dateLabel}`,
          data: {
            type: 'shift_adjusted',
            assignment_id: data.id,
            block_date: date,
          },
        })
      } catch (e) {
        logWarn('assignment-update', `notify failed for ${data.id}`, { err: e })
      }
    }

    // SCHEDULE-CHANGE-LOG.1 — record the time change on a published roster
    // so the next re-publish re-notifies this coach. Best-effort.
    if (assignment.shift_blocks?.rosters?.status === 'published') {
      await logRosterChange(db, {
        isPublished: true,
        locationId: assignment.shift_blocks?.location_id,
        blockId: assignment.block_id,
        blockDate: data.shift_blocks?.block_date || assignment.shift_blocks?.block_date,
        actorId: user.id,
        coachId: data.profile_id,
        action: 'time_changed',
        details: {
          start_time_override: data.start_time_override || null,
          end_time_override: data.end_time_override || null,
        },
      })

      // NOTIFY.1 review — this PUT already pushed/emailed the coach above;
      // stamp the row it just wrote so renotifyChangedCoaches doesn't send a
      // second "your shift changed" message at the next re-publish/approve.
      // `deduped` deliberately does NOT count as delivery: a dedup hit means
      // notifyUsersOnce found an existing claim for the SAME key (identical
      // override values — e.g. an A→B→A round trip lands back on a key it
      // already claimed), which says nothing about whether THIS change was
      // delivered, only that some earlier identical-content send claimed it.
      const delivered = deliveryResult && (deliveryResult.sent || 0) + (deliveryResult.emailed || 0) > 0
      if (delivered) {
        await markRosterChangesNotified(db, {
          locationId: assignment.shift_blocks?.location_id,
          coachId: data.profile_id,
          blockIds: [assignment.block_id],
          action: 'time_changed',
        })
      }
    }
  }

  // CROSSGAP.1 — the confirmed clash is listed back, and the other studio told.
  const warnings = made.map((c) => c.text)
  if (clashUnchecked) warnings.push(CLASH_UNCHECKED_LINE)
  if (made.length > 0) {
    await recordAndSendClashNotices(db, {
      clashes: made.map((c) => ({ ...c, assignmentId: data.id })),
      fromLocationId: shift.location_id,
      blockDate: shift.block_date,
      actorId: user.id,
    })
  }

  return NextResponse.json({ success: true, data, ...(warnings.length > 0 ? { warnings } : {}) })
}

export async function DELETE(_request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  // ROSTER-FIX.3 (D2) — a coach cannot delete themselves off a shift; the
  // way out of a shift you cannot work is a swap "drop" request.
  if (!hasRoleAtAnyLocation(user, MANAGER_ROLES)) {
    return NextResponse.json(
      { success: false, error: 'Ask for a swap to drop this shift' },
      { status: 403 }
    )
  }

  const db = createServerClient()

  // Pull the assignment + parent block so we can authorise.
  const { data: assignment, error: fetchErr } = await db
    .from('shift_assignments')
    .select('id, profile_id, block_id, shift_blocks!block_id(location_id, block_date, roster_id, rosters:roster_id(status))')
    .eq('id', params.id)
    .single()

  if (fetchErr || !assignment) {
    return NextResponse.json({ success: false, error: 'Assignment not found' }, { status: 404 })
  }

  // Per-location ownership — 404 (not 403) on a foreign location, matching
  // the rest of the detail routes. ROSTER-FIX.3 — a block with no location_id
  // 404s too. SCHEDROLES.1 — a member who is not a manager THERE gets 403.
  const deleteGate = gateOnShiftLocation(user, assignment, 'Ask for a swap to drop this shift')
  if (deleteGate) return deleteGate

  // LEAVE.2 — the delete, the change-log row and the coach notification live
  // in unassignShiftAssignments, so the leave-clash "Unassign them" action
  // takes coaches off shifts exactly the way this route does.
  const { failed, gone } = await unassignShiftAssignments(db, {
    actorId: user.id,
    assignments: [{
      id: assignment.id,
      profile_id: assignment.profile_id,
      block_id: assignment.block_id,
      block_date: assignment.shift_blocks?.block_date,
      location_id: assignment.shift_blocks?.location_id,
      roster_status: assignment.shift_blocks?.rosters?.status || null,
    }],
  })
  if (failed.length > 0) {
    // REPLACE.1a review 2 — the row changed hands since it was read.
    if (failed[0].code === 'changed') {
      return NextResponse.json({ success: false, code: 'changed', error: failed[0].error }, { status: 409 })
    }
    return NextResponse.json({ success: false, error: failed[0].error }, { status: 400 })
  }
  // REPLACENITS.1 — the row went between our read and our delete (a double
  // submit's other request, another manager, the slot's delete). The coach
  // is off the shift, which is what was asked, and whoever deleted it logged
  // it and told them: 200, nothing done twice. A repeat that reads AFTER the
  // first finished still gets the 404 above (no id enumeration).
  if ((gone || []).length > 0) {
    return NextResponse.json({ success: true, data: { already_removed: true } })
  }

  return NextResponse.json({ success: true })
}
