// @ts-check
// The replay (RETAIN.5): for each candidate warning sign, how often the members it
// flagged on a Monday went on to leave in the next 60 days, against the base rate of
// the same Mondays. A sign is measured only on the Mondays it can be judged on (at
// least half the active members hold what its rule needs), and only against the base
// of those Mondays, so a sign is never compared with a population it could not see.
// Pure: no database, no clock, no zone. A day is a calendar day string, and weekday
// and distance are read from the string alone.

import { SIGNAL_KEYS, signalsFor, judgeableSignals, resolveThresholds } from './signals.js'

export const BAR = 2 // times the base rate
export const FOLLOW_DAYS = 60
export const SHORT_FOLLOW_DAYS = 30
export const LEAD_MIN_DAYS = 14
export const LOST_SPAN_DAYS = 30
export const LOST_SPAN_MIN_OK_DAYS = 25
export const JUDGED_MIN_SHARE = 0.5
export const MIN_MEMBERS = 10
export const MIN_LEAVERS = 5

const DAY_MS = 86400000
const OPENS = 'opens a flag'
const LEAVING_VERDICT = 'opens a flag (not subject to the bar)'
const LEAVING_UNJUDGED_VERDICT = 'opens a flag (not subject to the bar; not judged in this run)'

/** @param {string} day @param {number} n @returns {string} */
function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** @param {string} a @param {string} b @returns {number} whole days from a to b */
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)

/** @param {string} day @returns {boolean} */
const isMonday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1

/** @param {number} a @param {number|null} b @returns {number|null} a / b, or null when b is 0 or null */
const ratio = (a, b) => (b ? a / b : null)

/**
 * (left / flagged) / (baseLeft / weeks), as one division of whole numbers so that a ratio of
 * exactly BAR is exactly BAR; null when either rate is missing or the base is 0.
 * @param {number} left @param {number} flagged @param {number} baseLeft @param {number} weeks
 * @returns {number|null}
 */
const timesOf = (left, flagged, baseLeft, weeks) => (flagged === 0 || weeks === 0 || baseLeft === 0 ? null : (left * weeks) / (flagged * baseLeft))

/** @param {any} row @param {string} column */
const namesUnknown = (row, column) => Array.isArray(row.unknown) && row.unknown.includes(column)

/**
 * @param {{ rowsByDay: Map<string, any[]>, okDays: string[], leftOn: Map<string, string[]>, thresholds?: object|null }} input
 *        okDays ascending; leftOn: contact_id -> the days of its 'left' changes
 */
export function replay(input) {
  const thresholds = resolveThresholds(/** @type {any} */ (input.thresholds))
  const { rowsByDay, okDays, leftOn } = input
  const rowsOf = (/** @type {string} */ day) => rowsByDay.get(day) ?? []
  const firstOk = okDays.length ? okDays[0] : null
  const lastOk = okDays.length ? okDays[okDays.length - 1] : null
  const okSet = new Set(okDays)
  // A leave dated on day 60 is written by the next day's run, so the record must run through day 61.
  const mondays = okDays.filter((d) => isMonday(d) && lastOk !== null && lastOk > addDays(d, FOLLOW_DAYS))
  const record = {
    firstOk,
    lastOk,
    okDays: okSet.size,
    missingDays: firstOk !== null && lastOk !== null ? daysBetween(firstOk, lastOk) + 1 - okSet.size : 0,
  }

  /** each member's row on each ok day, for the "behind for 30 days running" test */
  const rowOn = new Map()
  for (const day of okDays) rowOn.set(day, new Map(rowsOf(day).map((r) => [r.contact_id, r])))

  /** @param {string} monday @param {string} id @param {number} days */
  const leftWithin = (monday, id, days) => (leftOn.get(id) ?? []).some((d) => d > monday && d <= addDays(monday, days))

  /** @param {string} monday @param {string} id */
  function behindForASpan(monday, id) {
    for (let s = 1; s <= LOST_SPAN_DAYS; s += 1) {
      let seen = 0
      let allBehind = true
      for (let k = 0; k < LOST_SPAN_DAYS; k += 1) {
        const day = addDays(monday, s + k)
        if (!okSet.has(day)) continue
        seen += 1
        const r = rowOn.get(day)?.get(id)
        if (!r || r.standing !== 'behind' || namesUnknown(r, 'standing')) { allBehind = false; break }
      }
      if (allBehind && seen >= LOST_SPAN_MIN_OK_DAYS) return true
    }
    return false
  }

  const base = { memberWeeks: 0, left: 0, left30: 0, lost: 0, standingUnknownWeeks: 0, bookingUnknownWeeks: 0 }
  const baseMembers = new Set()
  const baseLeavers = new Set()

  const tally = Object.fromEntries(SIGNAL_KEYS.map((key) => [key, {
    judged: /** @type {string[]} */ ([]),
    memberWeeks: 0, baseLeft: 0,
    flagged: 0, left: 0, left30: 0, lost: 0,
    members: new Set(), leavers: new Set(),
    aloneFlagged: 0, aloneLeft: 0, unjudgeable: 0,
  }]))
  /** per judged Monday, for each sign judged on it, the members it flagged */
  /** @type {Map<string, Map<string, Set<string>>>} */
  const flaggedOn = new Map()
  const perMonday = []

  for (const monday of mondays) {
    const population = rowsOf(monday).filter((r) => r.standing === 'active')
    const seen = population.map((row) => {
      const id = row.contact_id
      const dated = { day: monday, ...row }
      const left = leftWithin(monday, id, FOLLOW_DAYS)
      return {
        id, row, left,
        left30: leftWithin(monday, id, SHORT_FOLLOW_DAYS),
        lost: left || behindForASpan(monday, id),
        keys: signalsFor(dated, thresholds),
        judgeable: judgeableSignals(dated, thresholds),
      }
    })

    const judgedHere = new Map()
    for (const key of SIGNAL_KEYS) {
      const judgeable = seen.filter((s) => s.judgeable.includes(key)).length
      if (population.length > 0 && judgeable >= JUDGED_MIN_SHARE * population.length) judgedHere.set(key, new Set())
    }
    flaggedOn.set(monday, judgedHere)

    let leftHere = 0
    let lostHere = 0
    for (const s of seen) {
      base.memberWeeks += 1
      baseMembers.add(s.id)
      if (s.left) { base.left += 1; leftHere += 1; baseLeavers.add(s.id) }
      if (s.left30) base.left30 += 1
      if (s.lost) { base.lost += 1; lostHere += 1 }
      if (namesUnknown(s.row, 'standing')) base.standingUnknownWeeks += 1
      // only where absent is judged: the sentence it backs says absent was judged without the clause
      if (judgedHere.has('absent') && namesUnknown(s.row, 'next_booking_on')) base.bookingUnknownWeeks += 1
    }

    for (const [key, flaggedSet] of judgedHere) {
      const t = tally[key]
      t.judged.push(monday)
      for (const s of seen) {
        t.memberWeeks += 1
        if (s.left) t.baseLeft += 1
        if (!s.judgeable.includes(key)) t.unjudgeable += 1
        if (!s.keys.includes(key)) continue
        flaggedSet.add(s.id)
        t.flagged += 1
        t.members.add(s.id)
        if (s.left) { t.left += 1; t.leavers.add(s.id) }
        if (s.left30) t.left30 += 1
        if (s.lost) t.lost += 1
        const others = key === 'absent' ? ['leaving'] : ['absent', 'leaving']
        if (!others.some((k) => s.keys.includes(k))) {
          t.aloneFlagged += 1
          if (s.left) t.aloneLeft += 1
        }
      }
    }

    perMonday.push({
      monday,
      members: population.length,
      left: leftHere,
      lost: lostHere,
      flagged: Object.fromEntries(SIGNAL_KEYS.map((key) => [key, judgedHere.has(key) ? /** @type {Set<string>} */ (judgedHere.get(key)).size : null])),
    })
  }

  /**
   * Of the members whose leave day one of these Mondays sits 14 to 60 days before, how many
   * were flagged on such a Monday.
   * @param {string[]} over the Mondays that can cover a leave
   * @param {(monday: string, id: string) => boolean} flagged
   */
  function reachOver(over, flagged) {
    let leavers = 0
    let flaggedInTime = 0
    for (const [id, days] of leftOn) {
      let coverable = false
      let reached = false
      for (const d of days) {
        const earliest = addDays(d, -FOLLOW_DAYS)
        const latest = addDays(d, -LEAD_MIN_DAYS)
        for (const m of over) {
          if (m < earliest || m > latest) continue
          coverable = true
          if (flagged(m, id)) reached = true
        }
      }
      if (coverable) { leavers += 1; if (reached) flaggedInTime += 1 }
    }
    return { leavers, flaggedInTime }
  }

  const signals = SIGNAL_KEYS.map((key) => {
    const t = tally[key]
    const baseRate = ratio(t.baseLeft, t.memberWeeks)
    const hitRate = ratio(t.left, t.flagged)
    const timesBase = timesOf(t.left, t.flagged, t.baseLeft, t.memberWeeks)
    const aloneHit = ratio(t.aloneLeft, t.aloneFlagged)
    const alone = key === 'leaving' ? null : { flagged: t.aloneFlagged, left: t.aloneLeft, hitRate: aloneHit, timesBase: timesOf(t.aloneLeft, t.aloneFlagged, t.baseLeft, t.memberWeeks) }
    const members = t.members.size
    const leavers = t.leavers.size
    let verdict
    if (key === 'leaving') verdict = t.judged.length ? LEAVING_VERDICT : LEAVING_UNJUDGED_VERDICT
    else if (t.judged.length === 0) verdict = 'not judged'
    else if (members < MIN_MEMBERS) verdict = 'too few to judge'
    else if (timesBase !== null && timesBase >= BAR) verdict = leavers >= MIN_LEAVERS ? OPENS : 'too few to judge'
    else verdict = 'second reason'
    // null with this verdict: every member-week it flagged, absent or leaving flagged too
    const leansOnOthers = verdict === OPENS && alone !== null && (alone.timesBase === null || alone.timesBase < BAR)
    return {
      key,
      judgedMondays: t.judged.length,
      firstJudged: t.judged.length ? t.judged[0] : null,
      lastJudged: t.judged.length ? t.judged[t.judged.length - 1] : null,
      memberWeeks: t.memberWeeks,
      baseRate,
      flagged: t.flagged,
      perMonday: ratio(t.flagged, t.judged.length),
      members,
      left: t.left,
      left30: t.left30,
      lost: t.lost,
      leavers,
      unjudgeableWeeks: t.unjudgeable,
      hitRate,
      timesBase,
      alone,
      reach: reachOver(t.judged, (m, id) => Boolean(flaggedOn.get(m)?.get(key)?.has(id))),
      verdict,
      leansOnOthers,
    }
  })

  /** @param {string[]} keys @returns {(m: string, id: string) => boolean} */
  const flaggedByAny = (keys) => (m, id) => keys.some((key) => Boolean(flaggedOn.get(m)?.get(key)?.has(id)))
  /**
   * Reach for a set of signs, over the Mondays that serve it: judged Mondays on which at least one
   * sign of the set was judged. A leaver no such Monday could cover is in neither count.
   * @param {string[]} keys
   */
  function reachForSet(keys) {
    const serving = mondays.filter((m) => keys.some((key) => flaggedOn.get(m)?.has(key)))
    return {
      ...reachOver(serving, flaggedByAny(keys)),
      from: serving.length ? addDays(serving[0], LEAD_MIN_DAYS) : null,
      to: serving.length ? addDays(serving[serving.length - 1], FOLLOW_DAYS) : null,
    }
  }
  // A sign that opens a flag counts toward opening reach only when it was judged on some Monday.
  const openingKeys = signals.filter((s) => s.verdict.startsWith(OPENS) && s.judgedMondays > 0).map((s) => s.key)
  const reach = {
    any: reachForSet([...SIGNAL_KEYS]),
    opening: { keys: openingKeys, ...reachForSet(openingKeys) },
  }

  return {
    mondays,
    thresholds,
    record,
    base: {
      memberWeeks: base.memberWeeks,
      members: baseMembers.size,
      left: base.left,
      left30: base.left30,
      lost: base.lost,
      leavers: baseLeavers.size,
      rate: ratio(base.left, base.memberWeeks),
      lostRate: ratio(base.lost, base.memberWeeks),
      standingUnknownWeeks: base.standingUnknownWeeks,
      bookingUnknownWeeks: base.bookingUnknownWeeks,
    },
    signals,
    reach,
    perMonday,
  }
}

/**
 * What each sign's rule needs on a row before it can answer, in words, for the report.
 * @param {import('./signals.js').Thresholds} t
 * @returns {Record<string, string>}
 */
export function signNeeds(t) {
  return {
    leaving: 'an end date that was read (`leaving_on` not unknown), or an end date or cancellation request on the row; rebuilt days hold no end dates',
    absent: `a class count (\`attended_30d\`) and a valid join date, with the member known to be at least ${t.absentMinMemberDays} days in: an exact join date, or a "since at least" date ${t.absentMinMemberDays} or more days back`,
    renewal_due: 'a billing period end that was read (`period_end` not unknown) and a class count (`attended_30d`)',
    no_show: 'a no-show count (`noshow_30d`) and a class count (`attended_30d`)',
    new_not_settling: `a join date known to be over ${t.newMaxDays} days back, or an exact join date: outside ${t.newMinDays} to ${t.newMaxDays} days back, or inside it with its class counts (\`attended_30d\`, and \`attended_prev_30d\` too once the membership is longer than \`attended_30d\` covers)`,
    low_use: 'a class count (`attended_30d`)',
    dropped: 'both class counts (`attended_30d` and `attended_prev_30d`)',
  }
}

/** @param {number|null} n @returns {string} */
const pct = (n) => (n === null ? '-' : `${(n * 100).toFixed(1)}%`)
/** @param {number|null} n @returns {string} */
const one = (n) => (n === null ? '-' : n.toFixed(1))
/**
 * Cut (never rounded) to two places, so a figure under BAR never prints as BAR or more. toFixed(12)
 * first absorbs binary error (1.15 is stored as 1.1499999...), far below any real difference.
 * @param {number|null} n @returns {string}
 */
const two = (n) => {
  if (n === null) return '-'
  const [whole, frac = ''] = n.toFixed(12).split('.')
  return `${whole}.${(frac + '00').slice(0, 2)}`
}
/** @param {string|null} s @returns {string} */
const dash = (s) => (s === null ? '-' : s)
/** @param {number} n @param {string} word @returns {string} */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * @param {ReturnType<typeof replay>} result
 * @param {{ studioName: string, generatedOn: string }} opts
 * @returns {string} markdown: counts, rates, dates and the studio's name only
 */
export function renderReport(result, { studioName, generatedOn }) {
  const { base, signals, reach, mondays, record, thresholds, perMonday } = result
  const judged = mondays.length
  const needs = signNeeds(thresholds)
  const lost = `left, or behind on payment on every ok day of a ${LOST_SPAN_DAYS}-day span (at least ${LOST_SPAN_MIN_OK_DAYS} ok days) starting in the first ${LOST_SPAN_DAYS} days`

  const signRows = signals.map((s) => `| ${s.key} | ${s.judgedMondays} of ${judged} | ${one(s.perMonday)} | ${s.members} | ${s.left} of ${s.flagged} (${pct(s.hitRate)}) | ${s.leavers} | ${pct(s.baseRate)} | ${two(s.timesBase)} | ${s.verdict} |`)
  const leaning = signals.filter((s) => s.leansOnOthers).map((s) => {
    const others = s.key === 'absent' ? 'leaving' : 'absent or leaving'
    const them = s.key === 'absent' ? 'that sign' : 'those signs'
    const timesAlone = s.alone ? s.alone.timesBase : null
    return timesAlone === null
      ? `- ${s.key} opens a flag, but it flagged nobody on a member-week where ${others} did not also trip: it leans on ${them}.`
      : `- ${s.key} opens a flag, but on the member-weeks where ${others} did not also trip it is ${two(timesAlone)} times the base rate: it leans on ${them}.`
  })
  const moreRows = signals.map((s) => {
    const without = s.alone ? `${s.alone.left} of ${s.alone.flagged} (${pct(s.alone.hitRate)})` : '-'
    return `| ${s.key} | ${s.left30} | ${s.lost} | ${without} | ${two(s.alone ? s.alone.timesBase : null)} | ${s.reach.flaggedInTime} of ${s.reach.leavers} | ${s.unjudgeableWeeks} |`
  })
  const mondayRows = perMonday.map((m) => `| ${m.monday} | ${m.members} | ${m.left} | ${m.lost} | ${SIGNAL_KEYS.map((k) => (m.flagged[k] === null ? '-' : String(m.flagged[k]))).join(' | ')} |`)

  /** @param {{ leavers: number, flaggedInTime: number, from: string|null, to: string|null }} r */
  const reachLine = (r) => `${r.flaggedInTime} of ${r.leavers} leavers flagged in time (${pct(ratio(r.flaggedInTime, r.leavers))}); leaves from ${dash(r.from)} to ${dash(r.to)}.`

  const cannot = []
  for (const s of signals) {
    if (s.judgedMondays < judged) {
      cannot.push(`- ${s.key} was judged on ${s.judgedMondays} of ${judged} Mondays (first ${dash(s.firstJudged)}, last ${dash(s.lastJudged)}): on a Monday it is judged, at least ${pct(JUDGED_MIN_SHARE)} of the active members hold what it needs, which is ${needs[s.key]}.`)
    }
  }
  if (base.standingUnknownWeeks > 0) {
    cannot.push(`- On ${plural(base.standingUnknownWeeks, 'member-week')} the standing was not on record: the stored standing was taken, so a paused or behind member could not be left out, and a day whose standing was not on record never counts toward "behind for ${LOST_SPAN_DAYS} days running".`)
  }
  if (base.bookingUnknownWeeks > 0) {
    cannot.push(`- On ${plural(base.bookingUnknownWeeks, 'member-week')} of the Mondays absent was judged on, the next booking was not on record, so absent was judged there without its no-upcoming-booking clause.`)
  }
  if (record.missingDays > 0) {
    cannot.push(`- ${plural(record.missingDays, 'day')} between the first and last day ${record.missingDays === 1 ? 'is' : 'are'} missing from the record (no ok run): no row and no leave is read from ${record.missingDays === 1 ? 'it' : 'them'}.`)
  }
  cannot.push(`- The verdict is a recommendation, not a finding. Under ${MIN_MEMBERS} members flagged, or at ${BAR} or more times the base rate of its own Mondays with fewer than ${MIN_LEAVERS} members who left, a sign is too few to judge; at ${BAR} or more times with both, it opens a flag; anything else is a second reason. leaving opens a flag whatever its numbers.`)

  return [
    `# Retention replay: ${studioName}`,
    '',
    '## What was measured',
    '',
    `- The record: ${dash(record.firstOk)} to ${dash(record.lastOk)}, ${plural(record.okDays, 'ok day')}, ${plural(record.missingDays, 'day')} missing.`,
    `- Judged Mondays: ${dash(mondays[0] ?? null)} to ${dash(mondays[mondays.length - 1] ?? null)}, ${plural(judged, 'Monday')}: every ok Monday with record through day ${FOLLOW_DAYS + 1} after it (a leave dated on day ${FOLLOW_DAYS} is written by the next day's run). Each is followed for ${FOLLOW_DAYS} days.`,
    `- Generated on ${generatedOn}.`,
    '',
    `A member-week is one active member on one Monday, so a member flagged on eight Mondays counts eight times in member-week columns and once in member columns. "Left" is a leave dated 1 to ${FOLLOW_DAYS} days after the Monday; "lost" is ${lost}.`,
    '',
    '## Thresholds used',
    '',
    '| Threshold | Value |',
    '|---|---|',
    ...Object.entries(thresholds).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '## The base rate',
    '',
    `- Member-weeks: ${base.memberWeeks}`,
    `- Members: ${base.members}`,
    `- Left within ${SHORT_FOLLOW_DAYS} days (member-weeks): ${base.left30}`,
    `- Left within ${FOLLOW_DAYS} days (member-weeks): ${base.left} (${pct(base.rate)}, the base rate)`,
    `- Lost (member-weeks): ${base.lost} (${pct(base.lostRate)})`,
    `- Members who left within ${FOLLOW_DAYS} days: ${base.leavers}`,
    '',
    '## The warning signs',
    '',
    `Each sign is measured only on the Mondays it could be judged on, against the base rate of those Mondays.`,
    '',
    `| Signal | Mondays judged | Flagged per Monday | Members flagged | Left within ${FOLLOW_DAYS} days (member-weeks) | Members who left | Base rate on its Mondays | Times the base rate | Verdict |`,
    '|---|---|---|---|---|---|---|---|---|',
    ...signRows,
    ...(leaning.length ? ['', ...leaning] : []),
    '',
    '## More on each sign',
    '',
    `| Signal | Left within ${SHORT_FOLLOW_DAYS} days | Lost | Without absent or leaving: left within ${FOLLOW_DAYS} days | Times the base rate without them | Leavers it flagged in time | Member-weeks it could not judge |`,
    '|---|---|---|---|---|---|---|',
    ...moreRows,
    '',
    `Every count in this table except "Leavers it flagged in time" is of member-weeks. "Without absent or leaving" leaves out the member-weeks where absent or leaving also tripped (for absent, where leaving did). "Leavers it flagged in time": of the members whose leave came ${LEAD_MIN_DAYS} to ${FOLLOW_DAYS} days after a Monday the sign was judged on, how many it flagged on such a Monday. "Member-weeks it could not judge": on the Mondays the sign was judged on, the active members whose row did not hold what it needs; it could not have flagged them.`,
    '',
    '## Reach',
    '',
    `Each line counts only the members whose leave came ${LEAD_MIN_DAYS} to ${FOLLOW_DAYS} days after a Monday on which at least one sign of its set was judged, over its own window of leave days.`,
    '',
    `- Any sign: ${reachLine(reach.any)}`,
    reach.opening.keys.length
      ? `- The signs that open a flag (${reach.opening.keys.join(', ')}): ${reachLine(reach.opening)}`
      : '- No sign that opens a flag was judged in this run.',
    '',
    '## Each Monday',
    '',
    `| Monday | Active members | Left within ${FOLLOW_DAYS} days | Lost | ${SIGNAL_KEYS.join(' | ')} |`,
    `|---|---|---|---|${SIGNAL_KEYS.map(() => '---|').join('')}`,
    ...mondayRows,
    '',
    'A dash: the sign was not judged that Monday.',
    '',
    '## What this run cannot say',
    '',
    ...cannot,
    '',
  ].join('\n')
}
