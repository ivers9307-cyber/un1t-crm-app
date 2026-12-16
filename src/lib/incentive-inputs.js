// INCPLAN.2 — the figures the CRM cannot measure, typed in by an organisation admin: coaching and
// communication sign-offs, cleanliness scores, cost control, event costs, the profit gate, the
// debt figures and the base rise. incentive_inputs is append-only: a correction is a new row, the
// latest row per (plan, kind, studio, period) wins, and nothing here updates or deletes one. It is
// not audited (mig 917's header): every row carries entered_by and entered_at. A base rise or a debt
// milestone entered by mistake is withdrawn by a new row, `{ withdrawn: true }` with a reason.
//
// INCPLAN.3 — a locked month or quarter changes only by reopening it: an entry is refused when its
// period is locked, and a base rise or debt figure when it would change a locked month's pay
// ('Reopen {Month YYYY} first').
//
// Some figures belong to a studio or the organisation rather than to one plan (SHARED_KINDS): one
// entry writes the same row to every plan of the plan's own organisation that scores it for that
// period. A figure is judged by the terms in force on its quarter's first day (termsDayForPeriod),
// as scoring reads it; an ended plan still takes the figures of periods inside its span.
import { checkedWrite } from '@/lib/checked-write'
import { planState, termsDayForPeriod } from '@/lib/incentive-periods'
import { loadVersions, currentVersion, loadMonthResults } from '@/lib/incentive-plan-view'
import { monthEndDay } from '@/lib/incentive-members'
import { isCountedEvent } from '@/lib/incentive-events'
import { debtMilestones } from '@shared/incentive-scoring'
import { milestoneDueMonth } from '@shared/incentive-pay'
import {
  inputKey, rowInputKey, REASON_NEEDED, MONTH_FIGURE_REASON_NEEDED, SHARED_KINDS, WITHDRAWABLE_KINDS, isWithdrawn,
  WITHDRAW_REASON_NEEDED, reopenFirst,
} from '@/lib/incentive-input-keys'
import { getLocationZone, todayStrIn, dayStrIn } from '@/lib/location-time'

const PAGE = 1000
const INPUT_COLUMNS = 'id, plan_id, kind, location_id, period, value, reason, entered_by, entered_at'
const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'

/**
 * Each kind: its period shape, how its studio is decided, and what it feeds.
 *   studio 'kpi'   — required when the plan's KPI is per_studio_half, null when it is combined;
 *   studio 'event' — the event's own studio;
 *   studio 'none'  — always null;
 *   studio 'required' — always one of the plan's studios.
 *   feeds          — the KPI key it scores, or 'gate' / 'debt' / 'base' / 'month' (the month's own
 *                    figures: a month_figure stands in for a raw month-end count the member record
 *                    could not give, value { measure: 'qualifying'|'active'|'behind'|'cancellations'|
 *                    'start_active', value: whole number }, always with a reason).
 */
export const INPUT_KINDS = {
  coaching: { period: 'quarter', studio: 'kpi', feeds: 'coaching' },
  communication: { period: 'month', studio: 'kpi', feeds: 'communication' },
  cleanliness: { period: 'month', studio: 'kpi', feeds: 'cleanliness' },
  cost_control: { period: 'quarter', studio: 'kpi', feeds: 'cost_control' },
  event_cost: { period: 'event', studio: 'event', feeds: 'events' },
  profit_gate: { period: 'quarter', studio: 'none', feeds: 'gate' },
  debt_opening: { period: 'plan', studio: 'none', feeds: 'debt' },
  debt_balance: { period: 'day', studio: 'none', feeds: 'debt' },
  debt_milestone: { period: 'milestone', studio: 'none', feeds: 'debt' },
  base_rise: { period: 'plan', studio: 'none', feeds: 'base' },
  month_figure: { period: 'month', studio: 'required', feeds: 'month' },
}

/**
 * The KPI each raw month_figure count makes up (null: qualifying, which feeds the tiers on every plan).
 * Arrears is behind over active at month end; churn is cancellations over the active count the day
 * before the month.
 */
export const MONTH_FIGURE_FEEDS = { qualifying: null, active: 'arrears', behind: 'arrears', cancellations: 'churn', start_active: 'churn' }

// The key latestInputs uses, and the kinds one entry writes to every plan of the organisation that
// scores them, live in incentive-input-keys.js (the plan page's forms share them).
export { inputKey, rowInputKey, SHARED_KINDS, isWithdrawn }

const newer = (a, b) => {
  const ta = Date.parse(a.entered_at)
  const tb = Date.parse(b.entered_at)
  if (ta !== tb) return ta > tb
  return String(a.id) > String(b.id)
}

/**
 * The latest row per key (rowInputKey: a month_figure per measure), for the rows of ONE plan. Newest
 * entered_at wins; on a tie, the larger id.
 * @returns {Map<string, object>}
 */
export function latestInputs(rows) {
  const out = new Map()
  for (const row of rows || []) {
    const key = rowInputKey(row)
    const held = out.get(key)
    if (!held || newer(row, held)) out.set(key, row)
  }
  return out
}

/**
 * The debt milestone entries that count as confirmations, from a plan's RAW rows: for each milestone,
 * only the confirmations entered after its latest withdrawal (a withdrawal itself never counts). A
 * milestone is paid from its earliest confirmation, so without this a confirmation from before a
 * withdrawal would still pay; with it, a milestone withdrawn and confirmed again is due the month after
 * the new confirmation.
 */
export function liveMilestoneRows(rows) {
  const ticks = (rows || []).filter((r) => r.kind === 'debt_milestone')
  const lastWithdrawal = new Map()
  for (const r of ticks) {
    if (!isWithdrawn(r)) continue
    const held = lastWithdrawal.get(r.period)
    if (!held || newer(r, held)) lastWithdrawal.set(r.period, r)
  }
  return ticks.filter((r) => {
    if (isWithdrawn(r)) return false
    const w = lastWithdrawal.get(r.period)
    return !w || newer(r, w)
  })
}

/**
 * What a viewer reads of a plan's inputs. A full viewer (an organisation admin, or an owner of
 * every studio the plan covers) gets the rows as stored. Anyone else (the holder reading their own
 * plan) never sees the business's profit figures or who entered a figure and why: a profit_gate row
 * is reduced to { passed: result >= minimum }, an event_cost row is dropped (with the margin on the
 * page, a cost gives away the event's sales), and entered_by and reason are dropped from every row.
 */
export function redactInputsForViewer(rows, { full }) {
  if (full) return rows
  return (rows || []).filter((row) => row.kind !== 'event_cost').map(({ entered_by: _by, reason: _why, ...row }) => {
    if (row.kind !== 'profit_gate') return row
    const { minimum, result } = row.value || {}
    const known = typeof minimum === 'number' && typeof result === 'number'
    return { ...row, value: { passed: known ? result >= minimum : null } }
  })
}

/** Every input row of the given plans. Paginated; throws on a failed read. */
export async function loadInputs(db, planIds) {
  const out = []
  if (!planIds || planIds.length === 0) return out
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('incentive_inputs')
      .select(INPUT_COLUMNS).in('plan_id', planIds).order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`incentive inputs read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < PAGE) break
  }
  return out
}

const pad = (n) => String(n).padStart(2, '0')
const QUARTER = /^(\d{4})-Q([1-4])$/
const MONTH = /^(\d{4})-(\d{2})$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** The first and last day of a month, quarter or day period; null for any other period. */
function periodBounds(period) {
  let m = QUARTER.exec(period)
  if (m) {
    const first = (Number(m[2]) - 1) * 3 + 1
    return { from: `${m[1]}-${pad(first)}-01`, to: monthEndDay(`${m[1]}-${pad(first + 2)}-01`) }
  }
  m = MONTH.exec(period)
  if (m) return { from: `${period}-01`, to: monthEndDay(`${period}-01`) }
  if (DAY.test(period)) return { from: period, to: period }
  return null
}

/** The months ('YYYY-MM-01') a period touches; [] for `plan`, `m<n>` and `event:…`. */
export function periodMonths(period) {
  const m = QUARTER.exec(period)
  if (m) {
    const first = (Number(m[2]) - 1) * 3 + 1
    return [0, 1, 2].map((i) => `${m[1]}-${pad(first + i)}-01`)
  }
  if (MONTH.test(period)) return [`${period}-01`]
  if (DAY.test(period)) return [`${period.slice(0, 7)}-01`]
  return []
}

/** Whether [from, to] overlaps the plan's span. */
const inSpan = (plan, from, to) => to >= plan.starts_on && (!plan.ends_on || from <= plan.ends_on)

const termsOn = (versions, planId, day) => currentVersion(versions.filter((v) => v.plan_id === planId), day)?.terms || null

/** Whether the terms score this kind at all, and the KPI it feeds (null for gate, debt and base). */
function scores(terms, spec) {
  if (!terms) return { ok: false, kpi: null }
  if (spec.feeds === 'gate') return { ok: true, kpi: null }
  if (spec.feeds === 'debt') return { ok: !!terms.debt, kpi: null }
  if (spec.feeds === 'base') return { ok: !!terms.base_rise, kpi: null }
  if (spec.feeds === 'month') return { ok: true, kpi: null }
  const kpi = (terms.kpis || []).find((k) => k.key === spec.feeds) || null
  return { ok: !!kpi, kpi }
}

async function readEvent(db, plan, period) {
  const id = period.startsWith('event:') ? period.slice(6) : null
  if (!id) return null
  const { data, error } = await db.from('race_events')
    .select('id, location_id, race_date, host_id, status')
    .eq('id', id).in('location_id', plan.location_ids).maybeSingle()
  if (error) throw new Error(`race event read failed: ${error.message || error}`)
  return data || null
}

/** Every plan of the organisation, ended ones too (an ended plan still takes its in-span periods). */
async function orgPlans(db, organizationId) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('incentive_plans')
      .select(PLAN_COLUMNS).eq('organization_id', organizationId)
      .order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`incentive plans read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < PAGE) break
  }
  return out
}

/** Rows already stored for this kind and period on any of the plans. Paginated; throws on failure. */
async function existingRows(db, planIds, kind, period) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('incentive_inputs')
      .select('id, plan_id, location_id').in('plan_id', planIds).eq('kind', kind).eq('period', period)
      .order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`incentive inputs read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < PAGE) break
  }
  return out
}

const sameStudios = (a, b) => a.length === b.length && a.every((loc) => b.includes(loc))

/**
 * The plans a shared figure is written to: every plan of the posted plan's own organisation whose
 * span reaches the period (an ended or lapsed plan too, for a period inside its span; one marked
 * ended with no last day never), whose terms in force on `refDay` score the kind, and which covers
 * the studio when one is given (with the KPI per studio there). A combined figure with no studio
 * goes only to plans over the same studios, since it is a figure for that set of studios. The
 * profit gate goes to every one. The posted plan is always first.
 */
async function sharedTargets(db, plan, spec, { kind, locationId, refDay, from, to }) {
  const candidates = (await orgPlans(db, plan.organization_id)).filter((p) => p.id !== plan.id)
  if (candidates.length === 0) return [plan]
  const versions = await loadVersions(db, candidates.map((p) => p.id))
  const others = candidates.filter((p) => {
    if (p.organization_id !== plan.organization_id) return false
    if (p.status === 'ended' && !p.ends_on) return false
    if (!inSpan(p, from, to)) return false
    const { ok, kpi } = scores(termsOn(versions, p.id, refDay), spec)
    if (!ok) return false
    if (kind === 'profit_gate') return true
    if (locationId) {
      if (!(p.location_ids || []).includes(locationId)) return false
      return kind === 'event_cost' || kpi.scope === 'per_studio_half'
    }
    return kpi.scope === 'combined' && sameStudios(p.location_ids || [], plan.location_ids || [])
  })
  return [plan, ...others]
}

/** The calendar quarter a day falls in, 'YYYY-Qn'. */
const quarterOfDay = (day) => `${String(day).slice(0, 4)}-Q${Math.floor((Number(String(day).slice(5, 7)) - 1) / 3) + 1}`

/** The plans (of those given) on which the quarter is locked. Paginated; throws on a failed read. */
async function quarterLockedPlans(db, planIds, quarter) {
  const out = new Set()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('incentive_quarter_results')
      .select('id, plan_id').in('plan_id', planIds).eq('quarter', quarter).eq('status', 'locked')
      .order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`incentive quarter results read failed: ${error.message || error}`)
    for (const r of data || []) out.add(r.plan_id)
    if ((data || []).length < PAGE) return out
  }
}

const firstOf = (day) => `${String(day).slice(0, 7)}-01`
const nextMonth = (first) => {
  const y = Number(first.slice(0, 4))
  const m = Number(first.slice(5, 7))
  return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`
}
/** The month a base rise delivered on `day` is first paid in: the month after. */
const riseStarts = (day) => nextMonth(firstOf(day))

/** The day each counted confirmation of milestone `period` was made (the plan's studio day), earliest first. */
const confirmationDays = (rows, period, zone) => liveMilestoneRows(rows)
  .filter((r) => r.period === period)
  .map((r) => r.confirmed_on ?? dayStrIn(new Date(r.entered_at), zone))
  .sort()

/** The month a milestone falls due in: the month after its earliest counted confirmation; null when none. */
const milestoneDue = (rows, period, zone) => {
  const days = confirmationDays(rows, period, zone)
  return days.length > 0 ? milestoneDueMonth(days[0]) : null
}

/**
 * The earliest locked month whose pay the entry would change, or null. Judges only the plan's own
 * figures that set a month's pay (the base rise and the debt figures); the period locks are judged
 * before. `rows` are the plan's RAW input rows; `locked` its locked months ('YYYY-MM-01'); `zone` the
 * plan's zone, which dates a milestone's confirmation (as the month snapshot does).
 */
function payLockedMonth({ body, rows, locked, terms, today, zone, withdrawal }) {
  const earliestLocked = (months) => months.filter((m) => m && locked.has(m)).sort()[0] ?? null
  const latest = latestInputs(rows)

  if (body.kind === 'base_rise') {
    const held = latest.get(inputKey('base_rise', null, 'plan'))
    const before = held && !isWithdrawn(held) && typeof held.value?.delivered_on === 'string' ? riseStarts(held.value.delivered_on) : null
    const after = withdrawal ? null : riseStarts(body.value.delivered_on)
    // The months whose base changes: from the earlier start up to (not including) the later one, or
    // from it on when the rise is withdrawn or new. The month the new rise starts in is judged too.
    const lo = [before, after].filter(Boolean).sort()[0] ?? null
    const hi = before && after ? (before > after ? before : after) : null
    const changed = lo ? [...locked].filter((m) => m >= lo && (hi === null || m < hi)) : []
    return earliestLocked([after, ...changed])
  }

  if (body.kind === 'debt_milestone') {
    // Its due month before and after this entry. A fresh tick is confirmed today (the plan's studio
    // day); a re-tick of a confirmed milestone moves nothing (the earliest confirmation counts); a
    // withdrawal takes it out of the month it was due in.
    const before = milestoneDue(rows, body.period, zone)
    const after = milestoneDue([...rows, {
      id: '~', kind: 'debt_milestone', period: body.period, value: body.value, entered_at: new Date().toISOString(), confirmed_on: today,
    }], body.period, zone)
    return before === after ? null : earliestLocked([before, after])
  }

  if (body.kind === 'debt_balance' || body.kind === 'debt_opening') {
    // A debt figure that makes a milestone reached or not reached, where that milestone is confirmed
    // and paid in a locked month.
    const reachedWith = (map) => {
      const list = [...map.values()]
      const opening = list.find((r) => r.kind === 'debt_opening')?.value?.amount
      const balances = list.filter((r) => r.kind === 'debt_balance').map((r) => r.value?.amount)
      return new Set(debtMilestones(terms, { opening, balances }).reached)
    }
    const next = new Map(latest)
    next.set(inputKey(body.kind, null, body.period), { kind: body.kind, period: body.period, value: body.value })
    const before = reachedWith(latest)
    const after = reachedWith(next)
    const moved = [...new Set([...before, ...after])].filter((n) => before.has(n) !== after.has(n))
    return earliestLocked(moved.map((n) => milestoneDue(rows, `m${n}`, zone)))
  }
  return null
}

const refuse = (status, error) => ({ status, error })
/** writeInput's 422 for a withdrawal of a base rise or milestone that does not count now. */
export const NOTHING_TO_WITHDRAW = 'There is nothing to withdraw'
/** The period shapes an ended plan still takes, for a period inside its span. */
const DATED_PERIODS = new Set(['month', 'quarter', 'event'])

/**
 * Store one hand-entered figure, under the rules in the build plan (Task 5), in order. A shared kind
 * writes one row per target plan, in ONE insert. Throws when a read or the insert fails, so the
 * route answers 500 and never a 201 for a row that was not stored.
 * @param {object} db service-role client
 * @param {{ user: { id: string }, plan: object, body: object, today: string }} args
 *   body is incentiveInputSchema's output; today is the plan's studio day (planToday)
 * @returns {Promise<{ status: number, error?: string, data?: object[] }>}
 */
export async function writeInput(db, { user, plan, body, today }) {
  const spec = INPUT_KINDS[body.kind]
  if (!spec) return refuse(400, 'Unknown kind of figure')
  const ended = planState(plan, today) === 'ended'
  // An ended plan takes nothing but a month's, a quarter's or an event's figure (its last period's
  // figures fall due only after its last day); the period is checked against its span below.
  if (ended && !DATED_PERIODS.has(spec.period)) return refuse(409, 'That plan has ended')

  // A base rise or a debt milestone entered by mistake is withdrawn: { withdrawn: true }, with a reason.
  const withdrawal = WITHDRAWABLE_KINDS.includes(body.kind) && isWithdrawn(body)
  const locationId = body.location_id ?? null
  const event = spec.period === 'event' ? await readEvent(db, plan, body.period) : null
  const bounds = periodBounds(body.period)
  // A period that starts after the last day of an ended plan (or any period of one ended with no last
  // day) is refused as ended, not as outside the plan.
  if (ended) {
    const starts = bounds?.from ?? event?.race_date ?? null
    if (!plan.ends_on || !starts || starts > plan.ends_on) return refuse(409, 'That plan has ended')
  }
  // The day whose terms judge the figure: the first day of its quarter, as scoring reads it
  // (termsDayForPeriod); a debt figure or the base rise, today.
  const refDay = termsDayForPeriod(body.period, event?.race_date ?? null) ?? today

  // The terms in force for the period must score what this figure feeds.
  const versions = await loadVersions(db, [plan.id])
  const { ok: scored, kpi } = scores(termsOn(versions, plan.id, refDay), spec)
  if (!scored) return refuse(422, 'This plan does not score that')

  // The studio rule, then the studio must be one of the plan's.
  const needsStudio = spec.studio === 'event' || spec.studio === 'required' || (spec.studio === 'kpi' && kpi.scope === 'per_studio_half')
  if (needsStudio && !locationId) return refuse(400, 'Choose the studio this figure is for')
  if (!needsStudio && locationId) return refuse(400, 'This figure is not for one studio')
  if (locationId && !(plan.location_ids || []).includes(locationId)) return refuse(400, 'That studio is not on this plan')

  // The period must lie in the plan's span and, for a month or quarter, have ended.
  if (spec.period === 'month' || spec.period === 'quarter') {
    if (!inSpan(plan, bounds.from, bounds.to)) return refuse(422, 'That period is outside the plan')
    if (bounds.to >= today) return refuse(422, 'That period has not ended yet')
    // A month's own figure is for one studio: the month must have ended on that studio's own clock too.
    if (body.kind === 'month_figure') {
      const studioToday = todayStrIn(await getLocationZone(db, locationId))
      if (bounds.to >= studioToday) return refuse(422, 'That period has not ended yet')
    }
  } else if (spec.period === 'day') {
    if (body.period > today) return refuse(422, 'That day has not come yet')
    if (!inSpan(plan, body.period, body.period)) return refuse(422, 'That day is outside the plan')
  } else if (body.kind === 'base_rise' && !withdrawal) {
    const day = body.value.delivered_on
    if (day > today) return refuse(422, 'That day has not come yet')
    if (!inSpan(plan, day, day)) return refuse(422, 'That day is outside the plan')
  }

  // The plans the row goes to: this one, or every plan of the organisation scoring a shared kind.
  const span = bounds ?? (event?.race_date ? { from: event.race_date, to: event.race_date } : { from: today, to: today })
  let targets = SHARED_KINDS.includes(body.kind)
    ? await sharedTargets(db, plan, spec, { kind: body.kind, locationId, refDay, ...span })
    : [plan]

  // A figure is locked by what it is scored in. A quarterly figure (coaching, cost control, the profit
  // gate) and an event cost (events feed the quarter score only) wait for the QUARTER lock: the
  // quarter locks after its three months, so a month lock must not shut them out. Every other figure
  // is locked by any month its period touches. Judged on every plan the row goes to.
  const quarter = spec.period === 'quarter' ? body.period
    : body.kind === 'event_cost' && event?.race_date ? quarterOfDay(event.race_date) : null
  const lockWords = quarter ? 'That quarter is locked' : 'That month is locked'
  let lockedPlans = new Set()
  if (quarter) {
    lockedPlans = await quarterLockedPlans(db, targets.map((p) => p.id), quarter)
  } else {
    const months = new Set(periodMonths(body.period))
    if (months.size > 0) {
      const results = await loadMonthResults(db, targets.map((p) => p.id))
      for (const r of results) if (r.status === 'locked' && months.has(String(r.month).slice(0, 10))) lockedPlans.add(r.plan_id)
    }
  }
  if (lockedPlans.size > 0) {
    // A shared figure skips a plan that has ENDED with the period locked: its locked result stands, and
    // the figure saves to the others. A live plan with the period locked still refuses the whole entry,
    // and so does a figure left with no plan to go to.
    if (!SHARED_KINDS.includes(body.kind)) return refuse(422, lockWords)
    if (targets.some((p) => lockedPlans.has(p.id) && planState(p, today) !== 'ended')) return refuse(422, lockWords)
    targets = targets.filter((p) => !lockedPlans.has(p.id))
    if (targets.length === 0) return refuse(422, lockWords)
  }
  const targetIds = targets.map((p) => p.id)

  // A month's own figure stands in for one the record could not give: it always says why.
  if (body.kind === 'month_figure') {
    if (!body.reason) return refuse(422, MONTH_FIGURE_REASON_NEEDED)
    // Qualifying feeds the tiers; the other counts only the KPI they make up (MONTH_FIGURE_FEEDS).
    const needs = MONTH_FIGURE_FEEDS[body.value.measure]
    if (needs && !(termsOn(versions, plan.id, refDay)?.kpis || []).some((k) => k.key === needs)) {
      return refuse(422, 'This plan does not score that')
    }
  }

  // A withdrawal always says why.
  if (withdrawal && !body.reason) return refuse(422, WITHDRAW_REASON_NEEDED)

  // A figure that replaces one already entered needs a reason.
  if (!body.reason) {
    const held = await existingRows(db, targetIds, body.kind, body.period)
    if (held.some((r) => (r.location_id ?? null) === locationId)) return refuse(422, REASON_NEEDED)
  }

  if (body.kind === 'event_cost') {
    if (!isCountedEvent(event) || event.location_id !== locationId) {
      return refuse(422, 'That is not a UN1T event at a studio of this plan')
    }
    if (!event.race_date || !inSpan(plan, event.race_date, event.race_date)) return refuse(422, 'That event is outside the plan')
  }

  // The figures that set a month's pay (the base rise and the debt figures, never shared) are judged
  // on the plan's own raw rows.
  const paySetting = ['base_rise', 'debt_milestone', 'debt_balance', 'debt_opening'].includes(body.kind)
  const planRows = paySetting ? await loadInputs(db, [plan.id]) : null
  const terms = termsOn(versions, plan.id, refDay)

  if (body.kind === 'debt_milestone') {
    const n = Number(body.period.slice(1))
    if (!Number.isInteger(n) || n < 1 || n > terms.debt.milestones) return refuse(422, 'This plan has no such milestone')
    if (!withdrawal) {
      const latest = [...latestInputs(planRows).values()]
      const opening = latest.find((r) => r.kind === 'debt_opening')?.value?.amount
      const balances = latest.filter((r) => r.kind === 'debt_balance').map((r) => r.value?.amount)
      if (!debtMilestones(terms, { opening, balances }).reached.includes(n)) {
        return refuse(422, 'The entered balances have not reached that milestone')
      }
    }
  }

  if (withdrawal) {
    // Only an entry that counts now can be withdrawn: a delivered rise, a milestone confirmed since its
    // last withdrawal.
    const held = body.kind === 'base_rise'
      ? latestInputs(planRows).get(inputKey('base_rise', null, 'plan'))
      : liveMilestoneRows(planRows).find((r) => r.period === body.period)
    if (!held || isWithdrawn(held)) return refuse(422, NOTHING_TO_WITHDRAW)
  }

  // An entry that would change the pay of a locked month waits for that month to be reopened.
  if (paySetting) {
    const locked = new Set((await loadMonthResults(db, [plan.id]))
      .filter((r) => r.plan_id === plan.id && r.status === 'locked').map((r) => String(r.month).slice(0, 10)))
    if (locked.size > 0) {
      const zone = body.kind === 'base_rise' ? null : await getLocationZone(db, plan.location_ids?.[0])
      const month = payLockedMonth({ body, rows: planRows, locked, terms, today, zone, withdrawal })
      if (month) return refuse(422, reopenFirst(month))
    }
  }

  const rows = targets.map((p) => ({
    plan_id: p.id,
    kind: body.kind,
    location_id: locationId,
    period: body.period,
    value: body.value,
    reason: body.reason ?? null,
    entered_by: user.id,
  }))
  const written = await checkedWrite('incentive-inputs', () => db.from('incentive_inputs').insert(rows).select(INPUT_COLUMNS), {
    message: 'incentive input insert failed', expectRows: rows.length, meta: { plan_id: plan.id, kind: body.kind },
  })
  if (!written.ok) throw new Error('incentive input insert failed')
  return { status: 201, data: written.data }
}
