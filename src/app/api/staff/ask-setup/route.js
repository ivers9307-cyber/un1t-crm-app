// POST /api/staff/ask-setup { profile_ids, step } — an owner asks people who
// already work here for ONE thing (ONEASK.1): check their details, agree to the
// policies, add a photo or get the app. Each gets one email about it and sees
// only that. Nothing is held back from them and nothing chases them.
// Somebody still on a new person's list is passed over (loadAskable).
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/validate'
import { hasRoleAtAnyLocation } from '@/lib/role-at-location'
import { ASK_STEPS, isViewingAs } from '@/lib/my-setup'
import { loadAskable } from '@/lib/staff-setup'
import { loadAgreements, loadCurrentPolicies } from '@/lib/policy-agreements'
import { sendStaffWelcome } from '@/lib/staff-welcome'
import { selectAllByKeys } from '@/lib/select-all'
import { isOrgAdmin } from '@/lib/org-admin'
import { checkRateLimit } from '@/lib/rate-limit'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const maxDuration = 60

const Body = z.object({
  profile_ids: z.array(uuidLike).min(1, 'Choose at least one person.').max(50, 'Ask up to 50 people at a time.'),
  step: z.enum(Object.keys(ASK_STEPS), { error: 'Choose what to ask for.' }),
})
const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

/** The people who have nothing to do for this step, so are never emailed about it. */
async function alreadyDone(db, user, step, people) {
  if (step === 'app') {
    // Who has a phone registered is an organisation admin's to know. For anybody
    // else, opening the app is what answers (GET /api/me/setup).
    const ids = people.filter((p) => isOrgAdmin(user, p.organization_id)).map((p) => p.profile_id)
    if (ids.length === 0) return new Set()
    const phones = await selectAllByKeys(ids, (keys, from, to) => db.from('device_tokens').select('id, user_id').in('user_id', keys).order('id').range(from, to))
    return new Set(phones.map((d) => d.user_id))
  }
  if (step !== 'policies') return new Set()
  const [policies, agreements] = await Promise.all([
    loadCurrentPolicies(db, [...new Set(people.map((p) => p.organization_id).filter(Boolean))]), loadAgreements(db, people.map((p) => p.profile_id)),
  ])
  return new Set(people.filter((p) => (policies[p.organization_id] || []).every((v) => agreements.get(p.profile_id).has(v.version_id))).map((p) => p.profile_id))
}

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input, request }) => {
  if (isViewingAs(user)) return fail(403, 'You cannot do this while viewing as somebody.')
  if (!user.isMaster && !hasRoleAtAnyLocation(user, ['owner'])) return fail(403, 'Only an owner can do this.')
  const { step } = input
  // Only the people this caller is shown: anybody else is passed over.
  const wanted = new Set(input.profile_ids)
  const chosen = (await loadAskable({ db, user })).filter((p) => wanted.has(p.profile_id))
  if (chosen.length === 0) return fail(409, 'Nobody was asked. The list has changed, so reload and try again.')
  const [people, done] = await Promise.all([
    selectAllByKeys(chosen.map((p) => p.profile_id), (keys, from, to) => db.from('profiles')
      .select('id, full_name, email').in('id', keys).order('id').range(from, to)).then((rows) => new Map(rows.map((r) => [r.id, r]))),
    alreadyDone(db, user, step, chosen),
  ])

  const askedAt = new Date().toISOString()
  let asked = 0, emailed = 0, already = 0, failed = 0, limited = 0
  for (const p of chosen) {
    // The welcome email's own limit and key: no address is emailed over and over.
    if (!done.has(p.profile_id) && !(await checkRateLimit(db, `staff-welcome:${p.profile_id}`, { max: 3, windowMs: 15 * 60_000 })).allowed) { limited++; continue }
    const was = p.setup?.photo_state ?? null
    const row = {
      location_id: p.location_id, started_at: askedAt, here_before: true, asked_step: step,
      [ASK_STEPS[step].mark]: done.has(p.profile_id) ? askedAt : null,
    }
    // A photo that was turned down stays turned down, whatever is asked for: it
    // is what holds their doors (photoStateOf).
    if (was === 'again') delete row.photo_state
    const update = () => {
      const q = db.from('staff_setups').update(row).eq('profile_id', p.profile_id).eq('started_at', p.setup.started_at)
      // Nor is a photo they have just sent in written over.
      return was === null ? q.is('photo_state', null) : q.eq('photo_state', was)
    }
    // Two presses at once: each person is emailed by the one that wrote the row.
    const { data, error } = await (p.setup
      ? update()
      : db.from('staff_setups').upsert({ profile_id: p.profile_id, ...row }, { onConflict: 'profile_id', ignoreDuplicates: true })
    ).select('profile_id')
    if (error) {
      logError('staff-setup', 'somebody could not be asked', { profileId: p.profile_id, err: error.message })
      failed++
      continue
    }
    if (!data?.length) continue
    if (done.has(p.profile_id)) { already++; continue }
    asked++
    const person = people.get(p.profile_id)
    const { sent } = await sendStaffWelcome({ db, person, link: { location_id: p.location_id }, start: null, askedStep: step, replyTo: user.email })
    if (sent) emailed++
    await logAuditEvent({
      category: 'business', action: 'profile.setup_asked',
      actor: { id: user.id, full_name: user.full_name, email: user.email },
      target: { id: p.profile_id, label: person.full_name, resource: `profiles/${p.profile_id}` },
      details: { step, sent }, locationId: p.location_id, request,
    })
  }
  if (failed === chosen.length) return fail(500, 'Nobody was asked. Try again.')
  return NextResponse.json({ success: true, data: { asked, emailed, already, failed, limited } })
})
