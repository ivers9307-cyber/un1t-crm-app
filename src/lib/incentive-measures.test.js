import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { monthFigures, attendance, loadPlanMeasures } from './incentive-measures.js'

const LOC = '00000000-0000-4000-8000-0000000000a1'
const LOC2 = '00000000-0000-4000-8000-0000000000a2'
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ZONE = 'Europe/Dublin'

const base = (over = {}) => ({
  member_days: [], member_day_runs: [], member_changes: [], trial_purchases: [], glofox_plan_purchases: [],
  glofox_trial_claims: [], un1t_transactions: [], contacts: [], class_bookings: [], class_occurrences: [],
  locations: [{ id: LOC, settings: {} }, { id: LOC2, settings: {} }], ...over,
})
const dbWith = (tables, errors) => createFakeDb({ tables: base(tables), ...(errors ? { errors } : {}) })
const run = (day, loc = LOC, status = 'ok') => ({ location_id: loc, day, status })
const days = (from, to) => {
  const out = []
  for (let d = Date.parse(`${from}T00:00:00Z`); d <= Date.parse(`${to}T00:00:00Z`); d += 86400000) out.push(new Date(d).toISOString().slice(0, 10))
  return out
}
const member = (n, day, over = {}) => ({
  location_id: LOC, contact_id: cid(n), day, platform: 'un1t_online', standing: 'active',
  member_since: '2020-01-01', member_since_exact: true, unknown: [], ...over,
})
/** 100 active members on `day` (n = 1..100) plus `behind` behind. */
const roster = (day, active, behind = 0) => [
  ...Array.from({ length: active }, (_, i) => member(i + 1, day)),
  ...Array.from({ length: behind }, (_, i) => member(1000 + i, day, { standing: 'behind' })),
]
const left = (n, occurred_on) => ({ location_id: LOC, contact_id: cid(n), kind: 'left', occurred_on, run_day: occurred_on })

describe('monthFigures', () => {
  it('works churn and arrears out of the start and end of the month', async () => {
    const db = dbWith({
      member_day_runs: days('2027-01-31', '2027-02-28').map((d) => run(d)),
      member_days: [...roster('2027-01-31', 100), ...roster('2027-02-28', 96, 12)],
      member_changes: [1, 2, 3, 4].map((n) => left(n, '2027-02-10')),
    })
    const f = await monthFigures(db, LOC, '2027-02-01', { zone: ZONE })
    expect(f).toMatchObject({ active: 96, behind: 12, qualifying: 96, cancellations: 4, churnPct: 4, arrearsPct: 12.5, provisional: false })
  })

  it('has no churn when the month-end day has no ok run, and no arrears when it is not readable', async () => {
    const db = dbWith({
      member_day_runs: days('2027-01-31', '2027-02-27').map((d) => run(d)),
      member_days: roster('2027-01-31', 100),
    })
    const f = await monthFigures(db, LOC, '2027-02-01', { zone: ZONE })
    expect(f).toMatchObject({ churnPct: null, arrearsPct: null, active: null, behind: null, qualifying: null, cancellations: null })
  })

  it('has no churn when the day before the month has no ok run', async () => {
    const db = dbWith({
      member_day_runs: days('2027-02-01', '2027-02-28').map((d) => run(d)),
      member_days: roster('2027-02-28', 50, 5),
    })
    const f = await monthFigures(db, LOC, '2027-02-01', { zone: ZONE })
    expect(f.churnPct).toBeNull()
    expect(f.arrearsPct).toBeCloseTo(10)
  })

  it('reads a month still running at the latest ok day and flags it provisional', async () => {
    const db = dbWith({
      member_day_runs: [...days('2027-01-31', '2027-02-09').map((d) => run(d)), run('2027-02-10', LOC, 'failed')],
      member_days: [...roster('2027-01-31', 100), ...roster('2027-02-09', 98, 2)],
      member_changes: [left(1, '2027-02-03'), left(2, '2027-02-04')],
    })
    const f = await monthFigures(db, LOC, '2027-02-01', { zone: ZONE, today: '2027-02-10' })
    expect(f).toMatchObject({ provisional: true, asOf: '2027-02-09', active: 98, behind: 2, cancellations: 2, churnPct: 2 })
  })

  it('answers null for every figure of a running month with no ok day yet', async () => {
    const f = await monthFigures(dbWith({}), LOC, '2027-02-01', { zone: ZONE, today: '2027-02-10' })
    expect(f).toMatchObject({ active: null, churnPct: null, provisional: true, asOf: null })
  })
})

describe('attendance', () => {
  const W = { fromIso: '2027-02-01T00:00:00.000Z', toIso: '2027-03-01T00:00:00.000Z' }
  const occ = (id, capacity, over = {}) => ({ location_id: LOC, glofox_event_id: id, source_platform: 'glofox', capacity, starts_at: '2027-02-05T09:00:00.000Z', cancelled_at: null, ...over })
  const booking = (id, event, attended = true, over = {}) => ({ location_id: LOC, glofox_event_id: event, source_platform: 'glofox', attended, starts_at: '2027-02-05T09:00:00.000Z', ...over })

  it('divides attended bookings by capacity, leaving null-capacity and cancelled classes out of both', async () => {
    const db = dbWith({
      class_occurrences: [occ('e1', 10), occ('e2', null), occ('e3', 10, { cancelled_at: '2027-02-04T00:00:00.000Z' }), occ('e4', 10, { starts_at: '2027-03-05T09:00:00.000Z' })],
      class_bookings: [
        booking('b1', 'e1'), booking('b2', 'e1'), booking('b3', 'e1', false),
        booking('b4', 'e2'), booking('b5', 'e3'),
        booking('b6', 'e4', true, { starts_at: '2027-03-05T09:00:00.000Z' }),
        { ...booking('b7', 'e1'), location_id: LOC2 },
      ].map((b, i) => ({ ...b, id: undefined, glofox_booking_id: `bk${i}` })),
    })
    expect(await attendance(db, LOC, W)).toEqual({ attended: 2, capacity: 10, pct: 20 })
  })

  it('has no pct when there is no capacity', async () => {
    expect(await attendance(dbWith({}), LOC, W)).toEqual({ attended: 0, capacity: 0, pct: null })
  })
})

describe('loadPlanMeasures', () => {
  const plan = { location_ids: [LOC, LOC2] }
  const ok = () => ({
    member_day_runs: days('2027-01-31', '2027-02-09').map((d) => run(d)),
    member_days: [
      ...roster('2027-01-31', 100), ...roster('2027-02-09', 98, 2),
    ],
    member_changes: [left(1, '2027-02-03'), left(2, '2027-02-04')],
  })

  it('answers every studio on the plan, null where it has no data, and flags the month provisional', async () => {
    const out = await loadPlanMeasures(dbWith(ok()), plan, { today: '2027-02-10', zone: ZONE })
    expect(out.month).toBe('2027-02-01')
    expect(out.quarter).toEqual({ from: '2027-01-01', to: '2027-03-31' })
    expect(Object.keys(out.byLocation).sort()).toEqual([LOC, LOC2].sort())
    expect(out.byLocation[LOC]).toMatchObject({ qualifying: 98, provisional: true, asOf: '2027-02-09', attendancePct: null, trialPct: null })
    // January is before any data: the quarter mean cannot be told.
    expect(out.byLocation[LOC].churnPct).toBeNull()
    expect(out.byLocation[LOC2]).toMatchObject({ qualifying: null, churnPct: null, arrearsPct: null, attendancePct: null, trialPct: null })
    expect(out.unknown).toEqual([])
  })

  it('takes the quarter mean of the months once each is known', async () => {
    const t = ok()
    t.member_day_runs.push(...days('2026-12-31', '2027-01-30').map((d) => run(d)))
    t.member_days.push(...roster('2026-12-31', 100))
    t.member_changes.push(left(5, '2027-01-15'), left(6, '2027-01-16'), left(7, '2027-01-17'), left(8, '2027-01-18'), left(9, '2027-01-19'), left(10, '2027-01-20'), left(11, '2027-01-21'), left(12, '2027-01-22'))
    const out = await loadPlanMeasures(dbWith(t), plan, { today: '2027-02-10', zone: ZONE })
    // Jan 8% (8 of 100), Feb-to-date 2% (2 of 100): mean 5. Arrears Jan 0%, Feb 2 of 98.
    expect(out.byLocation[LOC].churnPct).toBe(5)
    expect(out.byLocation[LOC].arrearsPct).toBeCloseTo(1.02, 2)
    // The raw counts behind the rates, so a combined KPI can pool them.
    // Churn and arrears keep each month's own counts so a combined KPI pools month by month.
    expect(out.byLocation[LOC].counts.churn).toEqual([{ num: 8, den: 100 }, { num: 2, den: 100 }])
    expect(out.byLocation[LOC].counts.arrears).toEqual([{ num: 0, den: 100 }, { num: 2, den: 98 }])
    expect(out.byLocation[LOC].counts.attendance).toEqual({ num: 0, den: 0 })
  })

  it('has no counts for a rate it could not read', async () => {
    const out = await loadPlanMeasures(dbWith(ok()), plan, { today: '2027-02-10', zone: ZONE })
    expect(out.byLocation[LOC].counts.churn).toBeNull()
    // No data at LOC2: the member rates are unknown; attendance and trials read fine and found none.
    expect(out.byLocation[LOC2].counts).toEqual({ churn: null, arrears: null, attendance: { num: 0, den: 0 }, trial: { num: 0, den: 0 } })
  })

  it('names a failed read in unknown and still answers the rest', async () => {
    const db = dbWith({ ...ok(), class_occurrences: [] }, { class_bookings: { select: { message: 'boom' } } })
    const out = await loadPlanMeasures(db, plan, { today: '2027-02-10', zone: ZONE })
    expect(out.unknown).toEqual([`attendance:${LOC}`, `attendance:${LOC2}`].sort())
    expect(out.byLocation[LOC].attendancePct).toBeNull()
    expect(out.byLocation[LOC].qualifying).toBe(98)
  })

  it('names a failed trial read and leaves its figure null, others still answer', async () => {
    const db = dbWith(ok(), { trial_purchases: { select: { message: 'boom' } } })
    const out = await loadPlanMeasures(db, plan, { today: '2027-02-10', zone: ZONE })
    expect(out.unknown).toEqual([`trial_conversion:${LOC}`, `trial_conversion:${LOC2}`].sort())
    expect(out.byLocation[LOC].trialPct).toBeNull()
    expect(out.byLocation[LOC].qualifying).toBe(98)
  })

  it('reads each studio on its own clock', async () => {
    const t = ok()
    t.locations = [{ id: LOC, timezone: 'Pacific/Auckland', settings: {} }, { id: LOC2, timezone: 'Europe/Dublin', settings: {} }]
    // 2027-02-09 20:00Z is already 10 Feb at Auckland, still 9 Feb in Dublin.
    const out = await loadPlanMeasures(dbWith(t), plan, { nowMs: Date.parse('2027-02-09T20:00:00Z') })
    expect(out.byLocation[LOC].month).toBe('2027-02-01')
    expect(out.byLocation[LOC].today).toBe('2027-02-10')
    expect(out.byLocation[LOC2].today).toBe('2027-02-09')
  })

  it('reads a pinned past quarter whole: its three months, and attendance through its last day', async () => {
    const t = {
      member_day_runs: days('2026-12-31', '2027-03-31').map((d) => run(d)),
      member_days: [...roster('2026-12-31', 100), ...roster('2027-01-31', 100), ...roster('2027-02-28', 100), ...roster('2027-03-31', 100)],
      class_occurrences: [{ location_id: LOC, glofox_event_id: 'e1', source_platform: 'glofox', capacity: 10, starts_at: '2027-03-31T18:00:00.000Z', cancelled_at: null }],
      class_bookings: [{ location_id: LOC, glofox_event_id: 'e1', source_platform: 'glofox', attended: true, starts_at: '2027-03-31T18:00:00.000Z', glofox_booking_id: 'bk1' }],
    }
    const out = await loadPlanMeasures(dbWith(t), plan, { today: '2027-04-10', zone: ZONE, quarter: '2027-Q1' })
    expect(out.quarter).toEqual({ from: '2027-01-01', to: '2027-03-31' })
    expect(out.month).toBe('2027-03-01')
    expect(out.byLocation[LOC]).toMatchObject({ provisional: false, asOf: '2027-03-31', month: '2027-03-01', qualifying: 100 })
    expect(out.byLocation[LOC].counts.attendance).toEqual({ num: 1, den: 10 })
    expect(out.byLocation[LOC].counts.churn).toHaveLength(3)
    // Without the pin the same day reads the quarter it falls in.
    const live = await loadPlanMeasures(dbWith(t), plan, { today: '2027-04-10', zone: ZONE })
    expect(live.quarter).toEqual({ from: '2027-04-01', to: '2027-06-30' })
  })

  it('reads a plan ending 15 November over October and November, attendance to the 15th (INCPLAN.3)', async () => {
    const nov = { location_ids: [LOC], starts_on: '2027-01-01', ends_on: '2027-11-15' }
    const occ = (id, starts_at) => ({ location_id: LOC, glofox_event_id: id, source_platform: 'glofox', capacity: 10, starts_at, cancelled_at: null })
    const booked = (id, starts_at) => ({ location_id: LOC, glofox_event_id: id, source_platform: 'glofox', attended: true, starts_at, glofox_booking_id: `bk-${id}` })
    const t = {
      member_day_runs: days('2027-09-30', '2027-12-31').map((d) => run(d)),
      member_days: [...roster('2027-09-30', 100), ...roster('2027-10-31', 100), ...roster('2027-11-30', 100), ...roster('2027-12-31', 100)],
      class_occurrences: [occ('in', '2027-11-15T18:00:00.000Z'), occ('out', '2027-11-16T09:00:00.000Z'), occ('dec', '2027-12-10T09:00:00.000Z')],
      class_bookings: [booked('in', '2027-11-15T18:00:00.000Z'), booked('out', '2027-11-16T09:00:00.000Z'), booked('dec', '2027-12-10T09:00:00.000Z')],
    }
    const out = await loadPlanMeasures(dbWith(t), nov, { today: '2028-01-10', zone: ZONE, quarter: '2027-Q4' })
    // Only the class on the plan's last day counts; December is outside the plan.
    expect(out.byLocation[LOC].counts.attendance).toEqual({ num: 1, den: 10 })
    expect(out.byLocation[LOC].counts.churn).toHaveLength(2)
    // The same quarter read while it is still running stops at the plan's last day too.
    const open = await loadPlanMeasures(dbWith(t), nov, { today: '2027-12-20', zone: ZONE })
    expect(open.byLocation[LOC].counts.attendance).toEqual({ num: 1, den: 10 })
    expect(open.byLocation[LOC].counts.churn).toHaveLength(2)
  })

  it('once a plan has ended, does not read the current month it no longer scores (INCPLAN.3)', async () => {
    const nov = { location_ids: [LOC], starts_on: '2027-01-01', ends_on: '2027-11-15' }
    const t = {
      member_day_runs: days('2027-09-30', '2027-11-30').map((d) => run(d)),
      member_days: [...roster('2027-09-30', 100), ...roster('2027-10-31', 100), ...roster('2027-11-30', 100)],
    }
    // 20 December: December's member record cannot be read, and the plan ended on 15 November.
    const december = ({ filters }) => (filters.some((f) => f.column === 'day' && f.value === '2027-12-01') ? { message: 'boom' } : null)
    const out = await loadPlanMeasures(dbWith(t, { member_day_runs: { select: december } }), nov, { today: '2027-12-20', zone: ZONE })
    expect(out.unknown).toEqual([])
    expect(out.byLocation[LOC].counts.churn).toEqual([{ num: 0, den: 100 }, { num: 0, den: 100 }])
    expect(out.byLocation[LOC].qualifying).toBeNull()
  })

  it('reads a plan starting 1 February over February and March only (INCPLAN.3)', async () => {
    const feb = { location_ids: [LOC], starts_on: '2027-02-01', ends_on: null }
    const occ = (id, starts_at) => ({ location_id: LOC, glofox_event_id: id, source_platform: 'glofox', capacity: 10, starts_at, cancelled_at: null })
    const booked = (id, starts_at) => ({ location_id: LOC, glofox_event_id: id, source_platform: 'glofox', attended: true, starts_at, glofox_booking_id: `bk-${id}` })
    const t = {
      member_day_runs: days('2027-01-31', '2027-03-31').map((d) => run(d)),
      // No run for 31 December: January could not be read, and it is not the plan's.
      member_days: [...roster('2027-01-31', 100), ...roster('2027-02-28', 100), ...roster('2027-03-31', 100)],
      class_occurrences: [occ('jan', '2027-01-20T09:00:00.000Z'), occ('feb', '2027-02-20T09:00:00.000Z')],
      class_bookings: [booked('jan', '2027-01-20T09:00:00.000Z')],
    }
    const out = await loadPlanMeasures(dbWith(t), feb, { today: '2027-04-10', zone: ZONE, quarter: '2027-Q1' })
    expect(out.byLocation[LOC].counts.churn).toEqual([{ num: 0, den: 100 }, { num: 0, den: 100 }])
    expect(out.byLocation[LOC].churnPct).toBe(0)
    expect(out.byLocation[LOC].counts.attendance).toEqual({ num: 0, den: 10 })
  })

  it('reads the studios\' zones when none is given', async () => {
    // no zone given: each studio's own is read, so the call answers
    const out = await loadPlanMeasures(dbWith({}), plan, { today: '2027-02-10' })
    expect(Object.keys(out.byLocation)).toHaveLength(2)
  })
})
