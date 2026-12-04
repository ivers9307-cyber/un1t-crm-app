import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, getUserLocationIds, assertLocationAccess, hasRoleAtLocation } from '@/lib/auth'
import { validateBody, uuidLike } from '@/lib/validate'
import { timeOffTypeSchema, MANAGER_ROLES, realIsoDate, isRealCalendarDate } from '@/lib/schemas'
import { todayStrIn } from '@/lib/location-time'
import { studioZoneFor, staffZoneOfUser } from '@/lib/staff-zone'
import { displayZonesFor } from '@/lib/display-zone'
import { rangeQueryError } from '@/lib/report-period'
import {
  getLocationMemberIds, leaveScopeOrFilter,
  countLeaveClashes, chargeableLeaveSegments, findOwnPublishedShifts,
  getLocationIdsByProfile, getOrgAdminLocationIdsByProfile,
} from '@/lib/time-off-leave'
import {
  annotateCancelAsk, isMissingCancelSchemaError, CANCEL_ASK_OFF, annotateApprovedLeaveGuard, requesterLeaveTier,
} from '@/lib/time-off-cancel'
import { logError } from '@/lib/log'
import { fileTimeOffRequest } from '@/lib/time-off-request'
import {
  isExpiredPendingRequest, effectiveTimeOffStatus,
  isRequestableTimeOffType, UNAVAILABLE_MOVED_ERROR, UNAVAILABLE_MOVED_ON_BEHALF_ERROR,
} from '@shared/time-off'

// SCHEDHYGIENE.1 — the shared shape check plus the shared calendar check. The
// pattern alone let 2026-02-30 through: V8 rolled it to 2 March for the day
// count, and Postgres refused it at the insert with a 500. DATECHECK.1 moved
// the pair into schemas.js as realIsoDate (same message), shared by every
// schedule route.
const ISO_DATE = realIsoDate

const TimeOffRequestSchema = z.object({
  // Use the shared catalogue (holiday/sick/unpaid/other/unavailable) — the
  // employment-gated UI decides which of these a given user is offered, but the
  // API must accept every valid type. A hard-coded enum here drifted from the
  // shared schema + the DB CHECK (mig 283) and rejected contractors' 'unavailable'.
  type: timeOffTypeSchema,
  start_date: ISO_DATE,
  end_date: ISO_DATE,
  reason: z.string().max(2000).nullable().optional(),
  location_id: uuidLike.optional(),
  // LEAVE.2 — an approver recording leave for someone else (a coach who
  // phoned in sick). Omitted = the caller's own request.
  profile_id: uuidLike.optional(),
})

// GET /api/schedule/time-off?location_id=xxx&start_date=xxx&end_date=xxx&status=xxx&profile_id=xxx
// GET /api/schedule/time-off?preview=1&type=xxx&start_date=xxx&end_date=xxx[&location_id=xxx]   (LEAVEPHONE.1 — see previewOwnLeave)
export async function GET(request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const locationId = searchParams.get('location_id')
  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard

  // LEAVEPHONE.1 — the leave form's preview. A different question from the
  // list below ("what will this cost me, and which of MY shifts does it hit?"),
  // answered for the caller only, so it returns before any of the list's
  // scoping runs. location_id has already cleared assertLocationAccess above.
  if (searchParams.get('preview') === '1') return previewOwnLeave(user, searchParams)

  const startDate = searchParams.get('start_date')
  const endDate = searchParams.get('end_date')
  const status = searchParams.get('status')
  const profileId = searchParams.get('profile_id')
  // DATECHECK.1 — the list's range bounds reach Postgres as they are, and it
  // refuses 2026-02-30 with a 400 carrying its own text (after the member read
  // had run). Refuse it first, in change-log's words. The preview above has its
  // own check. Absent or empty = no bound, as before.
  // RANGEVALID.1 — and, when both are given, in order and at most a year (the
  // POST's own cap): the overlap filters below answered a reversed range with
  // only the leave spanning the gap between the two dates.
  const rangeError = rangeQueryError(startDate, endDate)
  if (rangeError) return NextResponse.json({ success: false, error: rangeError }, { status: 400 })
  const db = createServerClient()

  // Every filter is recorded, then applied to whichever select is sent, so the
  // pre-624 retry below can never be a DIFFERENT (wider) read than the first.
  const filters = []

  // ROSTER-FIX.2 — anyone who is not a manager sees only their own requests.
  // SCHEDROLES.1 — "manager" is judged PER STUDIO (hasRoleAtLocation), never
  // from `user.role` (the ACTIVE studio's role).
  //
  // LEAVE.2 — leave covers the PERSON, not the studio it was filed at. So:
  //   • your own requests show wherever you look (a coach at both studios
  //     who filed from Hatch still sees it on Stillorgan's schedule);
  //   • a manager of a studio sees leave filed there AND leave taken by anyone
  //     who belongs there, wherever it was filed — otherwise Stillorgan never
  //     learns its coach is off because the request went in from Hatch.
  // Without a location_id the managed set is every studio the caller manages.
  const scopeIds = locationId ? [locationId] : getUserLocationIds(user)
  if (scopeIds.length === 0) return NextResponse.json({ success: true, data: [] })
  const managedIds = scopeIds.filter((id) => hasRoleAtLocation(user, id, MANAGER_ROLES))
  if (managedIds.length === 0) {
    filters.push((q) => q.eq('profile_id', user.id))
  } else {
    // Fail closed: an unreadable member list must not silently narrow a
    // manager's view to "filed here" (that is the bug this fixes).
    const { ids: memberIds, error: membersError } = await getLocationMemberIds(db, managedIds)
    if (membersError) {
      return NextResponse.json({ success: false, error: membersError.message }, { status: 500 })
    }
    const scope = `${leaveScopeOrFilter(managedIds, memberIds)},profile_id.eq.${user.id}`
    filters.push((q) => q.or(scope))
    if (profileId) filters.push((q) => q.eq('profile_id', profileId))
  }

  // LEAVE.2 — a pending request whose last day has passed is EXPIRED
  // (derived, not stored — see isExpiredPendingRequest). `pending` therefore
  // means "still decidable" and drops them; `expired` asks for exactly them.
  // TZ.8b — "today" is the day of the studio being looked at (location_id),
  // else the caller's active studio: one day for the whole list, so the
  // filter and each row's derived status agree. An unreadable zone is a 500.
  let today
  try {
    today = todayStrIn(locationId ? await studioZoneFor(db, user, locationId) : staffZoneOfUser(user))
  } catch (err) {
    logError('time-off', 'studio timezone unreadable; leave list refused', { locationId, err })
    return NextResponse.json({ success: false, error: 'Could not read the studio\'s timezone. Try again.' }, { status: 500 })
  }
  if (status === 'expired') {
    filters.push((q) => q.eq('status', 'pending').lt('end_date', today))
  } else if (status === 'pending') {
    filters.push((q) => q.eq('status', 'pending').gte('end_date', today))
  } else if (status) {
    filters.push((q) => q.eq('status', status))
  }

  // Date range filter — show requests that overlap with the given range
  if (startDate) filters.push((q) => q.lte('start_date', endDate || startDate))
  if (endDate) filters.push((q) => q.gte('end_date', startDate || endDate))

  // LEAVECANCEL.1 — `cancel_decider` is an embed through mig 624's
  // cancel_decided_by FK; the second read is the list as it was before that
  // migration, used ONLY when it is missing (below). Both selects are written
  // inline on purpose: check:select-columns only reads a literal .select() on
  // a .from() chain, and a shared constant hid them from it (probed).
  const listQuery = (withCancelDecider) => filters.reduce(
    (q, apply) => apply(q),
    withCancelDecider
      ? db.from('time_off_requests')
        .select(`
          *,
          profiles!profile_id(id, full_name, avatar_url, role),
          reviewer:profiles!reviewed_by(id, full_name),
          cancel_decider:profiles!cancel_decided_by(id, full_name)
        `)
        .order('start_date', { ascending: true })
      : db.from('time_off_requests')
        .select(`
          *,
          profiles!profile_id(id, full_name, avatar_url, role),
          reviewer:profiles!reviewed_by(id, full_name)
        `)
        .order('start_date', { ascending: true }),
  )

  let { data, error } = await listQuery(true)
  // LEAVECANCEL.1 — code reaches prod before its migration whenever a Vercel
  // preview of this branch runs, or on an ordering slip. Without mig 624,
  // PostgREST refuses the cancel_decider hint (PGRST200) and this GET used to
  // answer 400 to EVERY reader of leave (the Time Off page, the roster's
  // approved-leave read, the phone's My leave, Schedule and Studio tabs). That
  // one error class, and only that one, retries ONCE with the pre-624 read and
  // turns the new feature off for the answer; it is logged at error level
  // because it is still a slip. Any other error is the 400 it always was.
  const cancelSchemaMissing = !!error && isMissingCancelSchemaError(error)
  if (cancelSchemaMissing) {
    logError('time-off', 'mig 624 (time_off_requests cancel_* columns) is not applied; the leave list is served without cancellation requests', { err: error })
    ;({ data, error } = await listQuery(false))
  }
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 400 })

  let rows = (data || []).map((r) => ({
    ...r,
    effective_status: effectiveTimeOffStatus(r, today),
    expired: isExpiredPendingRequest(r, today),
  }))

  // LEAVECANCEL.1 — a request to cancel APPROVED leave is columns on the row
  // (mig 624), and the leave stays `approved` while it waits. Each row says
  // where its ask stands and what THIS caller may do about it, judged by the
  // same functions the routes re-judge with, so the screen never offers a
  // button the server will refuse. Deciding depends on the requester's
  // studios, read only for colleagues' rows that carry an undecided ask (a
  // handful at most). Unreadable memberships only ever NARROW: the row keeps
  // its filed-at studio, and an owner there still sees their button.
  // Without mig 624 there is no ask to show and none to make: every row gets
  // CANCEL_ASK_OFF, so no screen offers a button whose write would fail.
  //
  // LEAVEGUARD.1 — and `approved_locked_to_owner`: a colleague's APPROVED
  // leave that only an owner (a master's: only another master) may take out
  // of force, judged by the PUT's own functions (requesterLeaveTier +
  // approvedLeaveGuardAllows). The tier needs the requester's profiles.role
  // (already on the row, the profiles!profile_id embed), their per-studio
  // ROLES (the one membership read, now also covering colleagues with
  // approved leave) and their org-admin grants (one more paged read). It is
  // independent of mig 624. Not paid when it cannot matter: a master caller
  // is never locked out, and a list with no colleague's approved leave has
  // nothing to lock. An unreadable read NARROWS: the tier is unknown (null),
  // judged as manager, so only an owner at a studio the request belongs to or
  // a master stays unlocked.
  const askedByOthers = cancelSchemaMissing ? [] : rows.filter((r) => r.cancel_requested_at && !r.cancel_decided_at && r.profile_id !== user.id)
  const callerIsMaster = user.profileRole === 'master'
  const approvedOfOthers = callerIsMaster ? [] : rows.filter((r) => r.status === 'approved' && r.profile_id !== user.id)
  let studiosByProfile = new Map()
  let rolesByProfile = null
  if (askedByOthers.length > 0 || approvedOfOthers.length > 0) {
    const { byProfile, membershipsByProfile, error: memberError } = await getLocationIdsByProfile(db, [...askedByOthers, ...approvedOfOthers].map((r) => r.profile_id))
    if (memberError) {
      logError('time-off', 'memberships unreadable; cancel-request buttons use the filed-at studio only, and colleagues\' approved leave is locked to owners', { err: memberError })
    } else {
      studiosByProfile = byProfile
      rolesByProfile = membershipsByProfile
    }
  }
  let orgAdminByProfile = new Map()
  if (approvedOfOthers.length > 0) {
    const { byProfile, error: orgError } = await getOrgAdminLocationIdsByProfile(db, approvedOfOthers.map((r) => r.profile_id))
    if (orgError) {
      logError('time-off', 'org-admin grants unreadable; colleagues\' approved leave is locked to owners', { err: orgError })
      orgAdminByProfile = null
    } else {
      orgAdminByProfile = byProfile
    }
  }
  const ownStudios = getUserLocationIds(user)
  const nowMs = Date.now()
  // TZ.8b — the "ask again after 14:30 on 22 Sep" words are the request's
  // studio's wall clock. Only a declined ask can carry them, so only those
  // rows' studios are resolved (display: an unreadable zone falls back to DEFAULT_TZ).
  const labelZones = cancelSchemaMissing ? new Map() : await displayZonesFor(
    db, user, rows.filter((r) => r.cancel_decision === 'rejected' && r.cancel_decided_at).map((r) => r.location_id), 'time-off')
  rows = rows.map((r) => {
    const isOwn = r.profile_id === user.id
    const studios = isOwn ? ownStudios : studiosByProfile.get(r.profile_id) || []
    const tier = isOwn || callerIsMaster || r.status !== 'approved' ? null : requesterLeaveTier({
      profileRole: r.profiles?.role ?? null,
      memberships: rolesByProfile ? rolesByProfile.get(r.profile_id) || [] : null,
      orgAdminLocationIds: orgAdminByProfile ? orgAdminByProfile.get(r.profile_id) || [] : null,
    }, r, studios)
    return {
      ...r,
      ...(cancelSchemaMissing ? CANCEL_ASK_OFF : annotateCancelAsk(r, user, today, studios, nowMs, labelZones.get(r.location_id))),
      ...annotateApprovedLeaveGuard(r, user, studios, tier),
    }
  })

  // LEAVE.2 — `with_clashes=1` (the Time Off page) adds how many live shifts
  // each open request collides with. Advisory: a failed count degrades to no
  // count rather than hiding the requests.
  if (searchParams.get('with_clashes') === '1') {
    // ORGSCOPE.2 — counted per request from where THIS caller decides it, so
    // the badge is the number the approve list will show them.
    const { counts, error: clashError } = await countLeaveClashes(db, rows.filter((r) => !r.expired), today, { user })
    if (clashError) {
      console.error('[time-off] clash count failed', clashError.message)
    } else {
      rows = rows.map((r) => (r.id in counts ? { ...r, clash_count: counts[r.id] } : r))
    }
  }

  return NextResponse.json({ success: true, data: rows })
}

// POST /api/schedule/time-off — Create a time-off request
//
// LEAVE.2 — with `profile_id` (someone else) the caller is RECORDING leave on
// that person's behalf: they must be able to approve time off at the target
// studio, the person must belong to it, and the request is created already
// approved with `created_by` set (mig 616). Every other rule — overlap,
// contractor types, holiday balance — is judged for the PERSON, not the caller.
export async function POST(request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const validation = await validateBody(request, TimeOffRequestSchema)
  if (!validation.ok) return validation.response
  const { type, start_date, end_date, reason, location_id, profile_id } = validation.data

  // AVAIL.3 — 'unavailable' moved into availability (mig 703): self-declared
  // in My availability, no approval. The forms no longer offer it; an old
  // phone or a stale tab still can, so refuse it here, before any read, with
  // words that say where to go (the old phone shows `error` in its alert).
  // Refused, not converted: a second writer to staff_unavailability outside
  // the replace RPC would race the coach's own editor, and the old phone
  // would then claim "your manager has been notified… track it under My leave".
  // The words follow who is asking: an approver recording it for someone
  // else is told about that person, not "you can't work" (no read needed).
  if (!isRequestableTimeOffType(type)) {
    const forSomeoneElse = !!profile_id && profile_id !== user.id
    return NextResponse.json({
      success: false,
      error: forSomeoneElse ? UNAVAILABLE_MOVED_ON_BEHALF_ERROR : UNAVAILABLE_MOVED_ERROR,
    }, { status: 400 })
  }

  // If location_id is explicitly passed, it must be one the caller belongs to.
  // Otherwise fall through to user.activeLocation below.
  if (location_id) {
    const guard = assertLocationAccess(user, location_id)
    if (guard) return guard
  }

  const targetLocation = location_id || user.activeLocation?.id

  // HOLIDAYLEAVE.1 — no body location_id and no active studio on the session.
  // The row cannot be inserted (location_id is NOT NULL) and a holiday could
  // not be counted, so say so before any read, rather than let the approver
  // check answer 403 or the balance check answer with a number worked out blind.
  if (!targetLocation) {
    return NextResponse.json({ success: false, error: 'No studio to file this request against' }, { status: 400 })
  }

  // MCPWRITES.1 — every rule from here on (span, on-behalf authority, the
  // contractor types, overlap, working days, the holiday balance, the insert,
  // the on-behalf approval and the notices) lives in
  // src/lib/time-off-request.js, shared with the staff MCP tool.
  const db = createServerClient()
  const result = await fileTimeOffRequest(db, user, {
    type, start_date, end_date, reason, location_id: targetLocation, profile_id,
  })
  return NextResponse.json(result.body, { status: result.status })
}

// LEAVEPHONE.1 — GET ?preview=1&type=&start_date=&end_date=[&location_id=]
//
// What the caller's leave form shows BEFORE they file:
//   • days    — what the POST would charge, from the SAME function it charges
//               with (chargeableLeaveSegments), for the studio the POST would
//               file at (location_id, else the active studio — the POST's own
//               targetLocation rule, including its "No studio" 400). The phone
//               does no day arithmetic: a holiday's cost depends on bank
//               holidays and studio closures it cannot see. A range the POST
//               would refuse as "No working days" is total 0 here, not an error.
//   • clashes — the caller's OWN published, live shifts in the range, from
//               today on, at any studio (leave covers the person).
// The profile is ALWAYS user.id: a profile_id in the query string is ignored,
// manager or not (recording leave for a colleague is a web flow with its own
// clash read on approval). Every read fails closed — a 500, never a guessed
// number. It does NOT judge the balance, the overlap or the employment gate:
// those stay the POST's, and the form says so by still submitting.
// `data` is an OBJECT on purpose: the list above returns an ARRAY, and the
// phone uses that difference to recognise a deployment that predates this
// branch and show nothing rather than something wrong.
async function previewOwnLeave(user, searchParams) {
  const type = timeOffTypeSchema.safeParse(searchParams.get('type'))
  if (!type.success) {
    return NextResponse.json({ success: false, error: 'type must be a valid time-off type' }, { status: 400 })
  }
  const start = searchParams.get('start_date') || ''
  const end = searchParams.get('end_date') || start
  // Real calendar dates, not only the pattern: 2026-02-30 fits YYYY-MM-DD and
  // V8 rolls it over to 2 March, which would answer 200 with a nonsense count.
  if (!isRealCalendarDate(start) || !isRealCalendarDate(end)) {
    return NextResponse.json({ success: false, error: 'start_date and end_date must be real dates, YYYY-MM-DD' }, { status: 400 })
  }
  if (end < start) {
    return NextResponse.json({ success: false, error: 'End date must be on or after start date' }, { status: 400 })
  }
  const spanDays = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1
  if (spanDays > 366) {
    return NextResponse.json({ success: false, error: 'Time-off requests are limited to one year' }, { status: 400 })
  }
  const locationId = searchParams.get('location_id') || user.activeLocation?.id || null
  if (!locationId) {
    return NextResponse.json({ success: false, error: 'No studio to file this request against' }, { status: 400 })
  }

  const db = createServerClient()
  const { segments, total, error: daysError } = await chargeableLeaveSegments(db, {
    type: type.data, locationId, startIso: start, endIso: end,
    // Asking is not requesting: the POST keeps the no-holiday-list warning,
    // a preview fired on every calendar tap does not repeat it.
    quiet: true,
  })
  if (daysError) return NextResponse.json({ success: false, error: daysError.message }, { status: 500 })

  // TZ.8b — "from today on" is the day of the studio the leave is filed at.
  let today
  try {
    today = todayStrIn(await studioZoneFor(db, user, locationId))
  } catch (err) {
    logError('time-off', 'studio timezone unreadable; leave preview refused', { locationId, err })
    return NextResponse.json({ success: false, error: 'Could not read the studio\'s timezone. Try again.' }, { status: 500 })
  }
  const { shifts, error: shiftsError } = await findOwnPublishedShifts(db, user.id, start, end, today)
  if (shiftsError) return NextResponse.json({ success: false, error: shiftsError.message }, { status: 500 })

  return NextResponse.json({
    success: true,
    data: {
      type: type.data,
      start_date: start,
      end_date: end,
      days: {
        total,
        segments: segments.map((seg) => ({ year: Number(seg.s.slice(0, 4)), start_date: seg.s, end_date: seg.e, days: seg.days })),
      },
      clashes: shifts,
    },
  })
}
