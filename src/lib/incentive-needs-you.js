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
import { INPUT_KINDS, SHARED_KINDS, latestInputs, loadInputs } from '@/lib/incentive-inputs'
import { inputKey } from '@/lib/incentive-input-keys'
import { isCountedEvent } from '@/lib/incentive-events'
import { planQuarters, quarterBounds } from '@/lib/incentive-quarters'
import { currentVersion, loadVersions, planToday } from '@/lib/incentive-plan-view'
import { canManagePlans, visiblePlansQuery } from '@/lib/incentive-access'
import { planState, termsDayForPeriod } from '@/lib/incentive-periods'
import { monthEndDay } from '@/lib/incentive-members'
import { kpiLabel } from '@/components/incentives/format'

const PAGE = 1000
const DAY_MS = 86_400_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (n) => String(n).padStart(2, '0')

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const monthWords = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const dayWords = (day) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`
const quarterWords = (key) => `${key.slice(5)} ${key.slice(0, 4)}`

const inSpan = (plan, from, to) => to >= plan.starts_on && (!plan.ends_on || from <= plan.ends_on)

/** The first of each month of the plan's span whose last day is before `today`. */
function endedMonths(plan, today) {
  const out = []
  let y = Number(plan.starts_on.slice(0, 4))
  let m = Number(plan.starts_on.slice(5, 7))
  for (;;) {
    const first = `${y}-${pad(m)}-01`
    const last = monthEndDay(first)
    if (last >= today || (plan.ends_on && first > plan.ends_on)) break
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
  const [versions, rows, names] = await Promise.all([
    loadVersions(db, ids),
    loadInputs(db, ids),
    readStudioNames(db, [...new Set(live.flatMap((x) => x.plan.location_ids || []))]),
  ])
  const rowsByPlan = new Map(ids.map((id) => [id, []]))
  for (const r of rows) rowsByPlan.get(r.plan_id)?.push(r)

  const seen = new Set()
  const out = []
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
