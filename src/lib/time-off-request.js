// MCPWRITES.1 — filing and deciding a time-off request, in one place.
// POST /api/schedule/time-off and PUT /api/schedule/time-off/[id] call these,
// and so do the staff MCP tools `request_time_off` and `decide_time_off`, so
// the rules (overlap, contractor types, working days, the holiday balance, who
// may decide, the owner guard, the pinned write, the notices) cannot drift
// apart. Moved here from the two routes word for word: each function returns
// the answer the route used to send, as `{ status, body }` (plus a `kind` for
// the two cases a non-web caller must tell apart), and the route sends it.
//
// Neither function reads `user.activeLocation`, cookies or the request: the
// caller names the studio.

import { after } from 'next/server'
import { getUserLocationIds, hasRoleAtLocation } from '@/lib/auth'
import { MANAGER_ROLES } from '@/lib/schemas'
import { notifyUsersOnce } from '@/lib/push-dedup'
import { todayStrIn } from '@/lib/location-time'
import { studioZoneFor } from '@/lib/staff-zone'
import {
  getProfileLocationIds, canDecideTimeOff, decidingLocationIds, resolveTimeOffApproverIds, getEmploymentType,
  getHolidayAllowance, ensureHolidayAllowanceRow, findLeaveClashes, chargeableLeaveSegments,
  getOrgAdminLocationIdsByProfile, getPendingHolidayDays,
} from '@/lib/time-off-leave'
import {
  selfCancelMode, isOpenCancelAsk, leaveActingLocationIds, resolveLeaveCancelDeciderIds,
  cancelAskNoticeKey, reAskBlockedUntil, leaveRangeText, CLEARED_CANCEL_ASK,
  isMissingCancelSchemaError, retryLabelIn,
  requesterLeaveTier, approvedLeaveGuardAllows, approvedLeaveRefusal,
} from '@/lib/time-off-cancel'
import { logError } from '@/lib/log'
import {
  isTimeOffTypeAllowedFor, RESTRICTED_TYPE_ERROR, RESTRICTED_TYPE_ON_BEHALF_ERROR, isExpiredPendingRequest,
  timeOffLeaveLabel, CONTRACTOR_DECIDE_ERROR,
} from '@shared/time-off'

/**
 * The answer a route would send. `kind` marks the two cases a caller other
 * than the web page must tell apart: 'recorded_pending' (leave recorded for a
 * colleague exists as PENDING but could not be approved) and 'raw' (the error
 * text came from the database, not from a rule here).
 */
const answer = (body, init = {}) => ({ status: init.status ?? 200, body, ...(init.kind ? { kind: init.kind } : {}) })

const REQUEST_WITH_PEOPLE = `
      *,
      profiles!profile_id(id, full_name, avatar_url, role),
      reviewer:profiles!reviewed_by(id, full_name)
    `

// LEAVECANCEL.1 — mig 624's CHECK: a row may not claim an approved cancellation
// unless it is cancelled. Its name in a write error means exactly one thing.
const CANCEL_APPROVED_CHECK = 'time_off_requests_cancel_approved_is_cancelled'
const ALREADY_CANCELLED = () => answer({ success: false, error: 'This leave was already cancelled.' }, { status: 409 })

/**
 * File a time-off request for `user`, or (with another person's `profile_id`)
 * record leave on that person's behalf, approved at once. `location_id` is
 * required: the caller has already resolved the studio and checked the caller
 * belongs to it, and has refused the 'unavailable' type.
 *
 * @param {object} db service-role client
 * @param {object} user getCurrentUser() shape
 * @param {{ type: string, start_date: string, end_date: string, reason?: string|null,
 *   location_id: string, profile_id?: string }} input
 * @returns {Promise<{ status: number, body: object, kind?: 'recorded_pending' | 'raw' }>}
 */
export async function fileTimeOffRequest(db, user, { type, start_date, end_date, reason, location_id: targetLocation, profile_id }) {
  const subjectId = profile_id || user.id
  const onBehalf = subjectId !== user.id

  if (end_date < start_date) {
    return answer({ success: false, error: 'End date must be on or after start date' }, { status: 400 })
  }

  // ROSTER-FIX.2 — splitAtYearEnd now peels one segment per calendar year,
  // so a typo'd end date (2226 for 2026) would fan out into two hundred
  // inserted rows. A year is already well past any real request.
  const spanDays = Math.round((Date.parse(`${end_date}T00:00:00Z`) - Date.parse(`${start_date}T00:00:00Z`)) / 86400000) + 1
  if (spanDays > 366) {
    return answer({ success: false, error: 'Time-off requests are limited to one year' }, { status: 400 })
  }

  // LEAVE.2 — recording for someone else: approver at the target studio, and
  // the person is on that studio's staff. A non-member is a 404 so the id is
  // not confirmed.
  if (onBehalf) {
    if (!canDecideTimeOff(user, targetLocation)) {
      return answer({ success: false, error: 'Only someone who approves time off at this studio can record leave for a colleague' }, { status: 403 })
    }
    const { ids: subjectLocations, error: memberError } = await getProfileLocationIds(db, subjectId)
    if (memberError) {
      return answer({ success: false, error: memberError.message }, { status: 500 })
    }
    if (!subjectLocations.includes(targetLocation)) {
      return answer({ success: false, error: 'Staff member not found' }, { status: 404 })
    }
  }

  // LEAVE.3 — contractors take no leave types (AVAIL.3: and 'unavailable' is
  // refused above for everyone); the forms hide them, this is the server's half. Fail closed: an
  // unreadable employment type must not let a holiday through.
  const { employmentType, error: employmentError } = await getEmploymentType(db, subjectId)
  if (employmentError) {
    return answer({ success: false, error: employmentError.message }, { status: 500 })
  }
  if (!isTimeOffTypeAllowedFor(employmentType, type)) {
    return answer({ success: false, error: onBehalf ? RESTRICTED_TYPE_ON_BEHALF_ERROR : RESTRICTED_TYPE_ERROR }, { status: 400 })
  }

  // ROSTER-FIX.2 — nothing stopped a coach filing the same week twice (or
  // ten times), which double-counted against the allowance and put two
  // rows on the manager's inbox for one absence. The error is checked
  // because this is our own read, not a client mistake: an unreadable clash
  // probe must never fall through to the insert as "no overlap".
  const { data: clashes, error: clashesError } = await db.from('time_off_requests')
    .select('id, start_date, end_date, status, type')
    .eq('profile_id', subjectId)
    .in('status', ['pending', 'approved'])
    .lte('start_date', end_date)
    .gte('end_date', start_date)

  if (clashesError) {
    return answer({ success: false, error: clashesError.message }, { status: 500 })
  }
  if ((clashes || []).length > 0) {
    const c = clashes[0]
    const range = c.start_date === c.end_date ? c.start_date : `${c.start_date} – ${c.end_date}`
    const whose = onBehalf ? 'an existing request' : 'your existing request'
    return answer({ success: false, error: `Overlaps ${whose} for ${range}` }, { status: 409 })
  }

  // HOLIDAYLEAVE.1 — a holiday is charged for working days only (Mon-Fri,
  // minus the studio country's bank holidays, minus the studio's closures),
  // at the studio it is filed at.
  // ROSTER-FIX.2 — a range that straddles 31 December becomes one row per
  // year, so each year's allowance is charged its own days.
  // LEAVEPHONE.1 — both live in chargeableLeaveSegments, which the leave
  // form's preview (GET ?preview=1) ALSO calls: the number a coach is shown
  // before filing is this number. Fails closed like the reads around it: an
  // unreadable holiday list is a 500, never "no bank holidays" (the
  // over-charge HOLIDAYLEAVE.1 fixed).
  const { segments, error: segmentsError } = await chargeableLeaveSegments(db, {
    type, locationId: targetLocation, startIso: start_date, endIso: end_date,
  })
  if (segmentsError) {
    return answer({ success: false, error: segmentsError.message }, { status: 500 })
  }

  if (segments.reduce((sum, seg) => sum + seg.days, 0) < 1) {
    return answer({ success: false, error: 'No working days in that range' }, { status: 400 })
  }

  // If it's a holiday, check remaining allowance — per segment year, since
  // each year has its own allowance row.
  // LEAVE.4 — this used to `continue` when no allowance row existed, and the
  // row only appears on the first APPROVED holiday, so nobody's first request
  // of a year was ever checked. With no row the balance is the person's
  // contract entitlement (getHolidayAllowance). Every read fails closed
  // (ROSTER-FIX.2): an unreadable balance is not an unlimited one.
  if (type === 'holiday') {
    for (const seg of segments) {
      if (seg.days < 1) continue
      const year = Number(seg.s.slice(0, 4))
      const { allowance, error: allowanceError } = await getHolidayAllowance(db, subjectId, year)
      if (allowanceError) {
        return answer({ success: false, error: allowanceError.message }, { status: 500 })
      }
      const remaining = allowance.total_days + allowance.carried_over - allowance.used_days
      // LEAVEDAYS.1 — the same sum GET /api/schedule/allowances reports as
      // `pending_days`, so the form warns on the figure this refuses on.
      const { days: pendingDays, error: pendingError } = await getPendingHolidayDays(db, subjectId, year)
      if (pendingError) {
        return answer({ success: false, error: pendingError.message }, { status: 500 })
      }
      if (seg.days > remaining - pendingDays) {
        const who = onBehalf ? 'They have' : 'You have'
        return answer({
          success: false,
          error: `Insufficient holiday balance. ${who} ${remaining - pendingDays} days remaining (including pending requests).`
        }, { status: 400 })
      }
    }
  }

  // ROSTER-FIX.2 — ONE insert for every segment, not a round trip each: the
  // per-segment loop wrote the earlier years' rows and then returned a 400
  // on a later failure, so the caller's retry duplicated them.
  //
  // LEAVE.5 — an on-behalf request is inserted PENDING and approved by the
  // update below, never inserted as approved: the allowance trigger (mig 011)
  // is AFTER UPDATE only, so an approved INSERT would never charge the
  // holiday to the balance.
  const rows = segments.filter((seg) => seg.days >= 1).map((seg) => ({
    profile_id: subjectId,
    location_id: targetLocation,
    type,
    start_date: seg.s,
    end_date: seg.e,
    total_days: seg.days,
    reason: reason || null,
    status: 'pending',
    ...(onBehalf ? { created_by: user.id } : {}),
  }))

  const { data: inserted, error: insertError } = await db.from('time_off_requests').insert(rows).select(`
    *,
    profiles!profile_id(id, full_name, avatar_url, role)
  `)

  if (insertError) return answer({ success: false, error: insertError.message }, { status: 400, kind: 'raw' })

  // `data` stays the first row so every existing client keeps working;
  // `data_all` carries the year-split siblings for anyone who wants them.
  const created = inserted || []
  if (!created[0]) {
    return answer({ success: false, error: 'Time-off request was not created' }, { status: 500 })
  }

  if (onBehalf) {
    return approveRecordedLeave(db, user, created, { type, employmentType })
  }

  const data = created[0]

  // LEAVE.2 — tell everyone who can APPROVE it: the per-location time-off
  // approval permission, at the studio it was filed at and every other studio
  // the requester belongs to (leave covers the person). This used to be
  // owner + manager only, and head coaches — who make most approvals — never
  // heard. The requester is never told about their own request.
  const { ids: requesterLocations } = await getProfileLocationIds(db, user.id)
  const approverLocations = [...new Set([data.location_id, ...requesterLocations].filter(Boolean))]
  const range = data.start_date === data.end_date
    ? data.start_date
    : `${data.start_date} – ${data.end_date}`
  try {
    const { ids: approverIds, error: approverError } = await resolveTimeOffApproverIds(db, approverLocations)
    if (approverError) throw new Error(approverError.message)
    const recipients = approverIds.filter((id) => id !== user.id)
    if (recipients.length > 0) {
      // NOTIF.9 — push, email fallback for approvers without the app.
      notifyUsersOnce(db, `time_off_inbound:${data.id}`, recipients, {
        title: 'New time-off request',
        body: `${user.full_name} requested ${data.type} for ${range}.`,
        category: 'time_off',
        emailSubject: `Time-off request from ${user.full_name}`,
        data: { type: 'time_off_inbound', request_id: data.id },
      }).catch(err => console.error('[time-off] notify failed', err))
    }
  } catch (err) {
    // Best-effort — never block the API response on push delivery.
    console.error('[time-off] approver lookup failed', err?.message)
  }

  return answer({ success: true, data, data_all: created }, { status: 201 })
}

// LEAVE.5 — the second half of recording leave for someone: approve what was
// just inserted, through the same update the approval route makes (so the
// allowance trigger charges a holiday), and hand back the shift clashes the
// same way an approval does.
//
// LEAVEGUARD.1 — deliberately NOT owner-gated when the person is a manager:
// recording leave (someone phoned in sick) puts leave INTO force, which is the
// ordinary approval permission's call. Only taking a manager's approved leave
// OUT of force needs an owner (PUT /api/schedule/time-off/[id]).
async function approveRecordedLeave(db, user, created, { type, employmentType }) {
  const ids = created.map((r) => r.id)
  if (type === 'holiday' && employmentType !== 'contractor') {
    for (const year of new Set(created.map((r) => Number(r.start_date.slice(0, 4))))) {
      const { error } = await ensureHolidayAllowanceRow(db, created[0].profile_id, year)
      if (error) {
        return answer({
          success: false,
          error: `Recorded as pending, but the allowance could not be prepared: ${error.message}`,
          data: created[0],
        }, { status: 500, kind: 'recorded_pending' })
      }
    }
  }
  const now = new Date().toISOString()
  const { data: approved, error } = await db.from('time_off_requests')
    .update({ status: 'approved', reviewed_by: user.id, reviewed_at: now, updated_at: now })
    .in('id', ids)
    .select(`
      *,
      profiles!profile_id(id, full_name, avatar_url, role)
    `)
  if (error || !approved || approved.length !== ids.length) {
    // The rows exist as PENDING — visible and decidable — so say exactly that
    // rather than reporting a clean failure the caller would retry into a 409.
    return answer({
      success: false,
      error: `Recorded as pending, but approving it failed${error ? `: ${error.message}` : ''}. Approve it from the list.`,
      data: created[0],
    }, { status: 500, kind: 'recorded_pending' })
  }

  // TZ.8b — "from today on" is each row's studio's day. Advisory, like the
  // lookup itself: an unreadable zone reports no clashes for that row.
  const clashes = []
  for (const row of approved) {
    let today
    try {
      today = todayStrIn(await studioZoneFor(db, user, row.location_id))
    } catch (err) {
      console.error('[time-off] clash lookup skipped: studio timezone unreadable', err?.message)
      continue
    }
    const { clashes: found, error: clashError } = await findLeaveClashes(db, row, today)
    if (clashError) console.error('[time-off] clash lookup failed', clashError.message)
    clashes.push(...(found || []))
  }

  const data = approved.find((r) => r.id === created[0].id) || approved[0]
  const range = data.start_date === data.end_date ? data.start_date : `${data.start_date} – ${data.end_date}`
  notifyUsersOnce(db, `time_off_recorded:${data.id}`, [data.profile_id], {
    title: 'Time off recorded',
    body: `${user.full_name} recorded ${data.type} for you for ${range}.`,
    category: 'time_off',
    emailSubject: 'Time off recorded for you',
    data: { type: 'time_off_decision', request_id: data.id, status: 'approved', start_date: data.start_date },
  }).catch(err => console.error('[time-off] notify failed', err))

  return answer({ success: true, data, data_all: approved, clashes }, { status: 201 })
}

/**
 * Approve, reject or cancel a time-off request (the PUT's whole decision).
 *
 * @param {object} db service-role client
 * @param {object} user getCurrentUser() shape
 * @param {string} id the request id (already shape-checked by the caller)
 * @param {{ status: string, review_note?: string|null, cancel_request_note?: string|null }} input
 * @param {{ expectStatus?: string }} [opts] refuse (409) unless the request is in this status
 * @returns {Promise<{ status: number, body: object, kind?: 'raw' }>}
 */
export async function decideTimeOffRequest(db, user, id, input, { expectStatus } = {}) {
  // Get the existing request
  // Primary-key read: 0 rows is a legitimate answer (404 below); a failed read
  // is not, and used to be reported as "not found" (the error was discarded).
  // LEAVEGUARD.1 — the requester's profiles.role rides on this read (a
  // master holds no studio rows, so it is the only place their tier lives).
  // It is taken off the row at once: nothing below writes or answers with it.
  const { data: found, error: readError } = await db.from('time_off_requests')
    .select('*, requester:profiles!profile_id(role)')
    .eq('id', id)
    .maybeSingle()
  if (readError) return answer({ success: false, error: readError.message }, { status: 500 })

  if (!found) {
    return answer({ success: false, error: 'Request not found' }, { status: 404 })
  }
  const { requester, ...existing } = found

  // MCPWRITES.1 — a caller that judged the request in one status (the staff
  // MCP tool, which only ever acts on PENDING requests) says so, and a row
  // that has moved on is the same 409 the pinned write below gives. Without
  // it, leave approved between the tool's check and this read would fall into
  // the approved-leave paths (the cancel ask, the owner guard), which the tool
  // must never reach. The web route does not pass it.
  if (expectStatus && existing.status !== expectStatus) {
    return answer({ success: false, error: 'This leave changed a moment ago. Refresh to see where it stands.' }, { status: 409 })
  }

  const { status, review_note } = input

  const isSelf = user.id === existing.profile_id
  const isMaster = user.profileRole === 'master'

  // LEAVE.2 — leave covers the person, so the studios that may act on it are
  // the one it was filed at AND every studio the requester belongs to.
  // Unreadable memberships fail closed to "filed-at only" for authority.
  // LEAVEGUARD.1 — the same read carries the requester's per-studio role
  // (`requesterMemberships`), so an unreadable one is this 500 too: nothing
  // is written on a guess about who the leave belongs to.
  const { ids: requesterLocations, memberships: requesterMemberships, error: requesterLocError } = await getProfileLocationIds(db, existing.profile_id)
  if (requesterLocError) {
    return answer({ success: false, error: requesterLocError.message }, { status: 500 })
  }
  const actingLocations = leaveActingLocationIds(existing, requesterLocations)

  // SCHEDROLES.1 — manager AT A STUDIO THE REQUEST BELONGS TO
  // (hasRoleAtLocation), not `user.role` (the ACTIVE studio's role).
  const isManager = isMaster || actingLocations.some((id) => hasRoleAtLocation(user, id, MANAGER_ROLES))
  const userLocationIds = getUserLocationIds(user)
  const atLocation = isMaster || actingLocations.some((id) => userLocationIds.includes(id))

  // ROSTER-FIX.2 — a manager acts only on their own locations (404 so a
  // cross-tenant id looks missing); a requester acts only on their own
  // pending request, and only to cancel; nobody decides their own leave.
  if (!isSelf && (!isManager || !atLocation)) {
    return answer({ success: false, error: 'Request not found' }, { status: 404 })
  }
  if (isSelf && (status === 'approved' || status === 'rejected')) {
    return answer({ success: false, error: 'You cannot decide your own time-off request' }, { status: 403 })
  }
  if (isSelf && !isManager && (status !== 'cancelled' || existing.status !== 'pending')) {
    // LEAVECANCEL.1 — unchanged and out of scope: a plain coach's own APPROVED
    // leave stays refused here. Only a caller this gate lets through (manager
    // tier at a studio the request belongs to) reaches the ask below.
    return answer({ success: false, error: 'You can only cancel your own pending requests' }, { status: 403 })
  }
  // LEAVECANCEL.1 — the only thing anyone may do to their OWN request is cancel
  // it. approved/rejected are refused above; `pending` was the value left, and
  // for a manager it was a side door: approved -> pending -> cancelled takes
  // the leave out of force with no owner asked (and no allowance refund).
  if (isSelf && status !== 'cancelled') {
    return answer({ success: false, error: 'You can only cancel your own requests' }, { status: 403 })
  }

  // TZ.8b — "today" (ended, expired, an open ask) is the request's studio's
  // day (locations.timezone), not Dublin's. An unreadable zone decides
  // nothing: a 500, as for every other failed read here.
  let zone
  try {
    zone = await studioZoneFor(db, user, existing.location_id)
  } catch (err) {
    logError('time-off', 'studio timezone unreadable; leave decision refused', { requestId: existing.id, err })
    return answer({ success: false, error: 'Could not read the studio\'s timezone. Try again.' }, { status: 500 })
  }
  const today = todayStrIn(zone)

  // LEAVECANCEL.1 — the owner's rule: a manager cancelling their OWN APPROVED
  // leave needs an owner's approval. So this PUT does not cancel it: it
  // records the ask (mig 624 columns) and the leave STAYS APPROVED, in force
  // for every reader, until POST ./cancel-request decides. A master is
  // 'direct' and falls through to the plain cancel below, as before.
  if (isSelf && status === 'cancelled' && existing.status === 'approved') {
    const mode = selfCancelMode(user, existing, today, requesterLocations)
    if (mode === 'ended') {
      return answer({
        success: false,
        error: `This leave ended on ${existing.end_date}, so there is nothing left to cancel.`,
      }, { status: 409 })
    }
    if (mode === 'ask') {
      return requestOwnLeaveCancel(db, user, existing, { today, zone, requesterLocations, note: input.cancel_request_note })
    }
  }

  // LEAVECANCEL.1 — leave an owner has already cancelled at the person's
  // request is finished business. Re-approving it is a real action (below);
  // rejecting or reopening it from a stale screen is not, and would otherwise
  // reach mig 624's CHECK and hand the caller raw constraint text.
  if (existing.cancel_decision === 'approved' && (status === 'rejected' || status === 'pending')) {
    return ALREADY_CANCELLED()
  }

  // LEAVEGUARD.1 — LEAVECANCEL.1 made a manager's cancel of their OWN approved
  // leave an owner's decision, but a manager-tier COLLEAGUE could still take
  // that leave out of force here (cancelled, rejected, or back to pending),
  // so two managers could cancel each other's leave around the rule. Moving
  // APPROVED leave of someone who is manager-tier at a studio this request
  // belongs to now needs the cancellation decider: an owner at one of those
  // studios who is not the requester, or a master (canDecideLeaveCancel). Plain
  // staff leave, pending leave and approved -> approved are untouched, and the
  // requester's own leave took the self path above. This is a default the
  // owner may reverse; the rule lives in approvedLeaveGuardAllows.
  // A master's leave needs another master, and an org admin (a synthetic owner
  // at their organisation's studios, SAAS-4) counts as manager-tier: the tier
  // is requesterLeaveTier, shared with the list GET. The org-grant read is
  // paid only here, and fails closed like the membership read above.
  if (!isSelf && existing.status === 'approved' && status !== 'approved') {
    let orgAdminLocationIds = []
    if (requester?.role !== 'master') {
      const { byProfile, error: orgError } = await getOrgAdminLocationIdsByProfile(db, [existing.profile_id])
      if (orgError) return answer({ success: false, error: orgError.message }, { status: 500 })
      orgAdminLocationIds = byProfile.get(existing.profile_id) || []
    }
    const tier = requesterLeaveTier({ profileRole: requester?.role ?? null, memberships: requesterMemberships, orgAdminLocationIds }, existing, requesterLocations)
    if (!approvedLeaveGuardAllows(user, existing, status, requesterLocations, tier)) {
      return answer({ success: false, error: approvedLeaveRefusal(tier) }, { status: 403 })
    }
  }

  const updates = { status, updated_at: new Date().toISOString() }

  // LEAVECANCEL.1 — an ask is ABOUT a state ("this approved leave, please
  // cancel it"), so it dies with that state. Whenever this plain PUT changes
  // the status of a row that carries ask columns, all seven are cleared in the
  // same write:
  //   • away from `approved` (a colleague cancels, rejects or reopens it while
  //     an ask is waiting): left behind, the ask was merely "lapsed", and a
  //     later re-approval made it OPEN again, back in the owners' queue, where
  //     an owner could cancel reinstated leave nobody had asked about;
  //   • back to `approved` (the second lock: whatever is on the row, leave
  //     that is reinstated starts with no ask). This is also what keeps mig
  //     624's CHECK quiet when the old cancellation had been APPROVED.
  // An approver re-stamping leave that is still approved changes no state and
  // keeps the ask. The approve-cancellation path is NOT this write: it sets
  // status and the decision together in POST ./cancel-request.
  const clearsAsk = !!existing.cancel_requested_at && status !== existing.status
  if (clearsAsk) Object.assign(updates, CLEARED_CANCEL_ASK)

  // If approving or rejecting, record who did it
  if (status === 'approved' || status === 'rejected') {
    // APPROVALS-PERCAT.1 — permission is the only gate for the decision.
    // LEAVE.2 — held at any studio the request belongs to (see above).
    if (!canDecideTimeOff(user, existing.location_id, requesterLocations)) {
      return answer({ success: false, error: 'You do not have permission to approve or reject time-off requests.' }, { status: 403 })
    }
    updates.reviewed_by = user.id
    updates.reviewed_at = new Date().toISOString()
    if (review_note) updates.review_note = review_note
  }

  if (status === 'approved') {
    // LEAVE.2 — a pending request whose last day has passed has expired
    // (derived, see isExpiredPendingRequest). Approving it now would book
    // leave nobody can still plan around; record it afresh instead.
    if (isExpiredPendingRequest(existing, today)) {
      return answer({
        success: false,
        error: `This request expired on ${existing.end_date}. Record the leave again if it still needs approving.`,
      }, { status: 409 })
    }

    // LEAVE.3 — contractors may only be unavailable; approving a holiday for
    // one is what created a 20-day allowance for a contractor.
    const { employmentType, error: employmentError } = await getEmploymentType(db, existing.profile_id)
    if (employmentError) {
      return answer({ success: false, error: employmentError.message }, { status: 500 })
    }
    if (!isTimeOffTypeAllowedFor(employmentType, existing.type)) {
      return answer({ success: false, error: CONTRACTOR_DECIDE_ERROR }, { status: 400 })
    }

    // LEAVE.4 — seed this year's allowance from the contract entitlement
    // before the trigger (mig 011) would create it at a flat 20 days.
    if (existing.type === 'holiday' && existing.status !== 'approved') {
      const { error: seedError } = await ensureHolidayAllowanceRow(db, existing.profile_id, Number(String(existing.start_date).slice(0, 4)))
      if (seedError) {
        return answer({ success: false, error: seedError.message }, { status: 500 })
      }
    }
  }

  // LEAVEGUARD.1 — EVERY status write is pinned to the status this PUT read.
  // Every gate above (the owner guard, canDecideTimeOff, the expiry and ask
  // checks) judged THAT status, so a write that lands on a different one was
  // never judged: a manager's `rejected` on a manager's PENDING leave passes
  // the guard, an owner approves it in between, and the reject would land on
  // APPROVED leave (the trigger refunding it) with no owner involved. A
  // zero-row write is not an error in PostgREST; `.single()` turns it into
  // PGRST116, answered below as the same 409 the ask-clearing write always
  // gave. With no race the row is the same one, so the answer is unchanged.
  //
  // LEAVECANCEL.1 — for a write that clears an ask this also catches an owner
  // APPROVING the cancellation a moment earlier (status moved to cancelled).
  // It does NOT catch an owner DECLINING it a moment earlier: a decline
  // leaves status approved, so this write still matches and clears the
  // decline along with the ask. That is the same end state as the accepted
  // sequence "owner declines, then a colleague cancels the leave" (the leave
  // is cancelled either way; the decline has nothing left to be about).
  const { data, error } = await db.from('time_off_requests')
    .update(updates)
    .eq('id', id)
    .eq('status', existing.status)
    .select(REQUEST_WITH_PEOPLE)
    .single()

  if (error) {
    // The pin matched no row (.single() answers PGRST116 for zero rows).
    if (error.code === 'PGRST116') {
      return answer({ success: false, error: 'This leave changed a moment ago. Refresh to see where it stands.' }, { status: 409 })
    }
    // Defence in depth: mig 624's CHECK, should it ever be what refuses.
    if (String(error.message || '').includes(CANCEL_APPROVED_CHECK)) return ALREADY_CANCELLED()
    return answer({ success: false, error: error.message }, { status: 400, kind: 'raw' })
  }

  // Notify the requester on a manager decision (approval / rejection).
  // Cancellations by the requester themselves don't need a push back to
  // themselves, and a manager-cancellation is handled by the request
  // being deleted from their inbox naturally.
  if ((status === 'approved' || status === 'rejected') && existing.profile_id !== user.id) {
    const verb = status === 'approved' ? 'approved' : 'declined'
    const range = existing.start_date === existing.end_date
      ? existing.start_date
      : `${existing.start_date} – ${existing.end_date}`
    // NOTIF.9 — migrated to notifyUsers. Push first; if the
    // requester has no device tokens, they get a fallback email
    // via Postmark (category 'time_off' opts in via fallbackEmail:
    // true in notifications-registry).
    notifyUsersOnce(db, `time_off_decision:${existing.id}:${status}`, [existing.profile_id], {
      title: `Time off ${verb}`,
      body: `Your ${existing.type} request for ${range} was ${verb}${review_note ? ` — “${review_note}”` : ''}.`,
      category: 'time_off',
      emailSubject: `Time-off request ${verb}`,
      data: {
        type: 'time_off_decision',
        request_id: existing.id,
        status,
        // Mobile week-preselects the schedule tab on the request's first day.
        start_date: existing.start_date,
      },
    }).catch(err => {
      // Best-effort — never block the API response on notify.
      console.error('[time-off] notify failed', err)
    })
  }

  // LEAVE.1 — approving leave does not touch the roster. Hand back the live
  // shifts the person is still on during it, so the approver can see the
  // clash and choose "Unassign them" (POST ./unassign-clashes). Advisory: a
  // failed lookup never undoes the approval.
  if (status === 'approved') {
    // ORGSCOPE.1 — bounded by the organisation(s) of the studios this approver
    // decides from, not by where the leave was filed.
    const { clashes, error: clashError } = await findLeaveClashes(db, data, today, {
      scopeLocationIds: decidingLocationIds(user, existing.location_id, requesterLocations),
    })
    if (clashError) {
      console.error('[time-off] clash lookup failed', clashError.message)
      return answer({ success: true, data, clashes: [], clashes_error: 'Could not check the roster for clashes' })
    }
    return answer({ success: true, data, clashes })
  }

  return answer({ success: true, data })
}

// LEAVECANCEL.1 — record "please cancel my approved leave" and tell whoever
// can decide it. Nothing here touches `status`.
async function requestOwnLeaveCancel(db, user, existing, { today, zone, requesterLocations, note }) {
  // Asking twice is one ask: nothing written, nobody told again. Answered in
  // the same shape as the first time (the row WITH its people).
  if (isOpenCancelAsk(existing, today)) {
    const { data: full, error: fullError } = await db.from('time_off_requests')
      .select(REQUEST_WITH_PEOPLE)
      .eq('id', existing.id)
      .maybeSingle()
    return answer({ success: true, data: fullError || !full ? existing : full, cancellation: 'requested', already_requested: true })
  }

  // One re-ask per 24h after a decline: every ask notifies every owner.
  const blockedUntil = reAskBlockedUntil(existing, Date.now())
  if (blockedUntil) {
    return answer({
      success: false,
      error: `An owner declined this less than a day ago. You can ask again after ${retryLabelIn(blockedUntil, zone) || '24 hours'}, or speak to them directly.`,
      retry_after: blockedUntil,
    }, { status: 409 })
  }

  // Someone must be able to decide it BEFORE it is recorded, or it sits in a
  // queue nobody has. Fails closed: an unreadable list is a 500, not a guess.
  const actingLocations = leaveActingLocationIds(existing, requesterLocations)
  const { ownerIds, masterIds, error: deciderError } = await resolveLeaveCancelDeciderIds(db, actingLocations, user.id)
  if (deciderError) {
    return answer({ success: false, error: deciderError.message }, { status: 500 })
  }
  // Another owner first; with none (a manager at a studio that has no owner,
  // or a SOLE owner asking about their own leave) the estate's masters decide.
  // A sole owner is not refused: on main they could cancel outright, so a
  // refusal would be a new dead end, and "someone else must approve" holds
  // either way. Refused only when there is truly nobody else.
  const deciderIds = ownerIds.length > 0 ? ownerIds : masterIds
  if (deciderIds.length === 0) {
    return answer({
      success: false,
      error: 'There is nobody else who could approve this cancellation (no other owner and no platform admin), so it was not sent.',
    }, { status: 409 })
  }

  const now = new Date().toISOString()
  const { data: rows, error } = await db.from('time_off_requests')
    .update({
      cancel_requested_at: now,
      cancel_requested_by: user.id,
      cancel_request_note: note || null,
      // A second ask after a decline starts clean.
      cancel_decided_at: null,
      cancel_decided_by: null,
      cancel_decision: null,
      cancel_decision_note: null,
      updated_at: now,
    })
    .eq('id', existing.id)
    .eq('status', 'approved')
    // Never on top of an ask that is still waiting.
    .or('cancel_requested_at.is.null,cancel_decided_at.not.is.null')
    .select(REQUEST_WITH_PEOPLE)
  // Before mig 624 is applied (a Vercel preview, an ordering slip) the columns
  // are not there. The list hides the button then, so this is a stale screen
  // or a hand-made call: say so plainly, log it loudly, tell nobody.
  if (error && isMissingCancelSchemaError(error)) {
    logError('time-off', 'mig 624 (time_off_requests cancel_* columns) is not applied; a request to cancel approved leave was refused', { err: error, requestId: existing.id })
    return answer({
      success: false,
      error: 'Asking an owner to cancel approved leave is not available yet, so nothing was changed. Your leave is still approved.',
    }, { status: 503 })
  }
  if (error) return answer({ success: false, error: error.message }, { status: 400, kind: 'raw' })

  // A zero-row UPDATE is not an error in PostgREST: the row moved between the
  // read and the write. Look again. An ask that is now open is the same
  // outcome the caller wanted (a double click); anything else is said plainly.
  if (!rows || rows.length === 0) {
    const { data: fresh, error: freshError } = await db.from('time_off_requests')
      .select(REQUEST_WITH_PEOPLE)
      .eq('id', existing.id)
      .maybeSingle()
    if (!freshError && isOpenCancelAsk(fresh, today)) {
      return answer({ success: true, data: fresh, cancellation: 'requested', already_requested: true })
    }
    return answer({
      success: false,
      error: 'This leave changed while you were asking. Refresh to see where it stands.',
    }, { status: 409 })
  }
  const data = rows[0]

  // Event-driven, like time_off_inbound: sent when it happens, with no quiet-
  // hours gate. staff-push-hours.js gates CRON pushes, where a later tick
  // retries; there is no later tick here, so a gate would lose the notice.
  // Best-effort: a failed notice never fails the ask.
  //
  // Inside after() (the SWAPNOTIFY.1 pattern): an un-awaited promise left
  // hanging past the response is the shape Vercel can freeze mid-flight, and
  // notifyUsersOnce CLAIMS before it sends, so a freeze would leave the claim
  // behind and an idempotent re-ask could never tell the owner again.
  //
  // The body ends by saying WHERE it is decided: the phone has no surface for
  // this yet (the approvals list ignores the key on purpose), and the fallback
  // email is built from the same body.
  after(() => notifyUsersOnce(db, cancelAskNoticeKey(data), deciderIds, {
    title: 'Leave cancellation to approve',
    body: `${user.full_name || 'A manager'} has asked to cancel approved leave: ${timeOffLeaveLabel(data.type)}, ${leaveRangeText(data)}. Decide it on the Time Off page on the web.`,
    category: 'time_off',
    emailSubject: `Leave cancellation request from ${user.full_name || 'a manager'}`,
    // start_date: the phone lands the tap on that week of the Schedule tab.
    data: { type: 'time_off_cancel_request', request_id: data.id, start_date: data.start_date },
  }).catch(err => console.error('[time-off] cancel-ask notify failed', err)))

  return answer({ success: true, data, cancellation: 'requested' })
}
