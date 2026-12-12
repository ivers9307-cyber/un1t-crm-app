import { describe, it, expect } from 'vitest'
import {
  BAR, FOLLOW_DAYS, SHORT_FOLLOW_DAYS, LEAD_MIN_DAYS, LOST_SPAN_DAYS, LOST_SPAN_MIN_OK_DAYS, JUDGED_MIN_SHARE, MIN_MEMBERS, MIN_LEAVERS,
  replay, renderReport, signNeeds,
} from './replay.js'
import { SIGNAL_KEYS, DEFAULT_THRESHOLDS } from './signals.js'

const M0 = '2026-08-03' // a Monday
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const d = (n) => addDays(M0, n)
const span = (from, to) => { const out = []; for (let x = from; x <= to; x = addDays(x, 1)) out.push(x); return out }
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** a regular member: trips nothing, and every sign can be judged on them */
const row = (id, day, o = {}) => ({
  contact_id: id, day, standing: 'active', leaving_on: null, cancel_requested_on: null, cycle_months: 1, period_end: null,
  member_since: '2026-01-05', member_since_exact: true, attended_30d: 8, attended_prev_30d: 8,
  noshow_30d: 0, next_booking_on: null, unknown: [], ...o,
})
const ABSENT = { attended_30d: 0, attended_prev_30d: 0 } // absent only
const LOW = { attended_30d: 2, attended_prev_30d: 2 } // low_use only
const NO_SHOW = { attended_30d: 1, noshow_30d: 3 } // no_show and low_use
const NO_SHOW_UNKNOWN = { noshow_30d: null, unknown: ['noshow_30d'] }

let nextId = 1
/**
 * `count` people with rows on the given days (overrides `o`, or o(day) when a function), the first
 * `leaving` of whom leave on `leave`.
 */
function crowd(count, { o = {}, on = [M0], leaving = 0, leave = d(20) } = {}) {
  return Array.from({ length: count }, (_, i) => ({
    id: cid(nextId++),
    rowOn: (day) => (on.includes(day) ? (typeof o === 'function' ? o(day) : o) : null),
    leaves: i < leaving ? [leave] : [],
  }))
}
/** one person, a row from rowOn(day) (null: no row) */
const person = (rowOn, leaves = []) => ({ id: cid(nextId++), rowOn, leaves })

/** okDays from M0 to `through`, less `missing`; rows from each person's rowOn */
function record(people, { through = d(61), missing = [] } = {}) {
  const okDays = span(M0, through).filter((x) => !missing.includes(x))
  const rowsByDay = new Map(okDays.map((x) => [x, []]))
  const leftOn = new Map()
  for (const p of people) {
    for (const x of okDays) { const o = p.rowOn(x); if (o) rowsByDay.get(x).push(row(p.id, x, o)) }
    if (p.leaves.length) leftOn.set(p.id, p.leaves)
  }
  return { rowsByDay, okDays, leftOn }
}
const signal = (res, key) => res.signals.find((s) => s.key === key)

describe('replay: constants', () => {
  it('hold the agreed values', () => {
    expect({ BAR, FOLLOW_DAYS, SHORT_FOLLOW_DAYS, LEAD_MIN_DAYS, LOST_SPAN_DAYS, LOST_SPAN_MIN_OK_DAYS, JUDGED_MIN_SHARE, MIN_MEMBERS, MIN_LEAVERS })
      .toEqual({ BAR: 2, FOLLOW_DAYS: 60, SHORT_FOLLOW_DAYS: 30, LEAD_MIN_DAYS: 14, LOST_SPAN_DAYS: 30, LOST_SPAN_MIN_OK_DAYS: 25, JUDGED_MIN_SHARE: 0.5, MIN_MEMBERS: 10, MIN_LEAVERS: 5 })
  })
})

describe('replay: the follow', () => {
  const leftWhenLeaving = (day) => replay(record([person((x) => (x === M0 ? {} : null), [day])])).base
  it('a leave on the Monday itself is not counted; day 60 is; day 61 is not', () => {
    expect(leftWhenLeaving(d(0)).left).toBe(0)
    expect(leftWhenLeaving(d(1)).left).toBe(1)
    expect(leftWhenLeaving(d(60)).left).toBe(1)
    expect(leftWhenLeaving(d(61)).left).toBe(0)
  })
  it('left within 30 days: day 30 is in, day 31 is out', () => {
    expect(leftWhenLeaving(d(30))).toMatchObject({ left30: 1, left: 1 })
    expect(leftWhenLeaving(d(31))).toMatchObject({ left30: 0, left: 1 })
  })
  it('a Monday with record through day 60 is not judged; through day 61 it is', () => {
    const people = crowd(3)
    expect(replay(record(people, { through: d(60) })).mondays).toEqual([])
    expect(replay(record(people, { through: d(61) })).mondays).toEqual([M0])
  })
  it('a Monday that is not itself an ok day is not judged', () => {
    expect(replay(record(crowd(3), { through: d(61), missing: [M0] })).mondays).toEqual([])
  })
})

describe('replay: lost', () => {
  /** one member active on the Monday, then whatever `after(k)` says on day k (null: no row) */
  const lostWith = (after, missing = []) => {
    const p = person((x) => {
      const k = Math.round((Date.parse(x) - Date.parse(M0)) / 86400000)
      return k === 0 ? {} : after(k)
    })
    return replay(record([p], { missing })).base
  }
  const behindFrom = (a, b) => (k) => (k >= a && k <= b ? { standing: 'behind' } : {})

  it('behind for 30 days running from day 1 is lost, and not left', () => {
    expect(lostWith(behindFrom(1, 30))).toMatchObject({ memberWeeks: 1, left: 0, lost: 1 })
  })
  it('a span may start on day 30, not on day 31', () => {
    expect(lostWith(behindFrom(30, 59)).lost).toBe(1)
    expect(lostWith(behindFrom(31, 60)).lost).toBe(0)
  })
  it('a span needs 25 ok days: 24 do not count, 25 do', () => {
    expect(lostWith(behindFrom(1, 30), span(d(2), d(7))).lost).toBe(0) // 6 missing: 24 ok
    expect(lostWith(behindFrom(1, 30), span(d(2), d(6))).lost).toBe(1) // 5 missing: 25 ok
  })
  it('a row naming standing unknown breaks the span', () => {
    expect(lostWith((k) => (k === 15 ? { standing: 'behind', unknown: ['standing'] } : behindFrom(1, 30)(k))).lost).toBe(0)
  })
  it('another standing breaks the span', () => {
    expect(lostWith((k) => (k === 15 ? { standing: 'paused' } : behindFrom(1, 30)(k))).lost).toBe(0)
  })
  it('a day with no row breaks the span', () => {
    expect(lostWith((k) => (k === 15 ? null : behindFrom(1, 30)(k))).lost).toBe(0)
  })
})

describe('replay: what a sign counts', () => {
  it('the hit rate is from those who left, never from those lost; a sign counts its lost', () => {
    const behind = (x) => (x === M0 ? ABSENT : x <= d(30) ? { standing: 'behind' } : null)
    const people = [
      ...crowd(5, { o: ABSENT, leaving: 5 }),
      ...Array.from({ length: 3 }, () => person(behind)), // lost, not left
      ...crowd(2, { o: ABSENT }),
      ...crowd(30, { leaving: 2 }),
    ]
    const res = replay(record(people))
    expect(signal(res, 'absent')).toMatchObject({ flagged: 10, left: 5, lost: 8, hitRate: 0.5 })
    expect(res.base).toMatchObject({ memberWeeks: 40, left: 7, lost: 10 })
  })

  it('one member flagged on eight Mondays is 8 member-weeks and 1 member', () => {
    const mondays = Array.from({ length: 8 }, (_, i) => d(7 * i))
    const people = [...crowd(1, { o: ABSENT, on: mondays, leaving: 1, leave: d(54) }), ...crowd(20, { on: mondays })]
    const res = replay(record(people, { through: d(49 + 61) }))
    expect(res.mondays).toEqual(mondays)
    expect(signal(res, 'absent')).toMatchObject({ judgedMondays: 8, flagged: 8, left: 8, members: 1, leavers: 1, perMonday: 1 })
    expect(res.base).toMatchObject({ memberWeeks: 168, members: 21, left: 8, leavers: 1 })
  })

  it('a sign is counted nowhere on a Monday it is not judged on', () => {
    const M1 = d(7)
    const flaggedLater = crowd(4, { on: [M0, M1], o: (x) => (x === M1 ? NO_SHOW : {}), leaving: 4, leave: d(27) })
    const unknownLater = crowd(6, { on: [M0, M1], o: (x) => (x === M1 ? NO_SHOW_UNKNOWN : {}) })
    const res = replay(record([...flaggedLater, ...unknownLater], { through: d(68) }))
    expect(res.mondays).toEqual([M0, M1])
    expect(signal(res, 'no_show')).toMatchObject({
      judgedMondays: 1, firstJudged: M0, lastJudged: M0, memberWeeks: 10, flagged: 0, members: 0, left: 0, leavers: 0,
      reach: { leavers: 4, flaggedInTime: 0 },
    })
    expect(res.perMonday.map((m) => m.flagged.no_show)).toEqual([0, null])
    expect(res.perMonday.map((m) => m.flagged.low_use)).toEqual([0, 4])
  })

  it('absent is not judged while a "since at least" date is under 30 days old, and is from the Monday it is 30', () => {
    const mondays = [d(0), d(7), d(14), d(21)]
    const people = crowd(30, { on: mondays, o: { ...ABSENT, member_since: d(-16), member_since_exact: false } })
    const res = replay(record(people, { through: d(21 + 61) }))
    expect(res.mondays).toEqual(mondays)
    expect(signal(res, 'absent')).toMatchObject({ judgedMondays: 2, firstJudged: d(14), lastJudged: d(21), flagged: 60, perMonday: 30, members: 30 })
    expect(res.perMonday.map((m) => m.flagged.absent)).toEqual([null, null, 30, 30])
  })

  it('times the base rate is against the base of the sign\'s own Mondays', () => {
    const M1 = d(7)
    const people = [
      ...crowd(10, { o: NO_SHOW, leaving: 5 }),
      ...crowd(10),
      ...crowd(20, { on: [M1], o: NO_SHOW_UNKNOWN, leaving: 15, leave: d(27) }),
    ]
    const res = replay(record(people, { through: d(68) }))
    expect(res.base.rate).toBe(0.5)
    expect(signal(res, 'no_show')).toMatchObject({ judgedMondays: 1, memberWeeks: 20, baseRate: 0.25, hitRate: 0.5, timesBase: 2, verdict: 'opens a flag' })
  })

  it('thresholds reach the rules', () => {
    const rec = record(crowd(12))
    expect(signal(replay(rec), 'low_use').flagged).toBe(0)
    expect(signal(replay({ ...rec, thresholds: { lowUseMax: 8 } }), 'low_use').flagged).toBe(12)
    expect(replay({ ...rec, thresholds: { lowUseMax: 8 } }).thresholds).toEqual({ ...DEFAULT_THRESHOLDS, lowUseMax: 8 })
  })

  it('a bad threshold throws before anything is counted', () => {
    const untouchable = { get: () => { throw new Error('counted') } }
    expect(() => replay({ rowsByDay: /** @type {any} */ (untouchable), okDays: [M0, d(61)], leftOn: new Map(), thresholds: { lowUseMax: -1 } })).toThrow(/^thresholds:/)
    expect(() => replay({ rowsByDay: new Map(), okDays: [], leftOn: new Map(), thresholds: { lowUseMaximum: 3 } })).toThrow(/^thresholds:/)
  })

  it('a row naming standing unknown is in the population and counted as such; so is an unknown booking', () => {
    const res = replay(record([
      ...crowd(1, { o: { unknown: ['standing'] } }),
      ...crowd(2, { o: { unknown: ['next_booking_on'] } }),
      ...crowd(3),
    ]))
    expect(res.base).toMatchObject({ memberWeeks: 6, standingUnknownWeeks: 1, bookingUnknownWeeks: 2 })
  })

  it('a paused or behind member is not in the population', () => {
    const res = replay(record([...crowd(2, { o: { standing: 'paused' } }), ...crowd(1, { o: { standing: 'behind' } }), ...crowd(1)]))
    expect(res.base.memberWeeks).toBe(1)
  })

  it('a sign is judged when half its rows can be judged, not under half', () => {
    const half = replay(record([...crowd(5), ...crowd(5, { o: NO_SHOW_UNKNOWN })]))
    expect(signal(half, 'no_show').judgedMondays).toBe(1)
    const under = replay(record([...crowd(4), ...crowd(6, { o: NO_SHOW_UNKNOWN })]))
    expect(signal(under, 'no_show').judgedMondays).toBe(0)
    const odd = replay(record([...crowd(1), ...crowd(2, { o: NO_SHOW_UNKNOWN })]))
    expect(signal(odd, 'no_show').judgedMondays).toBe(0)
  })

  it('a member-week another sign also tripped is left out of the sign\'s own figures, and leaning on it is said', () => {
    const people = [
      ...crowd(10, { o: { attended_30d: 0, attended_prev_30d: 8 }, leaving: 10 }), // absent and dropped
      ...crowd(10, { o: { attended_30d: 3, attended_prev_30d: 8 }, leaving: 1 }), // dropped (and low_use)
      ...crowd(30, { leaving: 1 }),
    ]
    const res = replay(record(people))
    expect(res.base.rate).toBe(12 / 50)
    const dropped = signal(res, 'dropped')
    expect(dropped).toMatchObject({ flagged: 20, left: 11, members: 20, leavers: 11, verdict: 'opens a flag', leansOnOthers: true })
    expect(dropped.alone).toMatchObject({ flagged: 10, left: 1, hitRate: 0.1 })
    expect(dropped.alone.timesBase).toBeCloseTo(0.1 / 0.24)
    const absent = signal(res, 'absent')
    expect(absent.alone).toMatchObject({ flagged: 10, left: 10 })
    expect(absent.leansOnOthers).toBe(false)
    expect(signal(res, 'leaving').alone).toBeNull()
    // low_use is "alone" for every flagged week: nothing else it tripped was absent or leaving
    expect(signal(res, 'low_use').alone).toMatchObject({ flagged: 10, left: 1 })
  })

  it('"also" is by the raw keys, even where the other sign is not judged that Monday', () => {
    // absent cannot be judged on most rows (a young "since at least" date), yet a row it trips is still not "alone" for dropped
    const people = [
      ...crowd(1, { o: { attended_30d: 0, attended_prev_30d: 8, member_since: '2026-06-01', member_since_exact: false }, leaving: 1 }),
      ...crowd(3, { o: { member_since: d(-10), member_since_exact: false } }),
    ]
    const res = replay(record(people))
    expect(signal(res, 'absent').judgedMondays).toBe(0)
    expect(signal(res, 'dropped')).toMatchObject({ flagged: 1, alone: { flagged: 0, left: 0 } })
  })
})

describe('replay: verdicts', () => {
  const absentWith = (absentees, leaving, regulars, regularsLeaving = 0) =>
    signal(replay(record([...crowd(absentees, { o: ABSENT, leaving }), ...crowd(regulars, { leaving: regularsLeaving })])), 'absent')

  it('fewer than 10 members flagged is too few to judge', () => {
    expect(absentWith(9, 9, 30)).toMatchObject({ members: 9, verdict: 'too few to judge' })
    expect(absentWith(10, 10, 30)).toMatchObject({ members: 10, verdict: 'opens a flag' })
  })
  it('over the bar, fewer than 5 members who left is too few to judge', () => {
    expect(absentWith(10, 4, 40)).toMatchObject({ leavers: 4, timesBase: 5, verdict: 'too few to judge' })
    expect(absentWith(10, 5, 40)).toMatchObject({ leavers: 5, verdict: 'opens a flag' })
  })
  it('exactly the bar opens a flag; just under is a second reason', () => {
    expect(absentWith(10, 5, 30, 5)).toMatchObject({ timesBase: 2, verdict: 'opens a flag' })
    const under = absentWith(10, 5, 30, 6)
    expect(under.timesBase).toBeLessThan(BAR)
    expect(under.verdict).toBe('second reason')
  })
  it('leaving is never held to the bar', () => {
    const res = replay(record([...crowd(1, { o: { leaving_on: d(10) } }), ...crowd(20)]))
    expect(signal(res, 'leaving')).toMatchObject({ members: 1, verdict: 'opens a flag (not subject to the bar)', leansOnOthers: false })
  })
  it('a sign with no judged Monday is not judged', () => {
    const res = replay(record(crowd(20, { o: NO_SHOW_UNKNOWN })))
    expect(signal(res, 'no_show')).toMatchObject({ judgedMondays: 0, firstJudged: null, lastJudged: null, baseRate: null, perMonday: null, verdict: 'not judged' })
  })
})

describe('replay: reach', () => {
  const reachWhenLeaving = (day) => {
    const res = replay(record([...crowd(1, { o: ABSENT, leaving: 1, leave: day }), ...crowd(20)]))
    return { absent: signal(res, 'absent').reach, any: res.reach.any }
  }
  it('a flag exactly 14 days before the leave counts; 13 days is no Monday in time at all', () => {
    expect(reachWhenLeaving(d(14))).toEqual({ absent: { leavers: 1, flaggedInTime: 1 }, any: { leavers: 1, flaggedInTime: 1 } })
    expect(reachWhenLeaving(d(13))).toEqual({ absent: { leavers: 0, flaggedInTime: 0 }, any: { leavers: 0, flaggedInTime: 0 } })
  })
  it('a flag 60 days before counts; 61 is no Monday in time at all', () => {
    expect(reachWhenLeaving(d(60))).toEqual({ absent: { leavers: 1, flaggedInTime: 1 }, any: { leavers: 1, flaggedInTime: 1 } })
    expect(reachWhenLeaving(d(61))).toEqual({ absent: { leavers: 0, flaggedInTime: 0 }, any: { leavers: 0, flaggedInTime: 0 } })
  })
  it('a leaver need not have been in any population', () => {
    const res = replay(record([...crowd(20), person(() => null, [d(30)])]))
    expect(res.reach.any).toEqual({ leavers: 1, flaggedInTime: 0 })
  })
  it("a sign's reach uses its own judged Mondays", () => {
    const M1 = d(7)
    const z = crowd(1, { on: [M0, M1], o: (x) => (x === M0 ? NO_SHOW_UNKNOWN : NO_SHOW), leaving: 1, leave: d(20) })
    const res = replay(record([...z, ...crowd(10, { on: [M0, M1], o: (x) => (x === M0 ? NO_SHOW_UNKNOWN : {}) })], { through: d(68) }))
    expect(signal(res, 'no_show')).toMatchObject({ judgedMondays: 1, firstJudged: M1 })
    expect(signal(res, 'no_show').reach).toEqual({ leavers: 0, flaggedInTime: 0 }) // d(20) is 13 days after M1
    expect(res.reach.any).toEqual({ leavers: 1, flaggedInTime: 0 })
  })
  it('opening counts only the signs that open a flag', () => {
    const res = replay(record([...crowd(10, { o: ABSENT, leaving: 5 }), ...crowd(10, { o: LOW, leaving: 1 }), ...crowd(20)]))
    expect(signal(res, 'absent').verdict).toBe('opens a flag')
    expect(signal(res, 'low_use').verdict).toBe('second reason')
    expect(res.reach).toEqual({
      from: d(14), to: d(60),
      any: { leavers: 6, flaggedInTime: 6 },
      opening: { keys: ['leaving', 'absent'], leavers: 6, flaggedInTime: 5 },
    })
    expect(signal(res, 'low_use').reach).toEqual({ leavers: 6, flaggedInTime: 1 })
  })
})

describe('replay: the result', () => {
  it('describes the record, each Monday and the base', () => {
    const res = replay(record([...crowd(3, { leaving: 1, leave: d(40) }), ...crowd(1, { o: { standing: 'paused' } })], { through: d(70), missing: [d(3), d(4)] }))
    expect(res.record).toEqual({ firstOk: M0, lastOk: d(70), okDays: 69, missingDays: 2 })
    expect(res.mondays).toEqual([M0, d(7)])
    expect(res.perMonday[0]).toMatchObject({ monday: M0, members: 3, left: 1, lost: 1 })
    expect(res.perMonday[1]).toMatchObject({ monday: d(7), members: 0, left: 0, lost: 0 })
    expect(Object.keys(res.perMonday[0].flagged)).toEqual([...SIGNAL_KEYS])
    expect(res.perMonday[1].flagged.absent).toBeNull() // no population: no sign judged
    expect(res.base).toMatchObject({ memberWeeks: 3, members: 3, left: 1, left30: 0, lost: 1, leavers: 1, rate: 1 / 3, lostRate: 1 / 3 })
  })

  it('an empty record: nothing throws and nothing is NaN', () => {
    const empty = replay({ rowsByDay: new Map(), okDays: [], leftOn: new Map([[cid(1), [M0]]]) })
    expect(empty.mondays).toEqual([])
    expect(empty.perMonday).toEqual([])
    expect(empty.record).toEqual({ firstOk: null, lastOk: null, okDays: 0, missingDays: 0 })
    expect(empty.base).toMatchObject({ memberWeeks: 0, members: 0, left: 0, rate: null, lostRate: null })
    expect(empty.reach).toEqual({ from: null, to: null, any: { leavers: 0, flaggedInTime: 0 }, opening: { keys: ['leaving'], leavers: 0, flaggedInTime: 0 } })
    expect(JSON.stringify(empty)).not.toMatch(/NaN/)
    const walk = (v) => (typeof v === 'number' ? expect(Number.isNaN(v)).toBe(false) : v && typeof v === 'object' ? Object.values(v).forEach(walk) : null)
    walk(empty)
    expect(() => renderReport(empty, { studioName: 'Studio A', generatedOn: '2026-12-20' })).not.toThrow()
  })
})

describe('renderReport', () => {
  const people = [...crowd(10, { o: ABSENT, leaving: 5 }), ...crowd(10, { o: LOW, leaving: 1 }), ...crowd(20)]
  const rec = record(people)
  const ids = people.map((p) => p.id)
  const res = replay(rec)
  const md = renderReport(res, { studioName: 'Studio A', generatedOn: '2026-12-20' })

  it('prints the thresholds, the record and the units', () => {
    for (const [key, value] of Object.entries(DEFAULT_THRESHOLDS)) expect(md).toContain(`| ${key} | ${value} |`)
    expect(md).toContain(M0)
    expect(md).toContain(d(61))
    expect(md).toContain('2026-12-20')
    expect(md).toMatch(/member-week is one active member on one Monday/)
    expect(md).toContain('| absent | 1 of 1 |')
  })

  it('prints no contact id', () => {
    expect(ids.length).toBe(40)
    for (const id of ids) expect(md).not.toContain(id)
    expect(md).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
    expect(md).not.toContain('NaN')
  })

  it('prints times the base rate to two places, beside its verdict', () => {
    const tweaked = { ...res, signals: res.signals.map((s) => (s.key === 'low_use' ? { ...s, timesBase: 1.96, verdict: 'second reason' } : s)) }
    expect(renderReport(tweaked, { studioName: 'Studio A', generatedOn: '2026-12-20' })).toMatch(/\| low_use \|.*\| 1\.96 \| second reason \|/)
  })

  it('a null is a dash', () => {
    const empty = replay({ rowsByDay: new Map(), okDays: [], leftOn: new Map() })
    const out = renderReport(empty, { studioName: 'Studio A', generatedOn: '2026-12-20' })
    expect(out).toContain('| absent | 0 of 0 | - | 0 | 0 of 0 (-) | 0 | - | - | not judged |')
    expect(out).not.toContain('NaN')
    expect(out).not.toContain('null')
  })

  it('names no studio but the one passed in', () => {
    for (const name of ['Hatch', 'Stillorgan', 'Glofox', 'un1t']) expect(md.toLowerCase()).not.toContain(name.toLowerCase())
    expect(renderReport(res, { studioName: 'Hatch Street', generatedOn: '2026-12-20' })).toContain('Hatch Street')
  })

  it('says what a sign needs when it was judged on fewer Mondays, for every sign', () => {
    const needs = signNeeds(DEFAULT_THRESHOLDS)
    for (const key of SIGNAL_KEYS) expect(typeof needs[key] === 'string' && needs[key].length > 10).toBe(true)
    const partial = replay(record([...crowd(10, { on: [M0, d(7)], o: (x) => (x === d(7) ? NO_SHOW_UNKNOWN : {}) })], { through: d(68) }))
    const out = renderReport(partial, { studioName: 'Studio A', generatedOn: '2026-12-20' })
    expect(out).toContain(`no_show was judged on 1 of 2 Mondays (first ${M0}, last ${M0})`)
    expect(out).toContain(needs.no_show)
    expect(md).not.toMatch(/was judged on \d+ of/)
  })

  it('each count line of what this run cannot say appears only when its count is above 0', () => {
    expect(md).not.toMatch(/standing was not on record/)
    expect(md).not.toMatch(/next booking was not on record/)
    expect(md).not.toMatch(/missing from the record/)
    expect(md).toMatch(/recommendation/)
    const gaps = replay(record([...crowd(2, { o: { unknown: ['standing', 'next_booking_on'] } }), ...crowd(1)], { missing: [d(3)] }))
    const out = renderReport(gaps, { studioName: 'Studio A', generatedOn: '2026-12-20' })
    expect(out).toMatch(/On 2 member-weeks the standing was not on record/)
    expect(out).toMatch(/On 2 member-weeks the next booking was not on record/)
    expect(out).toMatch(/1 day between the first and last day is missing from the record/)
  })
})
