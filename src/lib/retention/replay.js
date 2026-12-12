// @ts-check
// The replay (RETAIN.5): for each candidate warning sign, how often the members it
// flagged on a Monday went on to leave in the next 60 days, against the base rate of
// everyone in the population that Monday. Pure: no database, no clock, no zone. A day
// is a calendar day string, and weekday and distance are read from the string alone.

import { SIGNAL_KEYS, signalsFor } from './signals.js'

export const BAR = 2 // times the base rate
export const FOLLOW_DAYS = 60
export const LEAD_MIN_DAYS = 14

const LOST_SPAN_DAYS = 30
const MIN_FLAGGED = 20
const DAY_MS = 86400000

/** The member_days column each sign cannot be judged without. */
const SIGNAL_FIELD = Object.freeze({
  leaving: 'leaving_on',
  absent: 'attended_30d',
  renewal_due: 'period_end',
  no_show: 'noshow_30d',
  new_not_settling: 'attended_30d',
  low_use: 'attended_30d',
  dropped: 'attended_prev_30d',
})

/** @param {string} day @param {number} n @returns {string} */
function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** @param {string} day @returns {boolean} */
const isMonday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1

/** @param {number} a @param {number|null} b @returns {number|null} a / b, or null when b is 0 or null */
const ratio = (a, b) => (b ? a / b : null)

/**
 * @param {{ rowsByDay: Map<string, any[]>, okDays: string[], leftOn: Map<string, string[]>, thresholds?: object }} input
 *        okDays ascending; leftOn: contact_id -> the days of its 'left' changes
 */
export function replay(input) {
  const { rowsByDay, okDays, leftOn, thresholds } = input
  const rowsOf = (/** @type {string} */ day) => rowsByDay.get(day) ?? []
  const lastOk = okDays.length ? okDays[okDays.length - 1] : null
  const okSet = new Set(okDays)
  const mondays = okDays.filter((d) => isMonday(d) && lastOk !== null && lastOk >= addDays(d, FOLLOW_DAYS))

  /** standing of each member on each ok day, for the "behind for 30 days" test */
  const standingOn = new Map()
  for (const day of okDays) standingOn.set(day, new Map(rowsOf(day).map((r) => [r.contact_id, r.standing])))

  /** @param {string} monday @param {string} id */
  const leftAfter = (monday, id) => (leftOn.get(id) ?? []).some((d) => d > monday && d <= addDays(monday, FOLLOW_DAYS))

  /** @param {string} monday @param {string} id */
  function isLost(monday, id) {
    if (leftAfter(monday, id)) return true
    for (let s = 1; s <= LOST_SPAN_DAYS; s += 1) {
      let seen = 0
      let allBehind = true
      for (let k = 0; k < LOST_SPAN_DAYS; k += 1) {
        const day = addDays(monday, s + k)
        if (!okSet.has(day)) continue
        seen += 1
        if (standingOn.get(day)?.get(id) !== 'behind') { allBehind = false; break }
      }
      if (seen > 0 && allBehind) return true
    }
    return false
  }

  const base = { memberWeeks: 0, left: 0, lost: 0 }
  const tally = Object.fromEntries(SIGNAL_KEYS.map((key) => [key, { judgedWeeks: 0, flagged: 0, left: 0, lost: 0 }]))
  /** per judged Monday, the members any sign flagged */
  const flaggedOn = new Map()

  for (const monday of mondays) {
    const population = rowsOf(monday).filter((r) => r.standing === 'active')
    const judged = Object.fromEntries(SIGNAL_KEYS.map((key) => {
      const field = SIGNAL_FIELD[/** @type {keyof typeof SIGNAL_FIELD} */ (key)]
      const ok = population.length > 0 && !population.every((r) => Array.isArray(r.unknown) && r.unknown.includes(field))
      return [key, ok]
    }))
    for (const key of SIGNAL_KEYS) if (judged[key]) tally[key].judgedWeeks += 1
    const flaggedHere = new Set()
    flaggedOn.set(monday, flaggedHere)

    for (const row of population) {
      const id = row.contact_id
      const left = leftAfter(monday, id)
      const lost = left || isLost(monday, id)
      base.memberWeeks += 1
      if (left) base.left += 1
      if (lost) base.lost += 1
      const keys = signalsFor({ day: monday, ...row }, thresholds)
      if (keys.length) flaggedHere.add(id)
      for (const key of keys) {
        if (!judged[key]) continue
        tally[key].flagged += 1
        if (left) tally[key].left += 1
        if (lost) tally[key].lost += 1
      }
    }
  }

  const baseRate = ratio(base.left, base.memberWeeks)
  const fullBase = { ...base, rate: baseRate, lostRate: ratio(base.lost, base.memberWeeks) }

  const signals = SIGNAL_KEYS.map((key) => {
    const t = tally[key]
    const hitRate = ratio(t.left, t.flagged)
    const timesBase = hitRate === null || baseRate === null || baseRate === 0 ? null : hitRate / baseRate
    let verdict
    if (key === 'leaving') verdict = 'opens a flag (not subject to the bar)'
    else if (t.judgedWeeks === 0 || t.flagged < MIN_FLAGGED) verdict = 'not judged'
    else verdict = timesBase !== null && timesBase >= BAR ? 'opens a flag' : 'second reason'
    return { key, judgedWeeks: t.judgedWeeks, flagged: t.flagged, perMonday: ratio(t.flagged, t.judgedWeeks), left: t.left, hitRate, timesBase, lost: t.lost, verdict }
  })

  // Reach: of the members who left in the window, how many a sign flagged 14 to 60 days before.
  let leavers = 0
  let flaggedInTime = 0
  if (mondays.length) {
    const first = mondays[0]
    const last = addDays(mondays[mondays.length - 1], FOLLOW_DAYS)
    for (const [id, days] of leftOn) {
      const inWindow = days.filter((d) => d > first && d <= last)
      if (!inWindow.length) continue
      leavers += 1
      const early = inWindow.some((d) => mondays.some((m) => m >= addDays(d, -FOLLOW_DAYS) && m <= addDays(d, -LEAD_MIN_DAYS) && flaggedOn.get(m)?.has(id)))
      if (early) flaggedInTime += 1
    }
  }

  return { mondays, base: fullBase, signals, reach: { leavers, flaggedInTime } }
}

/** @param {number|null} n @returns {string} */
const pct = (n) => (n === null ? '-' : `${(n * 100).toFixed(1)}%`)
/** @param {number|null} n @returns {string} */
const one = (n) => (n === null ? '-' : n.toFixed(1))

/**
 * @param {ReturnType<typeof replay>} result
 * @param {{ studioName: string, from: string, to: string, generatedOn: string }} opts
 * @returns {string} markdown: counts, rates, dates and the studio's name only
 */
export function renderReport(result, { studioName, from, to, generatedOn }) {
  const { base, signals, reach, mondays } = result
  const rows = signals.map((s) => `| ${s.key} | ${s.judgedWeeks} | ${one(s.perMonday)} | ${s.left} of ${s.flagged} (${pct(s.hitRate)}) | ${one(s.timesBase)} | ${s.lost} | ${s.verdict} |`)
  return [
    `# Retention replay: ${studioName}`,
    '',
    '## What was measured',
    '',
    `Each Monday from ${from} to ${to} (${mondays.length} Mondays) is followed for ${FOLLOW_DAYS} days of the daily member record. On each Monday the members with an active standing are looked at, each warning sign is applied to them, and the report counts how many went on to leave. Generated on ${generatedOn}.`,
    '',
    '## The base rate',
    '',
    `- Member-weeks (an active member on a Monday): ${base.memberWeeks}`,
    `- Left within ${FOLLOW_DAYS} days: ${base.left} (${pct(base.rate)})`,
    `- Lost (left, or behind on payment for 30 days running): ${base.lost} (${pct(base.lostRate)})`,
    '',
    '## The warning signs',
    '',
    '| Signal | Mondays judged | Flagged per Monday | Left within 60 days | Times the base rate | Lost | Verdict |',
    '|---|---|---|---|---|---|---|',
    ...rows,
    '',
    '## Reach',
    '',
    `Of ${reach.leavers} members who left in the window, ${reach.flaggedInTime} were flagged by some sign on a Monday between ${FOLLOW_DAYS} and ${LEAD_MIN_DAYS} days before they left.`,
    '',
    '## What this run cannot say',
    '',
    '- No-shows before 1 September are not clean at the Glofox studio, so the no-show sign cannot be judged on earlier Mondays.',
    '- Renewal dates and end dates are not known on rebuilt (backfilled) days, so the renewal and leaving signs are not judged there.',
    "- Hatch Street's standing is not read the same way as Stillorgan's, and its leavers are few.",
    '- The booking clause of the absent sign is skipped on rebuilt days, where next bookings were not recorded.',
    '',
  ].join('\n')
}
