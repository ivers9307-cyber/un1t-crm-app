import { describe, it, expect } from 'vitest'
import { BAR, replay, renderReport } from './replay.js'

const START = '2026-08-03'
const END = '2026-12-06'
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const allDays = () => { const out = []; for (let d = START; d <= END; d = addDays(d, 1)) out.push(d); return out }

const row = (id, day, o = {}) => ({
  contact_id: id, day, standing: 'active', leaving_on: null, cancel_requested_on: null, cycle_months: 1, period_end: null,
  member_since: '2026-03-01', member_since_exact: true, attended_30d: 8, attended_prev_30d: 8, attended_90d: 24,
  noshow_30d: 0, next_booking_on: null, unknown: [], ...o,
})

/** @param {{ regulars: number, absentees: number, lowUsers?: number }} p */
function record({ regulars, absentees, lowUsers = 0 }) {
  const okDays = allDays()
  const rowsByDay = new Map(okDays.map((d) => [d, []]))
  const leftOn = new Map()
  for (let i = 0; i < regulars; i += 1) for (const d of okDays) rowsByDay.get(d).push(row(`reg-${i}`, d))
  for (let i = 0; i < lowUsers; i += 1) for (const d of okDays) rowsByDay.get(d).push(row(`low-${i}`, d, { attended_30d: 2, attended_prev_30d: 2 }))
  for (let i = 0; i < absentees; i += 1) {
    for (const d of okDays) if (d <= '2026-08-23') rowsByDay.get(d).push(row(`abs-${i}`, d, { attended_30d: 0, attended_prev_30d: 0 }))
    leftOn.set(`abs-${i}`, ['2026-08-24'])
  }
  return { rowsByDay, okDays, leftOn }
}

/** one member with their own rows; standingOf(day) decides the row, null for none */
function oneMember(id, rowFor, leaves = []) {
  const okDays = allDays()
  const rowsByDay = new Map(okDays.map((d) => [d, []]))
  for (const d of okDays) { const r = rowFor(d); if (r) rowsByDay.get(d).push(r) }
  return { rowsByDay, okDays, leftOn: new Map(leaves.length ? [[id, leaves]] : []) }
}

const result = replay(record({ regulars: 8, absentees: 2 }))
const signal = (res, key) => res.signals.find((s) => s.key === key)

describe('replay', () => {
  it('only Mondays with 60 days of record after them are judged', () => {
    expect(result.mondays).toHaveLength(10)
    expect(result.mondays.at(-1)).toBe('2026-10-05')
  })

  it('the base rate is leavers over member-weeks', () => {
    expect(result.base).toMatchObject({ memberWeeks: 86, left: 6 })
    expect(result.base.rate).toBeCloseTo(6 / 86)
  })

  it('absent clears the bar and opens a flag once 20 member-weeks are flagged', () => {
    const absent = signal(result, 'absent')
    expect(absent).toMatchObject({ flagged: 6, left: 6, hitRate: 1 })
    expect(absent.timesBase).toBeGreaterThanOrEqual(BAR)
    expect(absent.verdict).toBe('not judged')
    expect(signal(replay(record({ regulars: 8, absentees: 8 })), 'absent').verdict).toBe('opens a flag')
  })

  it('a signal under twice the base rate is a second reason', () => {
    const low = signal(replay(record({ regulars: 8, absentees: 8, lowUsers: 3 })), 'low_use')
    expect(low).toMatchObject({ flagged: 30, left: 0, verdict: 'second reason' })
  })

  it('leaving is never held to the bar', () => {
    expect(signal(result, 'leaving').verdict).toBe('opens a flag (not subject to the bar)')
  })

  it('no_show is not judged on days that name it unknown', () => {
    const rec = record({ regulars: 8, absentees: 2 })
    for (const rows of rec.rowsByDay.values()) for (const r of rows) { r.noshow_30d = null; r.unknown = ['noshow_30d'] }
    expect(signal(replay(rec), 'no_show')).toMatchObject({ judgedWeeks: 0, verdict: 'not judged' })
    expect(signal(replay(rec), 'absent').judgedWeeks).toBe(10)
  })

  it('a field unknown on only some rows still lets the sign be judged', () => {
    const rec = record({ regulars: 8, absentees: 2 })
    rec.rowsByDay.get('2026-08-03')[0].unknown = ['period_end']
    expect(signal(replay(rec), 'renewal_due').judgedWeeks).toBe(10)
  })

  it('reach counts leavers flagged 14 to 60 days before, not the week before', () => {
    expect(result.reach).toEqual({ leavers: 2, flaggedInTime: 2 })
    const lateFlag = oneMember('late', (d) => (d > '2026-08-23' ? null : row('late', d, d >= '2026-08-17' ? { attended_30d: 0, attended_prev_30d: 0 } : {})), ['2026-08-24'])
    expect(replay(lateFlag).reach).toEqual({ leavers: 1, flaggedInTime: 0 })
  })

  it('a member behind for 30 days running counts as lost but not as left', () => {
    const locked = oneMember('lk', (d) => row('lk', d, { standing: d >= '2026-08-10' && d <= '2026-09-30' ? 'behind' : 'active' }))
    expect(replay(locked).base).toMatchObject({ memberWeeks: 2, left: 0, lost: 1 })
  })

  it('a gap in the behind days is not a 30-day span', () => {
    const gappy = oneMember('gp', (d) => row('gp', d, { standing: d >= '2026-08-10' && d <= '2026-09-30' && d !== '2026-08-25' ? 'behind' : 'active' }))
    // 10 Aug to 24 Aug is 15 days and 26 Aug to 30 Sep is 36 days: the second still spans 30
    expect(replay(gappy).base.lost).toBe(1)
    const short = oneMember('sh', (d) => row('sh', d, { standing: d >= '2026-08-10' && d <= '2026-08-30' ? 'behind' : 'active' }))
    expect(replay(short).base.lost).toBe(0)
  })

  it('a paused or behind member is not in the population', () => {
    expect(replay(oneMember('p', (d) => row('p', d, { standing: 'paused' }))).base.memberWeeks).toBe(0)
  })

  it('an empty record judges nothing and divides by nothing', () => {
    const empty = replay({ rowsByDay: new Map(), okDays: [], leftOn: new Map() })
    expect(empty.mondays).toEqual([])
    expect(empty.base).toMatchObject({ memberWeeks: 0, rate: null, lostRate: null })
    expect(empty.signals.every((s) => s.perMonday === null && s.hitRate === null && s.timesBase === null && !Number.isNaN(s.flagged))).toBe(true)
    expect(empty.reach).toEqual({ leavers: 0, flaggedInTime: 0 })
  })

  it('days that are not ok are tolerated in the middle of the record', () => {
    const rec = record({ regulars: 8, absentees: 2 })
    rec.okDays = rec.okDays.filter((d) => d !== '2026-08-12')
    rec.rowsByDay.delete('2026-08-12')
    expect(replay(rec).mondays).toHaveLength(10)
  })

  it('the report has counts and no contact id', () => {
    const md = renderReport(result, { studioName: 'Studio A', from: '2026-08-03', to: '2026-10-05', generatedOn: '2026-12-20' })
    expect(md).toContain('| absent |')
    expect(md).toContain('Studio A')
    expect(md).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
    expect(md).not.toContain('NaN')
  })

  it('the report shows a missing figure as a dash', () => {
    const empty = replay({ rowsByDay: new Map(), okDays: [], leftOn: new Map() })
    const md = renderReport(empty, { studioName: 'Studio A', from: '-', to: '-', generatedOn: '2026-12-20' })
    expect(md).toContain('| absent | 0 | - | 0 of 0 (-) | - | 0 | not judged |')
  })
})
