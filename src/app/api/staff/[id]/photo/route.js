// POST /api/staff/[id]/photo — an owner has looked at a new person's photo: it is
// a clear headshot, so their doors can be turned on, or they are asked for
// another (ONBOARD.5). `photo_at` names the photo that was looked at.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/validate'
import { hasRoleAtAnyLocation } from '@/lib/role-at-location'
import { canArchiveStaffAt } from '@/lib/staff-archive'
import { isServiceAccount, isTombstone } from '@/lib/staff-tombstone'
import { isViewingAs } from '@/lib/my-setup'
import { checkedWrite } from '@/lib/checked-write'
import { sendPhotoAgain } from '@/lib/staff-welcome'
import { logAuditEvent } from '@/lib/audit'

export const runtime = 'nodejs'

const Body = z.object({ clear: z.boolean(), photo_at: z.string().min(1).max(40) })
const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, params, input, request }) => {
  const { id } = await params
  if (isViewingAs(user)) return fail(403, 'You cannot do this while viewing as somebody.')
  if (!user.isMaster && !hasRoleAtAnyLocation(user, ['owner'])) return fail(403, 'Only an owner can do this.')
  if (!uuidLike.safeParse(id).success) return fail(404, 'Not found')
  const [personRes, setupRes] = await Promise.all([
    db.from('profiles').select('id, full_name, email, role, active, deleted_at, is_service_account, profile_locations(location_id, role)').eq('id', id).maybeSingle(),
    db.from('staff_setups').select('location_id, here_before').eq('profile_id', id).maybeSingle(),
  ])
  if (personRes.error || setupRes.error) return fail(502, 'Could not read their details. Try again.')
  const person = personRes.data
  const links = (person?.profile_locations || []).filter((l) => canArchiveStaffAt(user, person, l.location_id, l.role))
  const link = links.find((l) => l.location_id === setupRes.data?.location_id) || links[0]
  if (!setupRes.data || !person?.active || isTombstone(person) || isServiceAccount(person) || !link) return fail(404, 'Not found')

  const saved = await checkedWrite('staff-photo', () => db.from('staff_setups')
    .update({
      photo_state: input.clear ? 'ok' : 'again', photo_checked_by: user.id,
      // A clearer photo is then the one thing they are asked for (ONEASK.1).
      ...(!input.clear && setupRes.data.here_before && { asked_step: 'photo' }),
    })
    .eq('profile_id', id).eq('photo_at', input.photo_at).eq('photo_state', 'waiting').select('profile_id'),
  { message: 'photo check not saved', expectRows: 1, meta: { profileId: id } })
  if (saved.error) return fail(500, 'That was not saved. Try again.')
  if (!saved.ok) return fail(409, 'This photo has changed or was already checked. Reload to see where it stands.')

  await logAuditEvent({
    category: 'business', action: input.clear ? 'profile.photo_accepted' : 'profile.photo_asked_again',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id, label: person.full_name, resource: `profiles/${id}` },
    locationId: link.location_id, request,
  })
  const emailed = input.clear ? null : (await sendPhotoAgain({ person, locationId: link.location_id, hereBefore: setupRes.data.here_before === true, replyTo: user.email })).sent
  return NextResponse.json({ success: true, data: { emailed } })
})
