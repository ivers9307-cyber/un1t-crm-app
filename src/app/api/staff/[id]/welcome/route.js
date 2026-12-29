// ONBOARD.3 — POST: send the welcome email again. With `email`, correct the
// address first: only for somebody who has never signed in, because after that
// the address is how they, and nobody else, get in.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { hasRoleAtAnyLocation } from '@/lib/role-at-location'
import { canArchiveStaffAt } from '@/lib/staff-archive'
import { isServiceAccount, isTombstone } from '@/lib/staff-tombstone'
import { sendStaffWelcome } from '@/lib/staff-welcome'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/schemas'

export const runtime = 'nodejs'

const Body = z.object({ email: z.string().trim().toLowerCase().email().max(320).optional() })
const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, params, request }) => {
  const { id } = await params
  if (!user.isMaster && !hasRoleAtAnyLocation(user, ['owner'])) return fail(403, 'Only an owner can do this.')
  if (!uuidLike.safeParse(id).success) return fail(404, 'Not found')
  const parsed = await validateBody(request, Body)
  if (!parsed.ok) return parsed.response
  const { email } = parsed.data

  const [personRes, setupRes, datesRes] = await Promise.all([
    db.from('profiles')
      .select('id, full_name, email, role, active, employment_type, deleted_at, is_service_account, profile_locations(location_id, role, position)')
      .eq('id', id).maybeSingle(),
    db.from('staff_setups').select('location_id, here_before, started_at').eq('profile_id', id).maybeSingle(),
    db.from('profile_compensation').select('employment_start_date').eq('profile_id', id).maybeSingle(),
  ])
  if (personRes.error || setupRes.error || datesRes.error) {
    logError('staff-welcome', 'could not read who to send to', { profileId: id, err: personRes.error || setupRes.error || datesRes.error })
    return fail(502, 'Could not read their details, so nothing was sent. Try again.')
  }
  const person = personRes.data
  // The people this caller may act on: the staff form's rule, at a studio.
  const links = (person?.profile_locations || []).filter((l) => canArchiveStaffAt(user, person, l.location_id, l.role))
  const link = links.find((l) => l.location_id === setupRes.data?.location_id) || links[0]
  if (!setupRes.data || !person?.active || isTombstone(person) || isServiceAccount(person) || !link) return fail(404, 'Not found')

  const limit = await checkRateLimit(db, `staff-welcome:${id}`, { max: 3, windowMs: 15 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)

  const before = person.email
  const changing = !!email && email !== String(before || '').toLowerCase()
  if (changing) {
    // 🔴 The address IS the account: whoever holds it can sign in as them, with
    // everything they may do anywhere. So the caller must be allowed to act on
    // them at EVERY studio they have, and on nobody who administers an organisation.
    if (!user.isMaster) {
      const { data: grants, error: grantsError } = await db.from('profile_organizations').select('id').eq('profile_id', id).limit(1)
      if (grantsError) {
        logError('staff-welcome', 'organisation grants could not be read', { profileId: id, err: grantsError })
        return fail(502, 'Could not check what else they can open, so nothing was changed. Try again.')
      }
      if (grants?.length || links.length !== person.profile_locations.length) {
        return fail(403, 'They also have access you do not manage, so an administrator must change their email address.')
      }
    }
    const { data: login, error } = await db.auth.admin.getUserById(id)
    if (error || !login?.user) return fail(502, 'Could not check their sign-in, so nothing was changed. Try again.')
    if (login.user.last_sign_in_at) return fail(409, 'They have already signed in, so their email address cannot be changed here.')
    const { error: authError } = await db.auth.admin.updateUserById(id, { email, email_confirm: true })
    if (authError) {
      if (authError.code === 'email_exists' || /already (registered|exists|been registered)/i.test(authError.message || '')) return fail(409, 'Somebody else already uses that email address.')
      logError('staff-welcome', 'login address not changed', { profileId: id, err: authError.message })
      return fail(502, 'Could not change the email address. Nothing was sent.')
    }
    const { data: saved, error: saveError } = await db.from('profiles').update({ email }).eq('id', id).select('id')
    if (saveError || !saved?.length) {
      // Put the login back, so the two never disagree about who this is.
      const { error: undoError } = await db.auth.admin.updateUserById(id, { email: before, email_confirm: true })
      logError('staff-welcome', undoError ? 'profile not saved and the login could not be put back' : 'profile not saved; login put back', { profileId: id, err: saveError })
      return fail(502, 'Could not change the email address. Nothing was sent.')
    }
  }

  const { sent } = await sendStaffWelcome({
    db, person: { ...person, email: changing ? email : before }, link,
    start: datesRes.data?.employment_start_date || null,
    askedAt: setupRes.data.here_before ? setupRes.data.started_at : null, replyTo: user.email,
  })
  await logAuditEvent({
    category: 'business', action: changing ? 'profile.welcome_email_corrected' : 'profile.welcome_resent',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id, label: person.full_name, resource: `profiles/${id}` },
    details: { sent }, locationId: link.location_id, request,
  })
  if (!sent) return fail(502, `${changing ? 'The address is changed, but the' : 'The'} email could not be sent. Check the address and try again.`)
  return NextResponse.json({ success: true, data: { sent: true } })
})
