// POST /api/staff/ask-setup { profile_ids } — an owner asks people who already
// work here to check their details, agree to the policies and add a photo
// (ONBOARD.8). Each is put on the Setup list and emailed once. Asked again for
// somebody already on the list, nothing happens. Nothing is held back from them.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/validate'
import { hasRoleAtAnyLocation } from '@/lib/role-at-location'
import { isViewingAs } from '@/lib/my-setup'
import { loadNotAsked } from '@/lib/staff-setup'
import { sendStaffWelcome } from '@/lib/staff-welcome'
import { selectAllByKeys } from '@/lib/select-all'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const maxDuration = 60

const Body = z.object({ profile_ids: z.array(uuidLike).min(1, 'Choose at least one person.').max(50, 'Ask up to 50 people at a time.') })
const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input, request }) => {
  if (isViewingAs(user)) return fail(403, 'You cannot do this while viewing as somebody.')
  if (!user.isMaster && !hasRoleAtAnyLocation(user, ['owner'])) return fail(403, 'Only an owner can do this.')
  // Only the people this caller is shown: anybody else is passed over.
  const wanted = new Set(input.profile_ids)
  const chosen = (await loadNotAsked({ db, user })).filter((p) => wanted.has(p.profile_id))
  if (chosen.length === 0) return fail(409, 'They have already been asked. Reload to see where they stand.')
  const people = new Map((await selectAllByKeys(chosen.map((p) => p.profile_id), (keys, from, to) => db.from('profiles')
    .select('id, full_name, email').in('id', keys).order('id').range(from, to))).map((p) => [p.id, p]))

  const askedAt = new Date().toISOString()
  const { data: added, error } = await db.from('staff_setups').upsert(
    chosen.map((p) => ({ profile_id: p.profile_id, location_id: p.location_id, started_at: askedAt, here_before: true })),
    { onConflict: 'profile_id', ignoreDuplicates: true },
  ).select('profile_id')
  if (error) {
    logError('staff-setup', 'people were not added to the Setup list', { err: error.message })
    return fail(500, 'Nobody was asked. Try again.')
  }
  // Two presses at once: each person is emailed by the one that added them.
  const mine = new Set((added || []).map((a) => a.profile_id))
  let emailed = 0
  for (const p of chosen.filter((c) => mine.has(c.profile_id))) {
    const person = people.get(p.profile_id)
    const { sent } = await sendStaffWelcome({ db, person, link: { location_id: p.location_id }, start: null, askedAt, replyTo: user.email })
    if (sent) emailed++
    await logAuditEvent({
      category: 'business', action: 'profile.setup_asked',
      actor: { id: user.id, full_name: user.full_name, email: user.email },
      target: { id: p.profile_id, label: person.full_name, resource: `profiles/${p.profile_id}` },
      details: { sent }, locationId: p.location_id, request,
    })
  }
  return NextResponse.json({ success: true, data: { asked: mine.size, emailed } })
})
