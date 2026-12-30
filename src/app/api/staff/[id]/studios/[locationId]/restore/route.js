// STAFFARCH.1 — POST: bring a person back at one studio, with the role and
// permissions they had. Doors stay off until someone turns them on, except doors
// that never went off when they left: those are shown as on.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { archiveErrorAnswer, canArchiveStaffAt, closeDoorsAfterLeaving, doorsStillOnFrom, loadStaffAtStudio } from '@/lib/staff-archive'
import { restoreStaffLogin } from '@/lib/staff-login-access'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

const fail = ({ status, error }) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth(
  { permission: null, location: 'param', locationParam: 'locationId', roles: ['owner'] },
  async ({ user, db, locationId, params, request }) => {
    const { id } = await params
    const target = await loadStaffAtStudio(db, id, locationId)
    if (!target) return fail({ status: 404, error: 'Not found' })
    if (!canArchiveStaffAt(user, target.profile, locationId, target.roleThere)) {
      return fail({ status: 403, error: 'Only a master can restore an owner.' })
    }
    const doors = await closeDoorsAfterLeaving({ db, id, locationId })
    let stillOn = null
    try {
      if (doors.open) stillOn = await doorsStillOnFrom(db, id, locationId)
    } catch (e) {
      return fail({ status: 503, error: e.message })
    }
    const { data, error } = await db.rpc('restore_staff_at_studio', {
      p_profile_id: id, p_location_id: locationId, p_actor_id: user.id,
    })
    if (error) {
      logError('staff-archive', 'restore failed', { profileId: id, locationId, err: error })
      return fail(archiveErrorAnswer(error.message))
    }
    if (stillOn) {
      const { error: doorError } = await db.from('profile_locations').update(stillOn).eq('profile_id', id).eq('location_id', locationId)
      if (doorError) logError('staff-archive', 'could not show doors that are still on', { profileId: id, locationId, err: doorError })
    }
    const login = await restoreStaffLogin(db, id, { transition: data.reactivated })
    await logAuditEvent({
      category: 'business', action: 'profile.studio_restored',
      actor: { id: user.id, full_name: user.full_name, email: user.email },
      target: { id, label: target.profile.full_name, resource: `profiles/${id}` },
      locationId, details: { reactivated: data.reactivated, login: login.outcome, doors_open: doors.open }, request,
    })
    // Restored, but they cannot sign in: that is the answer, with the retry in it.
    if (login.error) return NextResponse.json({ success: false, error: login.error, login_restore_failed: true }, { status: 502 })
    return NextResponse.json({ success: true, data: { reactivated: data.reactivated, doors_open: doors.open } })
  },
)
