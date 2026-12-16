// INCPLAN.2 — the terms in force today for one plan, and nothing else: no live figures, no pay.
// The change-of-terms form reads this instead of the full plan detail. Organisation admins only;
// anyone else (the holder and an owner included) gets 404, the same as an unknown plan.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { canManagePlans } from '@/lib/incentive-access'
import { planToday, loadVersions, currentVersion } from '@/lib/incentive-plan-view'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  if (!uuidLike.safeParse(params?.id).success) return notFound()
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', params.id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan || !canManagePlans(user, plan.organization_id)) return notFound()

  const today = await planToday(db, plan)
  const version = currentVersion(await loadVersions(db, [plan.id]), today)
  if (!version) throw new Error('incentive plan has no terms')
  return NextResponse.json({
    success: true,
    data: { version: { id: version.id, effective_from: version.effective_from, terms: version.terms } },
  })
})
