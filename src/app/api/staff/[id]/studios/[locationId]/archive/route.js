// STAFFARCH.1 — take one person off one studio.
//   GET   a dry run: the shifts they would come off, and whether it is their
//         last studio (then their login is blocked too). Changes nothing.
//   POST  does it. Doors first: a door system that refuses stops everything, so
//         nobody is left out of the rota with a working door.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { archiveErrorAnswer, canArchiveStaffAt, loadStaffAtStudio } from '@/lib/staff-archive'
import { revokeDoorAccessForDeactivation } from '@/lib/staff-write'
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
    const doors = await revokeDoorAccessForDeactivation({ db, links: [target.link], outcome: 'They were not archived.' })
    if (doors) return fail(doors)
    const { data, error } = await run(db, { id, locationId, actorId: user.id }, false)
    if (error) {
      logError('staff-archive', 'archive failed', { profileId: id, locationId, err: error })
      // Their doors are closed already, so the record must say so.
      const { error: flagErr } = await db.from('profile_locations')
        .update({ unifi_door_access: false }).eq('profile_id', id).eq('location_id', locationId)
      if (flagErr) logError('staff-archive', 'could not clear the door flag', { profileId: id, locationId, err: flagErr })
      return fail(archiveErrorAnswer(error.message))
    }
    result = data
  }
  // Only once the account is closed, and again on a repeat press: that is the retry.
  const login = result.last_studio ? await suspendStaffLogin(db, id) : null

  await logAuditEvent({
    category: 'business', action: 'profile.studio_archived',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id, label: target.profile.full_name, resource: `profiles/${id}` },
    locationId,
    details: {
      last_studio: result.last_studio, removed_shifts: result.removed_shifts.length,
      cancelled_swaps: result.cancelled_swaps, login: login?.outcome || null, repeated: result.already_archived,
    },
    request,
  })
  return NextResponse.json({
    success: true,
    data: { last_studio: result.last_studio, removed_shifts: result.removed_shifts.length },
    ...(login?.warning ? { warning: login.warning } : {}),
  })
})
