// INCPLAN.1 — the figures each incentive plan is scored on, per studio. Reads only.
//
// Member counts come from the daily member record (incentive-members.js), trials from
// incentive-trials.js, attendance from class_bookings against class_occurrences.
//
// UNKNOWN IS NEVER ZERO. Each read stands alone (the business brief's `attempt`): one that fails is
// named in `unknown` and its figures are null; the others still answer. byLocation has an entry for
// EVERY studio on the plan, each metric null when unknown, because the scoring code hands an omitted
// studio's share to the other studio.
import { selectAll } from '@/lib/select-all'
import { addDaysISO, dayStartMsIn, getLocationZone, todayStrIn } from '@/lib/location-time'
import { logError } from '@/lib/log'
import { memberCountsOn, monthEndDay, cancellationsIn } from '@/lib/incentive-members'
import { trialConversion } from '@/lib/incentive-trials'
import { quarterSpan, planState } from '@/lib/incentive-periods'

const SCOPE = 'incentive-measures'

const pct = (num, den) => (den > 0 ? Math.round((num / den) * 10000) / 100 : null)
const mean = (values) => (values.length > 0 && values.every((v) => typeof v === 'number')
  ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null)

/**
 * One month's member figures at one studio. A month still running (`today` before its last day) is
 * read at the latest day that has an ok run and flagged `provisional`.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string} month 'YYYY-MM-01'
 * @param {{ zone?: string, today?: string }} [opts]  `today`: the studio's own day
 * @returns {Promise<{ active: number|null, behind: number|null, qualifying: number|null, cancellations: number|null, startActive: number|null, churnPct: number|null, arrearsPct: number|null, provisional: boolean, asOf: string|null }>}
 */
export async function monthFigures(db, locationId, month, { zone, today } = {}) {
  const end = monthEndDay(month)
  const provisional = !!today && today < end
  const empty = { active: null, behind: null, qualifying: null, cancellations: null, startActive: null, churnPct: null, arrearsPct: null, provisional, asOf: null }
  let asOf = end
  if (provisional) {
    const runs = await selectAll((from, to) => db.from('member_day_runs').select('day, status')
      .eq('location_id', locationId).eq('status', 'ok').gte('day', month).lte('day', today)
      .order('day', { ascending: false }).range(from, to))
    asOf = runs.length > 0 ? runs[0].day : null
    if (!asOf) return empty
  }
  const [now, start, cancellations] = await Promise.all([
    memberCountsOn(db, locationId, asOf, { zone }),
    memberCountsOn(db, locationId, addDaysISO(month, -1), { zone }),
    cancellationsIn(db, locationId, { fromDay: month, toDay: asOf }),
  ])
  return {
    active: now.ok ? now.active : null,
    behind: now.ok ? now.behind : null,
    qualifying: now.ok ? now.qualifying : null,
    cancellations,
    startActive: start.ok ? start.active : null,
    churnPct: cancellations !== null && start.ok && start.active > 0 ? pct(cancellations, start.active) : null,
    arrearsPct: now.ok && now.behind !== null && now.active > 0 ? pct(now.behind, now.active) : null,
    provisional,
    asOf,
  }
}

/**
 * Attended bookings over the capacity of the classes they were in, for classes that started in
 * [fromIso, toIso). A cancelled class and a class with no capacity are out of both figures. A
 * booking meets its class on (glofox_event_id, source_platform), as the studio floor figures do.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ fromIso: string, toIso: string }} window  toIso exclusive
 * @returns {Promise<{ attended: number, capacity: number, pct: number|null }>}
 */
export async function attendance(db, locationId, { fromIso, toIso }) {
  const occurrences = await selectAll((from, to) => db.from('class_occurrences')
    .select('id, glofox_event_id, source_platform, capacity')
    .eq('location_id', locationId).is('cancelled_at', null)
    .gte('starts_at', fromIso).lt('starts_at', toIso)
    .order('id', { ascending: true }).range(from, to))
  const key = (r) => `${r.source_platform ?? ''}:${r.glofox_event_id}`
  const counted = new Map()
  let capacity = 0
  for (const o of occurrences) {
    if (o.capacity === null || o.capacity === undefined || !Number.isFinite(Number(o.capacity))) continue
    counted.set(key(o), Number(o.capacity))
    capacity += Number(o.capacity)
  }
  const bookings = await selectAll((from, to) => db.from('class_bookings')
    .select('id, glofox_event_id, source_platform')
    .eq('location_id', locationId).eq('attended', true)
    .gte('starts_at', fromIso).lt('starts_at', toIso)
    .order('id', { ascending: true }).range(from, to))
  const attended = bookings.filter((b) => counted.has(key(b))).length
  return { attended, capacity, pct: pct(attended, capacity) }
}

/** The calendar quarter holding a day: first and last day, and its three month keys. */
function quarterOf(day) {
  const y = Number(day.slice(0, 4))
  const q = Math.floor((Number(day.slice(5, 7)) - 1) / 3)
  return namedQuarter(`${y}-Q${q + 1}`)
}

/** A quarter named 'YYYY-Qn': first and last day, and its three month keys. */
function namedQuarter(key) {
  const m = /^(\d{4})-Q([1-4])$/.exec(String(key))
  if (!m) throw new TypeError(`incentive measures: not a quarter: ${key}`)
  const first = (Number(m[2]) - 1) * 3
  const months = [0, 1, 2].map((i) => `${m[1]}-${String(first + i + 1).padStart(2, '0')}-01`)
  return { key: `${m[1]}-Q${m[2]}`, from: months[0], to: monthEndDay(months[2]), months }
}

/**
 * Everything a plan is scored on, per studio on the plan.
 * Quarter figures: churn and arrears are the mean of the quarter's months so far, and are null when
 * any of them could not be read; attendance is complete days of the quarter so far; trial conversion
 * is the trials whose 30 days have ended inside it. INCPLAN.3 — only the part of the quarter inside
 * the plan's span counts (quarterSpan): its months for churn and arrears, and its days, from
 * max(quarter start, starts_on) through min(quarter end, ends_on), for attendance and trials.
 * @param {import('@/lib/supabase').Db} db
 * @param {{ location_ids: string[], starts_on?: string, ends_on?: string|null }} plan
 * A pinned `quarter` ('YYYY-Qn') that has already ended at a studio is read whole there instead: its
 * three months (none provisional), attendance through its last day, trial conversion for it. A pinned
 * quarter not yet ended reads as without the pin.
 * @param {{ today: string, zone: string, quarter?: string }} ctx  today is the studio's own day, 'YYYY-MM-DD'
 */
export async function loadPlanMeasures(db, plan, { today, zone, quarter: pinned, nowMs = Date.now() } = {}) {
  const pin = pinned ? namedQuarter(pinned) : null
  const unknown = []
  const attempt = async (name, fn) => {
    try {
      return await fn()
    } catch (err) {
      unknown.push(name)
      logError(SCOPE, 'read failed', { err, read: name })
      return null
    }
  }
  const byLocation = {}
  let head = null
  await Promise.all([...new Set(plan.location_ids)].map(async (loc) => {
    // Each studio on its own clock; an explicit zone / today overrides (tests).
    const z = zone ?? await attempt(`zone:${loc}`, () => getLocationZone(db, loc, { nowMs }))
    const empty = { qualifying: null, churnPct: null, arrearsPct: null, attendancePct: null, trialPct: null, counts: { churn: null, arrears: null, attendance: null, trial: null }, provisional: false, asOf: null, today: null, month: null }
    if (!z) { byLocation[loc] = empty; return }
    const day = today ?? todayStrIn(z, nowMs)
    const ended = !!pin && pin.to < day
    const quarter = ended ? pin : quarterOf(day)
    const month = ended ? pin.months[2] : `${day.slice(0, 7)}-01`
    if (head === null || loc === plan.location_ids[0]) head = { month, quarter: { from: quarter.from, to: quarter.to } }
    // The quarter's part inside the plan's span (null when none of it is; whole without a starts_on).
    const span = quarterSpan(plan, quarter.key)
    const monthsSoFar = (span?.months ?? []).filter((m) => m <= month)
    // The current month is read for its qualifying count (the tier) even when it is outside the span,
    // unless the plan has ended: then nothing scores that month, and a failed read of it must not
    // leave the plan's last quarter unknown.
    const toRead = monthsSoFar.includes(month) || planState(plan, day) === 'ended' ? monthsSoFar : [...monthsSoFar, month]
    const afterLast = span ? addDaysISO(span.to, 1) : null
    const attendFrom = span ? new Date(dayStartMsIn(span.from, z)).toISOString() : null
    // Complete days only: up to today, or through the last day of an ended quarter; never past the plan's last day.
    const stopDay = !span ? null : (ended || afterLast < day ? afterLast : day)
    const attendTo = span ? new Date(dayStartMsIn(stopDay, z)).toISOString() : null
    const [read, att, trials] = await Promise.all([
      Promise.all(toRead.map((m) => attempt(`members:${loc}:${m.slice(0, 7)}`, () => monthFigures(db, loc, m, { zone: z, today: day })))),
      attempt(`attendance:${loc}`, () => (span && attendTo > attendFrom ? attendance(db, loc, { fromIso: attendFrom, toIso: attendTo }) : { attended: 0, capacity: 0, pct: null })),
      attempt(`trial_conversion:${loc}`, () => (span
        ? trialConversion(db, loc, { quarterFrom: span.from, quarterTo: span.to, zone: z, today: day }, { onUnknown: (n) => unknown.push(n) })
        : { trials: 0, converted: 0, pct: null })),
    ])
    const months = read.slice(0, monthsSoFar.length)
    const current = read[toRead.indexOf(month)]
    // The raw counts behind each rate. Churn and arrears keep one { num, den } per month of the quarter
    // so far (null when any month, or the whole read, is unknown): a combined KPI pools each month
    // across studios, then takes the mean of those monthly rates. An unknown is never a zero.
    const perMonth = (pick) => {
      const parts = months.map(pick)
      return parts.length > 0 && parts.every((p) => p !== null) ? parts : null
    }
    const counts = {
      churn: perMonth((f) => (f && f.cancellations !== null && f.startActive !== null && f.startActive > 0 ? { num: f.cancellations, den: f.startActive } : null)),
      arrears: perMonth((f) => (f && f.behind !== null && f.active !== null && f.active > 0 ? { num: f.behind, den: f.active } : null)),
      attendance: att ? { num: att.attended, den: att.capacity } : null,
      trial: trials ? { num: trials.converted, den: trials.trials } : null,
    }
    byLocation[loc] = {
      qualifying: current?.qualifying ?? null,
      churnPct: mean(months.map((f) => f?.churnPct ?? null)),
      arrearsPct: mean(months.map((f) => f?.arrearsPct ?? null)),
      attendancePct: att?.pct ?? null,
      trialPct: trials?.pct ?? null,
      counts,
      provisional: current?.provisional ?? false,
      asOf: current?.asOf ?? null,
      today: day,
      month,
    }
  }))
  const fallbackDay = today ?? todayStrIn(zone ?? 'UTC', nowMs)
  const fallbackPinned = !!pin && pin.to < fallbackDay
  const fq = fallbackPinned ? pin : quarterOf(fallbackDay)
  return {
    month: head?.month ?? (fallbackPinned ? pin.months[2] : `${fallbackDay.slice(0, 7)}-01`),
    quarter: head?.quarter ?? { from: fq.from, to: fq.to },
    byLocation,
    unknown: [...new Set(unknown)].sort(),
  }
}
