// INCPLAN.3 — locking and reopening a month or a quarter, for every plan of an organisation at once.
//
// One lock covers a period for every plan of the organisation whose span holds it (ended plans
// included). Months lock in order, and only after their last day has passed at every studio of every
// plan; a month locks only with every figure its snapshot needs (incentive-month-snapshot.js), and a
// quarter only when its three months are locked and every figure its terms score is known. Each lock
// and each reopen is ONE call to a SQL function (mig 918), so every plan's row is written or none is,
// and a second lock racing the first is refused there ('already locked'). Only the organisation's
// latest locked month (or quarter) reopens, with a reason; a month inside a locked quarter waits for
// the quarter. Callers check canManagePlans first; every query here is scoped by organisation.
import { getLocationZones, todayStrIn } from '@/lib/location-time'
import { monthEndDay } from '@/lib/incentive-members'
import { loadVersions, loadMonthResults } from '@/lib/incentive-plan-view'
import { loadInputs, latestInputs } from '@/lib/incentive-inputs'
import { monthSnapshot } from '@/lib/incentive-month-snapshot'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import {
  quarterBounds, quarterKey, scoreQuarter, storedMonthMeasures, withStoredMonths, quarterMissing,
  quarterLockFigures,
} from '@/lib/incentive-quarters'

const PAGE = 1000
const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const QUARTER = /^\d{4}-Q[1-4]$/

export const REOPEN_REASON_NEEDED = 'Say why it is reopened'
export const MISSING_FIGURES = 'Enter the missing figures first'
export const FIGURES_CHANGED = 'Figures changed while locking — try again'

// The read time handed to the lock is the app's clock just before the figures are read, less this
// slack: entered_at is stamped by the database's clock, and a read time a little early only makes a
// lock refuse ('figures changed') and be tried again, while a late one could lose an entry.
const READ_SLACK_MS = 5000
const readTime = () => new Date(Date.now() - READ_SLACK_MS).toISOString()

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** '2027-01' or '2027-01-01' → 'January 2027' (as the plan page's monthLabel). */
export const monthWords = (m) => `${MONTH_NAMES[Number(String(m).slice(5, 7)) - 1]} ${String(m).slice(0, 4)}`
/** '2027-Q1' → 'Q1 2027' (as the plan page's quarterLabel). */
export const quarterWords = (q) => `${String(q).slice(5)} ${String(q).slice(0, 4)}`

const refuse = (status, error, extra = {}) => ({ ok: false, status, error, ...extra })

function previousMonth(first) {
  const y = Number(first.slice(0, 4))
  const m = Number(first.slice(5, 7))
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`
}

/** A period's first and last day. */
function periodSpan(kind, period) {
  if (kind === 'month') {
    if (!MONTH.test(String(period))) throw new TypeError(`incentive locks: not a month: ${period}`)
    return { from: `${period}-01`, to: monthEndDay(`${period}-01`) }
  }
  if (kind === 'quarter') {
    if (!QUARTER.test(String(period))) throw new TypeError(`incentive locks: not a quarter: ${period}`)
    const { from, to } = quarterBounds(period)
    return { from, to }
  }
  throw new TypeError(`incentive locks: not a kind: ${kind}`)
}

/** Every plan of the organisation, ended ones too. Paginated; throws on a failed read. */
async function orgPlans(db, orgId) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('incentive_plans').select(PLAN_COLUMNS)
      .eq('organization_id', orgId).order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`incentive plans read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < PAGE) break
  }
  // The query's filter is the rule; this is the belt to its braces.
  return out.filter((p) => p.organization_id === orgId)
}

/**
 * Every plan of the organisation whose span (starts_on..ends_on) holds any day of the period, ended
 * plans included. A plan marked ended with no last day holds none (as incentive-inputs.js judges it).
 * @param {'month'|'quarter'} kind
 * @param {string} period 'YYYY-MM' or 'YYYY-Qn'
 */
export async function lockablePlans(db, orgId, kind, period) {
  return (await orgPlans(db, orgId)).filter((p) => planHoldsPeriod(p, kind, period))
}

/**
 * Whether a plan's span holds any day of the period (lockablePlans' rule, for callers that already
 * have the plans). A plan marked ended with no last day holds none.
 */
export function planHoldsPeriod(plan, kind, period) {
  const { from, to } = periodSpan(kind, period)
  if (plan.status === 'ended' && !plan.ends_on) return false
  return plan.starts_on <= to && (!plan.ends_on || plan.ends_on >= from)
}

/** Each studio of the plans and its zone. Throws on a failed read: a lock never guesses a clock. */
async function studioZones(db, plans, nowMs) {
  return getLocationZones(db, [...new Set(plans.flatMap((p) => p.location_ids || []))], { nowMs })
}

/** Whether `lastDay` has passed at every studio in `zones` (each on its own clock). */
export const endedEverywhere = (zones, lastDay, nowMs) => [...zones.values()].every((zone) => todayStrIn(zone, nowMs) > lastDay)

/** Rows of a results table for the given plans, paginated; throws on a failed read. */
async function readRows(db, table, columns, planIds, filter = (q) => q) {
  const out = []
  if (planIds.length === 0) return out
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter(db.from(table).select(columns).in('plan_id', planIds))
      .order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`${table} read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < PAGE) break
  }
  return out
}

/** The lock functions' own refusals, in the route's words; null for anything else (a fault). */
function rpcRefusal(error, kind) {
  const msg = String(error?.message || '')
  if (msg.includes('already locked')) return refuse(409, 'Already locked')
  if (msg.includes('figures changed')) return refuse(409, FIGURES_CHANGED)
  if (msg.includes('not locked')) return refuse(409, `That ${kind} is not locked`)
  if (msg.includes('no plans')) return refuse(422, `No plan covers that ${kind}`)
  if (msg.includes('a reason is required')) return refuse(422, REOPEN_REASON_NEEDED)
  return null
}

async function callLock(db, kind, period, rows, user, readAt) {
  const { data, error } = await db.rpc('lock_incentive_period', {
    p_kind: kind, p_period: period, p_rows: rows, p_by: user.id, p_read_at: readAt,
  })
  if (error) {
    const refusal = rpcRefusal(error, kind)
    if (refusal) return refusal
    throw new Error(`incentive ${kind} lock failed: ${error.message || error}`)
  }
  return { ok: true, count: Number(data) || 0 }
}

/**
 * Lock a month for every plan of the organisation that holds it and is not locked yet.
 * @param {{ user: { id: string }, orgId: string, month: string, nowMs?: number }} args month 'YYYY-MM'
 */
export async function lockMonth(db, { user, orgId, month, nowMs = Date.now() }) {
  const period = String(month).slice(0, 7)
  const first = `${period}-01`
  const plans = await lockablePlans(db, orgId, 'month', period)
  if (plans.length === 0) return refuse(422, 'No plan covers that month')
  const zones = await studioZones(db, plans, nowMs)
  if (!endedEverywhere(zones, monthEndDay(first), nowMs)) return refuse(422, 'That month has not ended yet')

  const results = await loadMonthResults(db, plans.map((p) => p.id))
  const lockedFor = (planId, m) => results.some((r) => r.plan_id === planId && String(r.month).slice(0, 10) === m && r.status === 'locked')
  const open = plans.filter((p) => !lockedFor(p.id, first))
  if (open.length === 0) return refuse(409, 'Already locked')

  // In order: the month before, where it is inside the plan's span, must be locked.
  const prev = previousMonth(first)
  if (open.some((p) => monthEndDay(prev) >= p.starts_on && !lockedFor(p.id, prev))) {
    return refuse(409, `Lock ${monthWords(prev)} first`)
  }

  // Read the figures again now, inside this request, so the lock stores what is entered at this moment;
  // the lock refuses if anything is entered after this read (p_read_at).
  const openIds = open.map((p) => p.id)
  const readAt = readTime()
  const [versions, inputs] = await Promise.all([loadVersions(db, openIds), loadInputs(db, openIds)])
  const snapshots = await Promise.all(open.map((plan) => monthSnapshot(db, plan, first, { versions, inputs, results, zones })))

  const missing = []
  const rows = []
  open.forEach((plan, i) => {
    const s = snapshots[i]
    for (const m of s.missing) missing.push({ plan_id: plan.id, ...m })
    if (s.missing.length > 0) return
    // Never store a null as a value: a snapshot with nothing missing but no tier or pay is refused.
    if (s.tierReached === null || s.tierReached === undefined) missing.push({ plan_id: plan.id, kind: 'tier', location_id: null })
    if (s.paidTier === null || s.paidTier === undefined || s.pay?.total === null || s.pay?.total === undefined) {
      missing.push({ plan_id: plan.id, kind: 'pay', location_id: null })
    }
    rows.push({
      plan_id: plan.id,
      figures: { figures: s.figures, kpis: s.kpis, tierReached: s.tierReached, paidTier: s.paidTier, lockedSupplement: s.lockedSupplement },
      tier: s.tierReached,
      pay: s.pay,
    })
  })
  if (missing.length > 0) return refuse(422, MISSING_FIGURES, { missing })
  return callLock(db, 'month', first, rows, user, readAt)
}

/**
 * A quarter scored as its lock scores it: churn and arrears from the locked months' stored figures
 * (storedMonthMeasures), attendance, trial conversion and events live, pinned to the quarter. Needs you
 * uses it to hold "Lock <quarter>" back while a figure is missing. Throws when the live measures read fails.
 * @param {{ quarter: string, monthRows: object[], versions: object[], inputs: object[], today: string, nowMs?: number }} args
 *   versions and inputs (RAW rows) may hold other plans' rows.
 */
export async function scoreQuarterFromMonths(db, plan, { quarter, monthRows, versions, inputs, today, nowMs = Date.now() }) {
  const live = await loadPlanMeasures(db, plan, { quarter, nowMs })
  const measures = withStoredMonths(live, storedMonthMeasures(plan, monthRows, quarter))
  return scoreQuarter(db, plan, versions.filter((v) => v.plan_id === plan.id),
    latestInputs(inputs.filter((r) => r.plan_id === plan.id)), quarter, { today, measures })
}

/**
 * Lock a quarter for every plan of the organisation that holds it and is not locked yet. Its churn
 * and arrears come from the three locked months' stored figures (entered counts included);
 * attendance, trial conversion and events are read live, pinned to the quarter.
 * @param {{ user: { id: string }, orgId: string, quarter: string, nowMs?: number }} args quarter 'YYYY-Qn'
 */
export async function lockQuarter(db, { user, orgId, quarter, nowMs = Date.now() }) {
  const plans = await lockablePlans(db, orgId, 'quarter', quarter)
  if (plans.length === 0) return refuse(422, 'No plan covers that quarter')
  const bounds = quarterBounds(quarter)
  const zones = await studioZones(db, plans, nowMs)
  if (!endedEverywhere(zones, bounds.to, nowMs)) return refuse(422, 'That quarter has not ended yet')

  const planIds = plans.map((p) => p.id)
  const quarterRows = await readRows(db, 'incentive_quarter_results', 'plan_id, quarter, status', planIds, (q) => q.eq('quarter', quarter))
  const open = plans.filter((p) => !quarterRows.some((r) => r.plan_id === p.id && r.status === 'locked'))
  if (open.length === 0) return refuse(409, 'Already locked')

  const openIds = open.map((p) => p.id)
  const monthRows = await readRows(db, 'incentive_month_results', 'plan_id, month, status, figures', openIds,
    (q) => q.in('month', bounds.months))
  const unlocked = open.flatMap((plan) => storedMonthMeasures(plan, monthRows, quarter).unlocked).sort()
  if (unlocked.length > 0) return refuse(409, `Lock ${monthWords(unlocked[0])} first`)

  // Read the entered figures again now, inside this request (and refuse at the lock if any arrive later).
  const readAt = readTime()
  const [versions, inputs] = await Promise.all([loadVersions(db, openIds), loadInputs(db, openIds)])
  const missing = []
  const unread = []
  const rows = []
  for (const plan of open) {
    const scored = await scoreQuarterFromMonths(db, plan, {
      quarter, monthRows, versions, inputs, today: todayStrIn(zones.get(plan.location_ids[0]), nowMs), nowMs,
    })
    const lacking = quarterMissing(scored, plan.location_ids)
    // A read that failed is not a figure to enter: it is tried again.
    for (const m of lacking) (m.kind === 'read' ? unread : missing).push({ plan_id: plan.id, ...m })
    if (lacking.length === 0) rows.push({ plan_id: plan.id, figures: quarterLockFigures(scored), total: scored.quarter_total })
  }
  if (unread.length > 0) return refuse(503, `Could not read ${String(unread[0].measure).split(':')[0]} — try again`)
  if (missing.length > 0) return refuse(422, MISSING_FIGURES, { missing })
  return callLock(db, 'quarter', quarter, rows, user, readAt)
}

/**
 * Reopen the organisation's latest locked month or quarter, with a reason, for every plan locked in it.
 * @param {{ user: { id: string }, orgId: string, kind: 'month'|'quarter', period: string, reason?: string }} args
 */
export async function reopenPeriod(db, { user, orgId, kind, period, reason }) {
  if (typeof reason !== 'string' || reason.trim() === '') return refuse(422, REOPEN_REASON_NEEDED)
  periodSpan(kind, period)
  const planIds = (await orgPlans(db, orgId)).map((p) => p.id)
  const locked = (q) => q.eq('status', 'locked')
  const quarters = await readRows(db, 'incentive_quarter_results', 'plan_id, quarter', planIds, locked)

  let key
  let rows
  if (kind === 'month') {
    key = `${period}-01`
    // A month inside a locked quarter waits for the quarter.
    const q = quarterKey(key)
    if (quarters.some((r) => r.quarter === q)) return refuse(409, `Reopen ${quarterWords(q)} first`)
    const months = await readRows(db, 'incentive_month_results', 'plan_id, month', planIds, locked)
    rows = months.filter((r) => String(r.month).slice(0, 10) === key)
    if (rows.length === 0) return refuse(409, 'That month is not locked')
    const latest = months.map((r) => String(r.month).slice(0, 10)).sort().at(-1)
    if (latest > key) return refuse(409, `Reopen ${monthWords(latest)} first`)
  } else {
    key = period
    rows = quarters.filter((r) => r.quarter === key)
    if (rows.length === 0) return refuse(409, 'That quarter is not locked')
    const latest = quarters.map((r) => r.quarter).sort().at(-1)
    if (latest > key) return refuse(409, `Reopen ${quarterWords(latest)} first`)
  }

  const { data, error } = await db.rpc('reopen_incentive_period', {
    p_kind: kind, p_period: key, p_plan_ids: [...new Set(rows.map((r) => r.plan_id))], p_reason: reason.trim(), p_by: user.id,
  })
  if (error) {
    const refusal = rpcRefusal(error, kind)
    if (refusal) return refusal
    throw new Error(`incentive ${kind} reopen failed: ${error.message || error}`)
  }
  return { ok: true, count: Number(data) || 0 }
}
