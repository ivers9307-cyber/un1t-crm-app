// INCPLAN.2 — "Needs you": the admin's to-do list of figures that are due and not yet entered.
// Pure rules in needsYouItems; loadNeedsYou does the reads. Reads only.
//
// A figure is due when its period is over (a month, a quarter, an event's day) and it is in the
// terms in force on its quarter's first day (termsDayForPeriod, as scoring reads it), inside the
// plan's span. An ended plan keeps the items of periods inside its span: its last month's and
// quarter's figures fall due only after its last day. Every item is one writeInput would
// accept: the studio rule is the route's (a per-studio KPI takes one item per studio, a combined
// one has no studio), and the keys are built with inputKey so an entered figure removes its item.
// Labels name the KPI, studio and period in words and never carry a figure.
//
// INCPLAN.3 — and the locks: once per organisation, the one month (and the one quarter) that can lock
// next (lockItems), and for that month every month-end count its snapshot still misses (month_figure),
// worked out with monthSnapshot and never stored.
import { INPUT_KINDS, SHARED_KINDS, latestInputs, loadInputs } from '@/lib/incentive-inputs'
import { inputKey } from '@/lib/incentive-input-keys'
import { isCountedEvent } from '@/lib/incentive-events'
import { planQuarters, quarterBounds, quarterKey, spanMonths, loadQuarterResults, quarterMissing } from '@/lib/incentive-quarters'
import { currentVersion, loadVersions, loadMonthResults, planToday } from '@/lib/incentive-plan-view'
import { planHoldsPeriod, endedEverywhere, scoreQuarterFromMonths, orgPlans } from '@/lib/incentive-locks'
import { monthSnapshot } from '@/lib/incentive-month-snapshot'
import { getLocationZones, todayStrIn } from '@/lib/location-time'
import { canManagePlans, visiblePlansQuery } from '@/lib/incentive-access'
import { planState, termsDayForPeriod, periodInSpan } from '@/lib/incentive-periods'
import { monthEndDay } from '@/lib/incentive-members'
import { kpiLabel } from '@/components/incentives/format'
import { logError } from '@/lib/log'

const PAGE = 1000
const DAY_MS = 86_400_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (n) => String(n).padStart(2, '0')

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const monthWords = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const dayWords = (day) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`
const quarterWords = (key) => `${key.slice(5)} ${key.slice(0, 4)}`

const inSpan = periodInSpan

/** The first of each month of the plan's span whose last day is before `today`. */
function endedMonths(plan, today) {
  const out = []
  let y = Number(plan.starts_on.slice(0, 4))
  let m = Number(plan.starts_on.slice(5, 7))
  for (;;) {
    const first = `${y}-${pad(m)}-01`
    const last = monthEndDay(first)
    // Months run from the plan's first; the first one outside its span ends the list.
    if (last >= today || !inSpan(plan, first, last)) break
    out.push({ period: first.slice(0, 7), from: first, to: last })
    if (m === 12) { y += 1; m = 1 } else m += 1
  }
  return out
}

/** The quarters of the plan's span that have ended, as { period, from, to }. */
function endedQuarters(plan, today) {
  const out = []
  for (let year = Number(plan.starts_on.slice(0, 4)); year <= Number(today.slice(0, 4)); year++) {
    for (const q of planQuarters(plan, today, year)) {
      if (!q.closed) continue
      const { from, to } = quarterBounds(q.key)
      out.push({ period: q.key, from, to })
    }
  }
  return out
}

/**
 * The figures due and not entered for ONE plan.
 * @param {{ plan: object, versions: object[], inputs: Map<string, object>, today: string,
 *   eventsByLocation?: Record<string, object[]>, studioNames?: Record<string, string> }} args
 *   inputs is latestInputs() of the plan's rows; today is the plan's studio day (planToday);
 *   eventsByLocation holds race_events rows (id, name, race_date, host_id, status) per studio.
 * @returns {Array<{ plan_id: string, kind: string, location_id: string|null, period: string, label: string, due_since: string }>}
 */
export function needsYouItems({ plan, versions, inputs, today, eventsByLocation = {}, studioNames = {} }) {
  if (!plan || (plan.status === 'ended' && !plan.ends_on)) return []
  const ended = planState(plan, today) === 'ended'
  const mine = (versions || []).filter((v) => v.plan_id === plan.id)
  const termsOn = (day) => currentVersion(mine, day)?.terms || null
  const kpiOn = (day, key) => (termsOn(day)?.kpis || []).find((k) => k.key === key) || null
  const studio = (loc) => studioNames[loc] || 'a studio'
  const items = []

  const add = (kind, loc, period, parts, dueSince) => {
    if (inputs.has(inputKey(kind, loc, period))) return
    items.push({ plan_id: plan.id, kind, location_id: loc, period, label: parts.filter(Boolean).join(', '), due_since: dueSince })
  }
  // A KPI's figure: one per studio for a per-studio KPI, else one with no studio (writeInput's rule).
  const addKpi = (kind, key, { period, to }, words) => {
    const kpi = kpiOn(termsDayForPeriod(period), key)
    if (!kpi) return
    const dueSince = addDays(to, 1)
    if (kpi.scope === 'per_studio_half') {
      for (const loc of plan.location_ids || []) add(kind, loc, period, [kpiLabel(key), studio(loc), words], dueSince)
    } else {
      add(kind, null, period, [kpiLabel(key), words], dueSince)
    }
  }

  for (const m of endedMonths(plan, today)) {
    if (!inSpan(plan, m.from, m.to)) continue
    for (const kind of ['communication', 'cleanliness']) addKpi(kind, INPUT_KINDS[kind].feeds, m, monthWords(m.period))
  }
  for (const q of endedQuarters(plan, today)) {
    if (!inSpan(plan, q.from, q.to)) continue
    for (const kind of ['coaching', 'cost_control']) addKpi(kind, INPUT_KINDS[kind].feeds, q, quarterWords(q.period))
    if (termsOn(termsDayForPeriod(q.period))) add('profit_gate', null, q.period, ['Profit check', quarterWords(q.period)], addDays(q.to, 1))
  }

  for (const loc of plan.location_ids || []) {
    for (const e of eventsByLocation[loc] || []) {
      if (!isCountedEvent(e) || !e.race_date || e.race_date >= today) continue
      if (!inSpan(plan, e.race_date, e.race_date) || !kpiOn(termsDayForPeriod(`event:${e.id}`, e.race_date), 'events')) continue
      add('event_cost', loc, `event:${e.id}`, ['Event cost', e.name, studio(loc), dayWords(e.race_date)], addDays(e.race_date, 1))
    }
  }

  // writeInput takes no plan-wide figure for an ended plan.
  if (!ended && plan.starts_on <= today && termsOn(today)?.debt) {
    add('debt_opening', null, 'plan', ['Opening debt figure'], plan.starts_on)
  }

  return items.sort((a, b) => a.due_since.localeCompare(b.due_since) || a.label.localeCompare(b.label))
}

const nextMonthFirst = (first) => {
  const y = Number(first.slice(0, 4))
  const m = Number(first.slice(5, 7))
  return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`
}
const nextQuarter = (key) => {
  const y = Number(key.slice(0, 4))
  const q = Number(key.slice(6))
  return q === 4 ? `${y + 1}-Q1` : `${y}-Q${q + 1}`
}

/**
 * The month and the quarter of ONE organisation that lock next: the earliest period some plan whose
 * span holds it (planHoldsPeriod, the lock's own rule) has not locked. Periods lock in order, so the
 * earliest unlocked one is the only one whose predecessor is locked. It is listed only once it has
 * ended at every studio of those plans (endedEverywhere, as the lock judges it); a quarter only once
 * its months inside each open plan's span are locked too (the lock asks for them first).
 * @param {{ plans: object[], lockedMonths: Set<string>, lockedQuarters: Set<string>, zones: Map<string, string>, nowMs: number, today: string }} args
 *   lockedMonths holds `${plan_id}|YYYY-MM-01`, lockedQuarters `${plan_id}|YYYY-Qn`; today is the latest studio day.
 * @returns {{ month: { period: string, last: string, plans: object[] }|null, quarter: { period: string, last: string, plans: object[] }|null }}
 */
export function lockCandidates({ plans, lockedMonths, lockedQuarters, zones, nowMs, today }) {
  const out = { month: null, quarter: null }
  if (plans.length === 0) return out
  const zonesOf = (list) => new Map([...new Set(list.flatMap((p) => p.location_ids || []))].map((loc) => [loc, zones.get(loc)]))
  const start = plans.map((p) => p.starts_on).sort()[0]
  const currentFirst = `${today.slice(0, 7)}-01`
  for (let m = `${start.slice(0, 7)}-01`; m <= currentFirst; m = nextMonthFirst(m)) {
    const covering = plans.filter((p) => planHoldsPeriod(p, 'month', m.slice(0, 7)))
    const open = covering.filter((p) => !lockedMonths.has(`${p.id}|${m}`))
    if (open.length === 0) continue
    const last = monthEndDay(m)
    if (endedEverywhere(zonesOf(covering), last, nowMs)) out.month = { period: m.slice(0, 7), last, plans: open }
    break
  }
  for (let q = quarterKey(start); q <= quarterKey(today); q = nextQuarter(q)) {
    const covering = plans.filter((p) => planHoldsPeriod(p, 'quarter', q))
    const open = covering.filter((p) => !lockedQuarters.has(`${p.id}|${q}`))
    if (open.length === 0) continue
    const last = quarterBounds(q).to
    const monthsLocked = open.every((p) => spanMonths(p, q).every((m) => lockedMonths.has(`${p.id}|${m}`)))
    if (monthsLocked && endedEverywhere(zonesOf(covering), last, nowMs)) out.quarter = { period: q, last, plans: open }
    break
  }
  return out
}

/** The month-end counts a month_figure stands in for, in words. */
const MEASURE_WORDS = {
  qualifying: 'qualifying members',
  active: 'active members',
  behind: 'members behind on payment',
  cancellations: 'cancellations',
  start_active: 'members at the month\'s start',
}

/**
 * The lock items of one organisation, from lockCandidates and the next month's snapshots (one per
 * open plan, in the same order): each month-end count a snapshot misses (naming the plan's person),
 * and "Lock <month>" only when no snapshot misses anything and each has a tier and a pay to store
 * (what the lock asks). "Lock <quarter>" once its months are locked and nothing its lock scores is
 * missing (`quarterMissing`, one list per open plan, as quarterMissing() gives it); the figures to
 * enter for it are the quarter's own items (needsYouItems). A lock item names the first open plan,
 * whose page has the lock; it stands for every plan of the organisation.
 */
export function lockItems({ organizationId, candidates, snapshots = [], quarterMissing: qMissing = [], studioNames = {}, personNames = {} }) {
  const items = []
  const studio = (loc) => studioNames[loc] || 'a studio'
  const person = (plan) => personNames[plan.profile_id] || 'a plan'
  const { month, quarter } = candidates
  if (month) {
    const dueSince = addDays(month.last, 1)
    let ready = true
    month.plans.forEach((plan, i) => {
      const s = snapshots[i]
      if (!s) { ready = false; return }
      if (s.missing.length > 0 || s.tierReached === null || s.tierReached === undefined || s.pay?.total === null || s.pay?.total === undefined) ready = false
      for (const m of s.missing) {
        if (m.kind !== 'month_figure') continue
        items.push({
          plan_id: plan.id, kind: 'month_figure', location_id: m.location_id, period: month.period, measure: m.measure,
          label: `Month-end figure, ${person(plan)}, ${MEASURE_WORDS[m.measure] || m.measure}, ${studio(m.location_id)}, ${monthWords(month.period)}`,
          due_since: dueSince,
        })
      }
    })
    if (ready) {
      items.push({
        plan_id: month.plans[0].id, organization_id: organizationId, kind: 'lock_month', location_id: null, period: month.period,
        label: `Lock ${monthWords(month.period)}`, due_since: dueSince,
      })
    }
  }
  const quarterReady = quarter && quarter.plans.every((_, i) => Array.isArray(qMissing[i]) && qMissing[i].length === 0)
  if (quarterReady) {
    items.push({
      plan_id: quarter.plans[0].id, organization_id: organizationId, kind: 'lock_quarter', location_id: null, period: quarter.period,
      label: `Lock ${quarterWords(quarter.period)}`, due_since: addDays(quarter.last, 1),
    })
  }
  return items
}

/** Every counted-event candidate of the plan's studios up to yesterday. Paginated; throws on failure. */
async function readEvents(db, plan, today) {
  const to = plan.ends_on && plan.ends_on < addDays(today, -1) ? plan.ends_on : addDays(today, -1)
  const out = {}
  for (const loc of plan.location_ids || []) out[loc] = []
  if (!plan.location_ids?.length || to < plan.starts_on) return out
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('race_events')
      .select('id, location_id, name, race_date, host_id, status')
      .in('location_id', plan.location_ids).is('host_id', null).eq('status', 'published')
      .gte('race_date', plan.starts_on).lte('race_date', to)
      .order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`race events read failed: ${error.message || error}`)
    for (const e of data || []) (out[e.location_id] ||= []).push(e)
    if ((data || []).length < PAGE) break
  }
  return out
}

async function readPersonNames(db, ids) {
  const names = {}
  if (ids.length === 0) return names
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('profiles').select('id, full_name').in('id', ids).order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`plan holder names read failed: ${error.message || error}`)
    for (const p of data || []) names[p.id] = p.full_name
    if ((data || []).length < PAGE) break
  }
  return names
}

async function readStudioNames(db, ids) {
  const names = {}
  if (ids.length === 0) return names
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('locations').select('id, name').in('id', ids).order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`studio names read failed: ${error.message || error}`)
    for (const l of data || []) names[l.id] = l.name
    if ((data || []).length < PAGE) break
  }
  return names
}

/**
 * What needs the signed-in admin, across the plans they manage. Anyone else gets an empty list,
 * never a 403. THROWS when a read fails: the page then says it could not check, because a list
 * that silently dropped items would read "Nothing needs you" when something did.
 * A shared figure (cleanliness, event cost, profit gate) is listed once per studio and period.
 */
export async function loadNeedsYou(db, user) {
  if (!user) return []
  const plans = (await visiblePlansQuery(db, user)).filter((p) => canManagePlans(user, p.organization_id))
  if (plans.length === 0) return []
  const days = await Promise.all(plans.map((p) => planToday(db, p)))
  // An ended plan stays: its last periods' figures are due after its last day (needsYouItems).
  const live = plans.map((p, i) => ({ plan: p, today: days[i] })).filter((x) => !(x.plan.status === 'ended' && !x.plan.ends_on))
  if (live.length === 0) return []

  const ids = live.map((x) => x.plan.id)
  const [versions, rows, names, people] = await Promise.all([
    loadVersions(db, ids),
    loadInputs(db, ids),
    readStudioNames(db, [...new Set(live.flatMap((x) => x.plan.location_ids || []))]),
    readPersonNames(db, [...new Set(live.map((x) => x.plan.profile_id))]),
  ])
  const rowsByPlan = new Map(ids.map((id) => [id, []]))
  for (const r of rows) rowsByPlan.get(r.plan_id)?.push(r)

  const seen = new Set()
  const out = []
  out.push(...await loadLockItems(db, live, { versions, rows, names, people }))
  for (const { plan, today } of live) {
    const wantsEvents = versions.some((v) => v.plan_id === plan.id && (v.terms?.kpis || []).some((k) => k.key === 'events'))
    const eventsByLocation = wantsEvents ? await readEvents(db, plan, today) : {}
    const items = needsYouItems({
      plan, versions, inputs: latestInputs(rowsByPlan.get(plan.id)), today, eventsByLocation, studioNames: names,
    })
    for (const item of items) {
      if (SHARED_KINDS.includes(item.kind)) {
        // Plans one entry writes together (sharedTargets): the same organisation, and for a combined
        // figure with no studio (not the profit gate, which goes to every plan) the same studios.
        const set = item.location_id === null && item.kind !== 'profit_gate' ? [...(plan.location_ids || [])].sort().join(',') : ''
        const key = `${plan.organization_id}|${set}|${inputKey(item.kind, item.location_id, item.period)}`
        if (seen.has(key)) continue
        seen.add(key)
      }
      out.push(item)
    }
  }
  return out.sort((a, b) => a.due_since.localeCompare(b.due_since) || a.label.localeCompare(b.label))
}

/**
 * The lock items of every organisation the plans belong to. Reads the plans' stored months and
 * quarters and their studios' clocks once, and works out snapshots only for the one month per
 * organisation that can lock next (lockCandidates), never storing them. Throws when a read fails.
 */
async function loadLockItems(db, live, { versions, rows, names, people }) {
  const nowMs = Date.now()
  const plans = live.map((x) => x.plan)
  const ids = plans.map((p) => p.id)
  const [monthRows, quarterRows, zones] = await Promise.all([
    loadMonthResults(db, ids),
    loadQuarterResults(db, ids),
    getLocationZones(db, [...new Set(plans.flatMap((p) => p.location_ids || []))], { nowMs }),
  ])
  const lockedMonths = new Set(monthRows.filter((r) => r.status === 'locked').map((r) => `${r.plan_id}|${String(r.month).slice(0, 10)}`))
  const lockedQuarters = new Set(quarterRows.filter((r) => r.status === 'locked').map((r) => `${r.plan_id}|${r.quarter}`))
  const today = live.map((x) => x.today).sort().at(-1)
  const todayOf = new Map(live.map((x) => [x.plan.id, x.today]))
  const items = []
  for (const orgId of [...new Set(plans.map((p) => p.organization_id))].sort()) {
    const orgPlans = plans.filter((p) => p.organization_id === orgId)
    const candidates = lockCandidates({ plans: orgPlans, lockedMonths, lockedQuarters, zones, nowMs, today })
    const snapshots = candidates.month
      ? await Promise.all(candidates.month.plans.map((plan) => monthSnapshot(db, plan, `${candidates.month.period}-01`, {
        versions, inputs: rows, results: monthRows, zones,
      })))
      : []
    // The quarter scored as its lock will score it, only once its months are locked (lockCandidates).
    // A read that fails holds the lock back (the lock would refuse it too); it never fails the list.
    const quarterLacks = candidates.quarter
      ? await Promise.all(candidates.quarter.plans.map(async (plan) => {
        try {
          const scored = await scoreQuarterFromMonths(db, plan, {
            quarter: candidates.quarter.period, monthRows, versions, inputs: rows, today: todayOf.get(plan.id), nowMs,
          })
          return quarterMissing(scored, plan.location_ids)
        } catch (err) {
          logError('incentive-needs-you', 'quarter read failed', { err, plan_id: plan.id })
          return [{ kind: 'read', location_id: null }]
        }
      }))
      : []
    items.push(...lockItems({
      organizationId: orgId, candidates, snapshots, quarterMissing: quarterLacks, studioNames: names, personNames: people,
    }))
  }
  return items
}

/**
 * INCPLAN.3 — what the plan page's entry panel gives a form to, for ONE plan: the figures due and not
 * entered for this plan (needsYouItems, never folded with other plans: a shared figure such as the
 * profit check gets a form on every plan it goes to), and the month-end counts its snapshot misses
 * when this plan is open in the organisation's next lockable month (lockCandidates, as the lock judges
 * it). No quarter is scored and no lock item is listed: the lock panel has those. Organisation admins
 * only (canManagePlans); anyone else gets an empty list. Every read is scoped to the plan or its
 * organisation. Throws when a read fails, so the page says it could not check.
 */
export async function loadPlanOutstanding(db, user, plan, { nowMs = Date.now() } = {}) {
  if (!user || !plan || !canManagePlans(user, plan.organization_id)) return []
  if (plan.status === 'ended' && !plan.ends_on) return []
  const today = await planToday(db, plan)
  const [versions, rows, names, people] = await Promise.all([
    loadVersions(db, [plan.id]),
    loadInputs(db, [plan.id]),
    readStudioNames(db, plan.location_ids || []),
    readPersonNames(db, [plan.profile_id]),
  ])
  const wantsEvents = versions.some((v) => (v.terms?.kpis || []).some((k) => k.key === 'events'))
  const eventsByLocation = wantsEvents ? await readEvents(db, plan, today) : {}
  const items = needsYouItems({ plan, versions, inputs: latestInputs(rows), today, eventsByLocation, studioNames: names })

  // The org's next lockable month: the lock covers every plan of the organisation, so the candidate is
  // judged on all of them; a snapshot is taken only for this plan, and only when it is open in it.
  const plans = (await orgPlans(db, plan.organization_id)).filter((p) => !(p.status === 'ended' && !p.ends_on))
  const ids = plans.map((p) => p.id)
  const [monthRows, zones] = await Promise.all([
    loadMonthResults(db, ids),
    getLocationZones(db, [...new Set(plans.flatMap((p) => p.location_ids || []))], { nowMs }),
  ])
  const lockedMonths = new Set(monthRows.filter((r) => r.status === 'locked').map((r) => `${r.plan_id}|${String(r.month).slice(0, 10)}`))
  const orgToday = [...zones.values()].map((z) => todayStrIn(z, nowMs)).sort().at(-1) ?? today
  const { month } = lockCandidates({ plans, lockedMonths, lockedQuarters: new Set(), zones, nowMs, today: orgToday })
  if (month && month.plans.some((p) => p.id === plan.id)) {
    const snapshot = await monthSnapshot(db, plan, `${month.period}-01`, { versions, inputs: rows, results: monthRows, zones })
    const figures = lockItems({
      organizationId: plan.organization_id, candidates: { month: { ...month, plans: [plan] }, quarter: null },
      snapshots: [snapshot], studioNames: names, personNames: people,
    }).filter((i) => i.kind === 'month_figure')
    items.push(...figures)
  }
  return items.sort((a, b) => a.due_since.localeCompare(b.due_since) || a.label.localeCompare(b.label))
}
