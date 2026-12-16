// INCPLAN.2 — the figures typed in for a plan. POST: organisation admins only (anyone else gets
// 404), one figure through writeInput, which may also write it to the organisation's other plans
// that score it. GET: anyone who may see the plan (canSeePlan) reads its latest figures; the holder
// reads them redacted (redactInputsForViewer: no profit figures, no entered_by or reason).
// incentive_inputs is append-only: there is no update or delete here.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { incentiveInputSchema, uuidLike } from '@/lib/schemas'
import { canManagePlans, canSeePlan } from '@/lib/incentive-access'
import { planToday } from '@/lib/incentive-plan-view'
import { userAtLocation } from '@/lib/auth'
import { writeInput, loadInputs, latestInputs, redactInputsForViewer } from '@/lib/incentive-inputs'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const fail = (error, status) => NextResponse.json({ success: false, error }, { status })

async function readPlan(db, id) {
  if (!uuidLike.safeParse(id).success) return null
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  return found.data || null
}

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const plan = await readPlan(db, params?.id)
  if (!plan) return fail('Not found', 404)
  const today = await planToday(db, plan)
  if (!canSeePlan(user, plan, today)) return fail('Not found', 404)
  const latest = [...latestInputs(await loadInputs(db, [plan.id])).values()]
    .sort((a, b) => `${a.kind}|${a.period}|${a.location_id ?? ''}`.localeCompare(`${b.kind}|${b.period}|${b.location_id ?? ''}`))
  // Admins and owners of every studio the plan covers read full rows; the holder a redacted view.
  const locs = Array.isArray(plan.location_ids) ? plan.location_ids : []
  const full = canManagePlans(user, plan.organization_id)
    || (user.employment_type !== 'contractor' && locs.length > 0 && locs.every((id) => userAtLocation(user, id)?.role === 'owner'))
  return NextResponse.json({ success: true, data: redactInputsForViewer(latest, { full }) })
})

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const plan = await readPlan(db, params?.id)
  if (!plan || !canManagePlans(user, plan.organization_id)) return fail('Not found', 404)
  const parsed = await validateBody(request, incentiveInputSchema)
  if (!parsed.ok) return parsed.response
  const today = await planToday(db, plan)
  const result = await writeInput(db, { user, plan, body: parsed.data, today })
  if (result.status !== 201) return fail(result.error, result.status)
  return NextResponse.json({ success: true, data: result.data }, { status: 201 })
})
