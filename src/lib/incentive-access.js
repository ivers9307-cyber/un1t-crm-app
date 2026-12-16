// INCPLAN.1 — who may see and manage staff incentive plans.
//
// A plan holds pay information, so the rule is narrow:
//   - an organisation admin (or master) sees and manages every plan of the
//     organisation;
//   - an owner sees a plan only when they are owner at EVERY studio it covers,
//     judged studio by studio (userAtLocation), never by the active studio's
//     role;
//   - anyone else sees only their own active plan;
//   - a contractor has no plan and sees none, even one still on file.
// A route answers 404 for a plan canSeePlan refuses.

import { isOrgAdmin, activeOrganizationId } from '@/lib/org-admin'
import { userAtLocation } from '@/lib/auth'
import { checkedWrite } from '@/lib/checked-write'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const PAGE = 1000

/** Only an organisation admin manages plans. */
export function canManagePlans(user, orgId) {
  return isOrgAdmin(user, orgId)
}

/**
 * @param {object|null} user  getCurrentUser() result
 * @param {{ organization_id: string, profile_id: string, location_ids: string[], status: string }|null} plan
 */
export function canSeePlan(user, plan) {
  if (!user || !plan) return false
  if (isOrgAdmin(user, plan.organization_id)) return true
  if (user.employment_type === 'contractor') return false
  if (plan.profile_id === user.id && plan.status === 'active') return true
  const locationIds = Array.isArray(plan.location_ids) ? plan.location_ids : []
  if (locationIds.length === 0) return false
  return locationIds.every((id) => userAtLocation(user, id)?.role === 'owner')
}

/** The organisations the caller works in, for the query's own filter. */
function callerOrganizationIds(user) {
  return Array.from(new Set([
    ...(user.locations || []).map((l) => l?.organization_id),
    ...(user.orgAdminOrgIds || []),
    activeOrganizationId(user),
  ].filter(Boolean)))
}

/** The plans of the caller's organisations that the caller may see. */
export async function visiblePlansQuery(db, user) {
  const orgIds = callerOrganizationIds(user)
  if (!user || orgIds.length === 0) return []
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('incentive_plans')
      .select(PLAN_COLUMNS)
      .in('organization_id', orgIds)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`incentive plans read failed: ${error.message || error}`)
    const page = data || []
    out.push(...page)
    if (page.length < PAGE) break
  }
  return out.filter((plan) => canSeePlan(user, plan))
}

/**
 * A person who becomes a contractor has no plan: end the active one today.
 * Throws when the write fails, so the caller fails its request (a contractor
 * must not keep a plan, and so must not keep seeing pay).
 * @returns {Promise<number>} plans ended
 */
export async function endPlansForContractor(db, profileId, today) {
  const active = await db.from('incentive_plans').select('id, starts_on')
    .eq('profile_id', profileId).eq('status', 'active').order('id')
  if (active.error) throw new Error('could not end the plan of a new contractor')
  let ended = 0
  for (const plan of active.data || []) {
    // A plan that has not started yet ends on its start day, never before it.
    const endsOn = plan.starts_on && plan.starts_on > today ? plan.starts_on : today
    const result = await checkedWrite('incentive-plans', () => db
      .from('incentive_plans')
      .update({ status: 'ended', ends_on: endsOn, updated_at: new Date().toISOString() })
      .eq('id', plan.id)
      .eq('status', 'active')
      .select('id'),
    { message: 'could not end the plan of a new contractor', meta: { profile_id: profileId } })
    if (!result.ok) throw new Error('could not end the plan of a new contractor')
    ended += result.rows
  }
  return ended
}
