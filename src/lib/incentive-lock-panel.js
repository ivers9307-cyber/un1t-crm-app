// INCPLAN.3 — what the lock panel on /settings/incentive-plans lists: each month and quarter of an
// organisation's plan year that has ended at every studio of the plans that hold it (and any earlier
// one still open), with its state. The rules are the lock's own (incentive-locks.js): one lock covers
// a period for every plan of the organisation whose span holds it, periods lock in order, a quarter
// only after its months, and only the latest locked month (or quarter) reopens, a month inside a
// locked quarter only once the quarter is reopened. Whether the next period is ready or still needs
// figures is "Needs you"'s answer (lock items and the figures due), joined in the panel. Reads only.
import { getLocationZones, todayStrIn } from '@/lib/location-time'
import { monthEndDay } from '@/lib/incentive-members'
import { loadMonthResults } from '@/lib/incentive-plan-view'
import { loadQuarterResults, quarterBounds, quarterKey } from '@/lib/incentive-quarters'
import { planHoldsPeriod, endedEverywhere, orgPlans } from '@/lib/incentive-locks'
import { lockCandidates } from '@/lib/incentive-needs-you'

const pad = (n) => String(n).padStart(2, '0')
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
 * The panel's periods for ONE organisation's plans. Pure.
 * @param {{ plans: object[], lockedMonths: Set<string>, lockedQuarters: Set<string>, zones: Map<string,string>, nowMs: number, today: string }} args
 *   lockedMonths holds `${plan_id}|YYYY-MM-01`, lockedQuarters `${plan_id}|YYYY-Qn` (as lockCandidates);
 *   today is the latest studio day.
 * @returns {{ year: number, months: Array<PanelPeriod>, quarters: Array<PanelPeriod> }}
 *   PanelPeriod: { period ('YYYY-MM' | 'YYYY-Qn'), state: 'locked'|'next'|'waiting', reopenable: boolean,
 *   waits_for: string|null } — `waits_for` names the period that locks first ('YYYY-MM' or 'YYYY-Qn'),
 *   or 'months' for a quarter whose own months are still open.
 */
export function lockPanelPeriods({ plans, lockedMonths, lockedQuarters, zones, nowMs, today }) {
  const year = Number(String(today).slice(0, 4))
  const out = { year, months: [], quarters: [] }
  const live = (plans || []).filter((p) => !(p.status === 'ended' && !p.ends_on))
  if (live.length === 0) return out
  const zonesOf = (list) => new Map([...new Set(list.flatMap((p) => p.location_ids || []))].map((loc) => [loc, zones.get(loc)]))
  const start = live.map((p) => p.starts_on).sort()[0]
  const yearFirst = `${year}-01-01`
  const candidates = lockCandidates({ plans: live, lockedMonths, lockedQuarters, zones, nowMs, today })

  // Only the organisation's latest locked month reopens, and not while its quarter is locked: judged as
  // reopenPeriod judges it, on any locked row of any of the organisation's plans (the sets hold them all).
  const lockedMonthKeys = [...lockedMonths].map((k) => k.split('|')[1])
  const lockedQuarterKeys = [...lockedQuarters].map((k) => k.split('|')[1])
  const latestMonth = lockedMonthKeys.sort().at(-1) ?? null
  const latestQuarter = lockedQuarterKeys.sort().at(-1) ?? null

  let firstOpenMonth = null
  for (let m = `${start.slice(0, 7)}-01`; m <= `${today.slice(0, 7)}-01`; m = nextMonthFirst(m)) {
    const period = m.slice(0, 7)
    const covering = live.filter((p) => planHoldsPeriod(p, 'month', period))
    if (covering.length === 0) continue
    if (!endedEverywhere(zonesOf(covering), monthEndDay(m), nowMs)) break
    const locked = covering.every((p) => lockedMonths.has(`${p.id}|${m}`))
    if (!locked && !firstOpenMonth) firstOpenMonth = period
    const reopenable = m === latestMonth && !lockedQuarterKeys.includes(quarterKey(m))
    // An earlier year's month stays listed while it is open, or while it is the one that reopens.
    if (m < yearFirst && locked && !reopenable) continue
    const state = locked ? 'locked' : candidates.month?.period === period ? 'next' : 'waiting'
    out.months.push({
      period,
      state,
      reopenable,
      waits_for: state === 'waiting' ? firstOpenMonth : null,
    })
  }

  let firstOpenQuarter = null
  for (let q = quarterKey(start); q <= quarterKey(today); q = nextQuarter(q)) {
    const covering = live.filter((p) => planHoldsPeriod(p, 'quarter', q))
    if (covering.length === 0) continue
    if (!endedEverywhere(zonesOf(covering), quarterBounds(q).to, nowMs)) break
    const locked = covering.every((p) => lockedQuarters.has(`${p.id}|${q}`))
    const isFirstOpen = !locked && !firstOpenQuarter
    if (isFirstOpen) firstOpenQuarter = q
    const reopenable = q === latestQuarter
    if (q < `${year}-Q1` && locked && !reopenable) continue
    const state = locked ? 'locked' : candidates.quarter?.period === q ? 'next' : 'waiting'
    out.quarters.push({
      period: q,
      state,
      reopenable,
      waits_for: state !== 'waiting' ? null : isFirstOpen ? 'months' : firstOpenQuarter,
    })
  }
  return out
}

/**
 * The panel's periods for one organisation: every plan of it (orgPlans, the lock's own set, ended ones
 * included), their stored months and quarters (paginated) and their studios' clocks. Callers check
 * canManagePlans first. Throws when a read fails: the panel then says it could not read the locks,
 * never that nothing is locked.
 */
export async function loadLockPanel(db, orgId, { nowMs = Date.now() } = {}) {
  const all = await orgPlans(db, orgId)
  const live = all.filter((p) => !(p.status === 'ended' && !p.ends_on))
  if (live.length === 0) return { year: null, months: [], quarters: [] }
  const ids = all.map((p) => p.id)
  const [monthRows, quarterRows, zones] = await Promise.all([
    loadMonthResults(db, ids),
    loadQuarterResults(db, ids),
    getLocationZones(db, [...new Set(live.flatMap((p) => p.location_ids || []))], { nowMs }),
  ])
  const lockedMonths = new Set(monthRows.filter((r) => r.status === 'locked').map((r) => `${r.plan_id}|${String(r.month).slice(0, 10)}`))
  const lockedQuarters = new Set(quarterRows.filter((r) => r.status === 'locked').map((r) => `${r.plan_id}|${r.quarter}`))
  const today = [...zones.values()].map((z) => todayStrIn(z, nowMs)).sort().at(-1)
  return lockPanelPeriods({ plans: live, lockedMonths, lockedQuarters, zones, nowMs, today })
}
