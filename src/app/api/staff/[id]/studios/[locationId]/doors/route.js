// ONBOARD.2 — POST: "Turn on doors", one tap once somebody has signed and
// started. The rule of who may is the staff form's, judged at THIS studio. Not
// ready is a 409 with the reasons: an owner who means it uses the switch on the
// person's profile, which shows the same reasons and does not refuse.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { canArchiveStaffAt, loadStaffAtStudio } from '@/lib/staff-archive'
import { mapProfileLocationToAssignment } from '@/lib/staff-access'
import { doorReasons, loadStartLeaveFacts } from '@/lib/staff-start-leave'
import { syncStaffAssignments } from '@/lib/staff-write'
import { dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: 'param', locationParam: 'locationId', roles: ['owner'] }, async ({ user, db, locationId, params, request }) => {
  const { id } = await params
  const target = await loadStaffAtStudio(db, id, locationId)
  if (!target?.link || target.profile.active === false) return fail(404, 'Not found')
  const { profile, link } = target
  if (!canArchiveStaffAt(user, profile, locationId, link.role)) {
    return fail(403, id === user.id ? 'You cannot change your own doors.' : 'Only a master can change an owner’s doors.')
  }
  if (link.unifi_door_access) return NextResponse.json({ success: true, data: { doors_on: true } })

  const facts = (await loadStartLeaveFacts(db, [id])).get(id)
  const reasons = doorReasons({
    person: profile, role: link.role, organizationId: link.locations?.organization_id ?? null, facts, today: dayStrIn(Date.now(), zoneOfLocation(link.locations)),
  })
  if (reasons.length) return NextResponse.json({ success: false, error: `Not ready yet. ${reasons.join(' ')}`, reasons }, { status: 409 })

  // The same path as the form's switch: the door system first, then the record.
  const { unifiErrors } = await syncStaffAssignments({
    db, id, actorId: user.id,
    targetBefore: { ...profile, profile_locations: [link] },
    desired: [{ ...mapProfileLocationToAssignment(link), unifi_door_access: true }],
    desiredIds: new Set([locationId]),
    existingByLocation: { [locationId]: link },
  })
  if (unifiErrors.length) return fail(502, unifiErrors.join(' '))
  const { error } = await db.from('profiles').update({ unifi_door_access: true }).eq('id', id)
  if (error) logError('staff-doors', 'doors are on but the profile flag was not set', { profileId: id, err: error })

  await logAuditEvent({
    category: 'business', action: 'profile.doors_on',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id, label: profile.full_name, resource: `profiles/${id}` },
    locationId, request,
  })
  return NextResponse.json({ success: true, data: { doors_on: true } })
})
