// STAFFARCH.1 — POST: bring a person back at one studio, with the role and
// permissions they had. Doors stay off until someone turns them on.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { archiveErrorAnswer, canArchiveStaffAt, loadStaffAtStudio } from '@/lib/staff-archive'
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
    const { data, error } = await db.rpc('restore_staff_at_studio', {
      p_profile_id: id, p_location_id: locationId, p_actor_id: user.id,
    })
    if (error) {
      logError('staff-archive', 'restore failed', { profileId: id, locationId, err: error })
      return fail(archiveErrorAnswer(error.message))
    }
    const login = await restoreStaffLogin(db, id, { transition: data.reactivated })
    await logAuditEvent({
      category: 'business', action: 'profile.studio_restored',
      actor: { id: user.id, full_name: user.full_name, email: user.email },
      target: { id, label: target.profile.full_name, resource: `profiles/${id}` },
      locationId, details: { reactivated: data.reactivated, login: login.outcome }, request,
    })
    // Restored, but they cannot sign in: that is the answer, with the retry in it.
    if (login.error) return NextResponse.json({ success: false, error: login.error, login_restore_failed: true }, { status: 502 })
    return NextResponse.json({ success: true, data: { reactivated: data.reactivated } })
  },
)
