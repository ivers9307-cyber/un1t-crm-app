// STAFFARCH.1 — take one person off one studio.
//   GET   a dry run: the shifts they would come off, and whether it is their
//         last studio (then their login is blocked too). Changes nothing.
//   POST  does it: CRM access and shifts first, then sign-in, then the doors. A
//         door system that does not answer never keeps anyone in: the answer
//         says the doors may still be on, the Archived tab goes on saying so,
//         and calling this again is the retry.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { archiveErrorAnswer, canArchiveStaffAt, closeDoorsAfterLeaving, DOORS_OPEN_WARNING, loadStaffAtStudio } from '@/lib/staff-archive'
import { suspendStaffLogin } from '@/lib/staff-login-access'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

const fail = ({ status, error }) => NextResponse.json({ success: false, error }, { status })
const OPTIONS = { permission: null, location: 'param', locationParam: 'locationId', roles: ['owner'] }

const run = (db, args, dryRun) => db.rpc('archive_staff_at_studio', {
  p_profile_id: args.id, p_location_id: args.locationId, p_actor_id: args.actorId, p_now: new Date().toISOString(), p_dry_run: dryRun,
})

async function preview({ user, db, locationId, id }) {
  const target = await loadStaffAtStudio(db, id, locationId)
  if (!target) return { refused: fail({ status: 404, error: 'Not found' }) }
  if (!canArchiveStaffAt(user, target.profile, locationId, target.roleThere)) {
    return { refused: fail({ status: 403, error: id === user.id ? 'You cannot archive yourself.' : 'Only a master can archive an owner.' }) }
  }
  // Deactivated already: there is nothing left to archive, only a retry of the
  // sign-in and door steps (ONBOARD.2). Their link, role and dates stay as they are.
  if (target.profile.active === false && target.link) {
    return { target, plan: { already_archived: true, last_studio: true, removed_shifts: [], cancelled_swaps: 0 } }
  }
  const { data, error } = await run(db, { id, locationId, actorId: user.id }, true)
  if (error) return { refused: fail(archiveErrorAnswer(error.message)) }
  return { target, plan: data }
}

export const GET = withAuth(OPTIONS, async ({ user, db, locationId, params }) => {
  const { id } = await params
  const { refused, plan } = await preview({ user, db, locationId, id })
  if (refused) return refused
  return NextResponse.json({
    success: true,
    data: {
      last_studio: plan.last_studio,
      shifts: plan.removed_shifts.map((s) => ({
        date: s.block_date, start_time: s.start_time, end_time: s.end_time, name: s.template_name || null,
      })),
    },
  })
})

export const POST = withAuth(OPTIONS, async ({ user, db, locationId, params, request }) => {
  const { id } = await params
  const { refused, target, plan } = await preview({ user, db, locationId, id })
  if (refused) return refused

  let result = plan
  if (!plan.already_archived) {
    const { data, error } = await run(db, { id, locationId, actorId: user.id }, false)
    if (error) {
      logError('staff-archive', 'archive failed', { profileId: id, locationId, err: error })
      return fail(archiveErrorAnswer(error.message))
    }
    result = data
  }
  // Only once the account is closed, and again on a repeat press: that is the retry.
  const login = result.last_studio ? await suspendStaffLogin(db, id) : null
  const doors = await closeDoorsAfterLeaving({ db, id, locationId })
  const warning = [
    login?.warning,
    doors.open && DOORS_OPEN_WARNING,
  ].filter(Boolean).join(' ')

  await logAuditEvent({
    category: 'business', action: 'profile.studio_archived',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id, label: target.profile.full_name, resource: `profiles/${id}` },
    locationId,
    details: {
      last_studio: result.last_studio, removed_shifts: result.removed_shifts.length,
      cancelled_swaps: result.cancelled_swaps, login: login?.outcome || null, doors_open: doors.open, repeated: result.already_archived,
    },
    request,
  })
  return NextResponse.json({
    success: true,
    data: { last_studio: result.last_studio, removed_shifts: result.removed_shifts.length, doors_open: doors.open },
    ...(warning ? { warning } : {}),
  })
})
