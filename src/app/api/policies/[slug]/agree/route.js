// POST /api/policies/[slug]/agree — the signed-in person agrees to the version
// they have just read (ONBOARD.5). Stored once per version, with the words.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/validate'
import { checkedWrite } from '@/lib/checked-write'
import { getPolicyBySlug, policyOrgIdFor } from '@/lib/policies'
import { agreementWords, loadAgreements, loadCurrentPolicies } from '@/lib/policy-agreements'
import { isViewingAs } from '@/lib/my-setup'

export const runtime = 'nodejs'

const Body = z.object({ version_id: uuidLike })
const no = (error, status) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input, params }) => {
  if (isViewingAs(user)) return no('Only they can agree, signed in as themselves.', 403)
  const policy = await getPolicyBySlug(params.slug, user)
  if (!policy?.current_version) return no('Policy not found', 404)
  if (policy.current_version.id !== input.version_id) return no('This policy has just changed. Reload the page and read the new version.', 409)
  const saved = await checkedWrite('policy-agree', () => db.from('policy_agreements').upsert(
    { profile_id: user.id, policy_version_id: input.version_id, statement: agreementWords(policy).statement },
    { onConflict: 'profile_id,policy_version_id', ignoreDuplicates: true },
  ), { message: 'agreement not saved', meta: { profileId: user.id } })
  if (!saved.ok) return no('That was not saved. Try again.', 500)

  // The first time nothing is left, note it: a later version asks again but
  // never holds back the CRM. Losing this note costs only that.
  const orgId = policyOrgIdFor(user)
  const [policies, agreements] = await Promise.all([loadCurrentPolicies(db, [orgId]), loadAgreements(db, [user.id])])
  const left = policies[orgId].filter((p) => !agreements.get(user.id).has(p.version_id)).length
  if (left === 0) {
    await checkedWrite('policy-agree', () => db.from('staff_setups').update({ policies_agreed_at: new Date().toISOString() })
      .eq('profile_id', user.id).is('policies_agreed_at', null), { message: 'setup not marked', retries: 1, meta: { profileId: user.id } })
  }
  return NextResponse.json({ success: true, data: { left } })
})
