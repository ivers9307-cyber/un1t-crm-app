// INCPLAN.1 — staff incentive plans: the list the caller may see, and plan entry.
// Pay information: a plan the caller may not see is never listed, and a write by anyone but an
// organisation admin answers 404. Every response is { success, data?, error?, issues? }.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { incentivePlanCreateSchema } from '@/lib/schemas'
import { activeOrganizationId } from '@/lib/org-admin'
import { canManagePlans, visiblePlansQuery } from '@/lib/incentive-access'
import {
  currentVersion, loadVersions, loadMonthResults, buildHistory, provisionalPay, planToday,
} from '@/lib/incentive-plan-view'
import { checkedWrite } from '@/lib/checked-write'
import { logError } from '@/lib/log'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const fail = (error, status, extra = {}) => NextResponse.json({ success: false, error, ...extra }, { status })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  const plans = await visiblePlansQuery(db, user)
  const ids = plans.map((p) => p.id)
  const profileIds = [...new Set(plans.map((p) => p.profile_id))]
  const [versions, results, names] = await Promise.all([
    loadVersions(db, ids),
    loadMonthResults(db, ids),
    profileIds.length === 0
      ? { data: [], error: null }
      : db.from('profiles').select('id, full_name').in('id', profileIds).order('id').range(0, 999),
  ])
  if (names.error) throw new Error(`profile names read failed: ${names.error.message || names.error}`)
  const nameOf = new Map((names.data || []).map((p) => [p.id, p.full_name]))

  const data = []
  for (const plan of plans) {
    const today = await planToday(db, plan)
    const version = currentVersion(versions.filter((v) => v.plan_id === plan.id), today)
    const row = {
      id: plan.id,
      profile_id: plan.profile_id,
      person_name: nameOf.get(plan.profile_id) ?? null,
      role_label: plan.role_label,
      location_ids: plan.location_ids,
      status: plan.status,
      starts_on: plan.starts_on,
      ends_on: plan.ends_on,
      paid_tier: null,
      provisional_pay: null,
      bonus_so_far: null,
    }
    if (version) {
      const month = `${today.slice(0, 7)}-01`
      // The list reads no live figures: past months come from stored results only, so a plan that has
      // had a month end with no stored result shows no tier and no pay ("open the plan"), never tier 0.
      const { paidTier, lockedSupplement } = await buildHistory(
        version.terms, plan, results.filter((r) => r.plan_id === plan.id), month, null, null)
      row.paid_tier = paidTier
      row.provisional_pay = provisionalPay(version.terms, paidTier, lockedSupplement)
      // No bonus until a quarter is scored; the profit gate is not tracked yet (stage 2).
      row.bonus_so_far = null
    }
    data.push(row)
  }
  return NextResponse.json({ success: true, data })
})

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const orgId = activeOrganizationId(user)
  if (!canManagePlans(user, orgId)) return fail('Not found', 404)
  const parsed = await validateBody(request, incentivePlanCreateSchema)
  if (!parsed.ok) return parsed.response
  const body = parsed.data

  // Every studio must belong to the caller's organisation (never the body's).
  const orgLocations = await db.from('locations').select('id').eq('organization_id', orgId).order('id').range(0, 999)
  if (orgLocations.error) throw new Error(`locations read failed: ${orgLocations.error.message || orgLocations.error}`)
  const orgIds = new Set((orgLocations.data || []).map((l) => l.id))
  if (!body.location_ids.every((id) => orgIds.has(id))) {
    return fail('Every studio must belong to your organisation', 422)
  }

  const profile = await db.from('profiles')
    .select('id, employment_type, is_service_account, deleted_at, active')
    .eq('id', body.profile_id).maybeSingle()
  if (profile.error) throw new Error(`profile read failed: ${profile.error.message || profile.error}`)
  if (!profile.data || profile.data.is_service_account || profile.data.deleted_at || profile.data.active === false) {
    return fail('That person cannot have an incentive plan', 422)
  }
  const links = await db.from('profile_locations').select('location_id')
    .eq('profile_id', body.profile_id).in('location_id', [...orgIds]).order('location_id').range(0, 999)
  if (links.error) throw new Error(`profile studios read failed: ${links.error.message || links.error}`)
  if ((links.data || []).length === 0) return fail('That person does not work in your organisation', 422)
  if (profile.data.employment_type === 'contractor') return fail('Contractors do not have incentive plans', 422)

  const existing = await db.from('incentive_plans').select('id')
    .eq('profile_id', body.profile_id).eq('status', 'active').limit(1)
  if (existing.error) throw new Error(`incentive plans read failed: ${existing.error.message || existing.error}`)
  if ((existing.data || []).length > 0) return fail('That person already has an active plan', 409)

  const now = new Date().toISOString()
  const inserted = await db.from('incentive_plans').insert({
    organization_id: orgId,
    profile_id: body.profile_id,
    location_ids: body.location_ids,
    role_label: body.role_label,
    starts_on: body.starts_on,
    ends_on: body.ends_on ?? null,
    status: 'active',
    created_by: user.id,
    updated_at: now,
  }).select(PLAN_COLUMNS).single()
  if (inserted.error) {
    // The partial unique index is the last word on one active plan per person.
    if (inserted.error.code === '23505') return fail('That person already has an active plan', 409)
    throw new Error(`incentive plan insert failed: ${inserted.error.message || inserted.error}`)
  }
  const plan = inserted.data
  const version = await db.from('incentive_plan_versions').insert({
    plan_id: plan.id,
    effective_from: body.starts_on,
    terms: body.terms,
    created_by: user.id,
  }).select('id, plan_id, effective_from, terms, created_by, created_at').single()
  if (version.error) {
    logError('incentive-plans', 'first version not saved; removing the plan', { err: version.error, plan_id: plan.id })
    await checkedWrite('incentive-plans', () => db.from('incentive_plans').delete().eq('id', plan.id).select('id'),
      { message: 'could not remove a plan with no terms', meta: { plan_id: plan.id } })
    throw new Error('incentive plan terms insert failed')
  }
  return NextResponse.json({ success: true, data: { plan, version: version.data } }, { status: 201 })
})
