import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The month snapshot and the live measures have their own tests; here they answer what each test needs.
vi.mock('@/lib/incentive-month-snapshot', () => ({ monthSnapshot: vi.fn() }))
vi.mock('@/lib/incentive-measures', async () => {
  const actual = await vi.importActual('@/lib/incentive-measures')
  return { ...actual, loadPlanMeasures: vi.fn() }
})

import { randomUUID } from 'node:crypto'
import { monthSnapshot } from '@/lib/incentive-month-snapshot'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import { resetLocationZoneCache } from '@/lib/location-time'
import { writeInput } from '@/lib/incentive-inputs'
import { lockablePlans, lockMonth, lockQuarter, reopenPeriod } from './incentive-locks.js'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  ORG_A, ORG_B, LOC_1, LOC_2, LOC_X, OTHER, ADMIN, PLAN_1, PLAN_2, PLAN_B, planRow, versionRow,
} from '../../tests/helpers/incentive-routes.js'

// Made-up ids and round numbers.
const TERMS = {
  base: 1000,
  tiers: [{ tier: 1, supplement: 100, thresholds: { [LOC_1]: 10, [LOC_2]: 10, [LOC_X]: 10 } }],
  kpi_max: 1000,
  kpis: [
    { key: 'churn', weight: 0.5, scope: 'per_studio_half', direction: 'lower_better', threshold: 6, target: 4, stretch: 2 },
    { key: 'coaching', weight: 0.5, scope: 'combined', direction: 'pass_fail' },
  ],
}
const user = { id: ADMIN }
const plans = () => [
  planRow({ starts_on: '2027-01-01' }),
  planRow({ id: PLAN_2, profile_id: OTHER, location_ids: [LOC_1], starts_on: '2027-01-01' }),
  planRow({ id: PLAN_B, organization_id: ORG_B, location_ids: [LOC_X], starts_on: '2027-01-01' }),
]
const versions = () => [PLAN_1, PLAN_2, PLAN_B].map((plan_id, i) => versionRow({
  id: `00000000-0000-4000-8000-00000000030${i + 1}`, plan_id, effective_from: '2027-01-01', terms: TERMS,
}))
const studioFigures = { qualifying: 20, cancellations: 1, startActive: 50, churnPct: 2, active: 50, behind: 0, arrearsPct: 0, entered: [], notApplicable: [] }
const lockedMonth = (plan_id, month, locs = [LOC_1, LOC_2]) => ({
  id: randomUUID(), plan_id, month, status: 'locked', tier: 1,
  figures: { figures: Object.fromEntries(locs.map((l) => [l, studioFigures])), kpis: {}, tierReached: 1, paidTier: 1, lockedSupplement: 0 },
})
const input = (kind, period, value, over = {}) => ({
  id: randomUUID(), plan_id: PLAN_1, kind, location_id: null, period, value, reason: null, entered_by: ADMIN,
  entered_at: '2027-04-01T10:00:00Z', ...over,
})

/** The SQL functions (mig 918), as far as these tests lean on them. */
const rpc = {
  lock_incentive_period({ p_kind, p_period, p_rows, p_by, p_read_at }, db) {
    const table = p_kind === 'month' ? 'incentive_month_results' : 'incentive_quarter_results'
    const col = p_kind === 'month' ? 'month' : 'quarter'
    if (p_rows.length === 0) throw new Error('no plans')
    if (!p_read_at) throw new Error('read time is required')
    if (db.tables.incentive_inputs.some((r) => p_rows.some((x) => x.plan_id === r.plan_id) && Date.parse(r.entered_at) >= Date.parse(p_read_at))) {
      throw new Error('figures changed')
    }
    if (db.tables[table].some((r) => r[col] === p_period && r.status === 'locked' && p_rows.some((x) => x.plan_id === r.plan_id))) {
      throw new Error('already locked')
    }
    for (const x of p_rows) {
      db.tables[table] = db.tables[table].filter((r) => !(r.plan_id === x.plan_id && r[col] === p_period))
      db.tables[table].push({
        id: randomUUID(), plan_id: x.plan_id, [col]: p_period, status: 'locked', figures: x.figures,
        ...(p_kind === 'month' ? { tier: x.tier, pay: x.pay } : { total: x.total }),
        locked_by: p_by, updated_by: p_by,
      })
    }
    return p_rows.length
  },
  reopen_incentive_period({ p_kind, p_period, p_plan_ids, p_reason, p_by }, db) {
    const table = p_kind === 'month' ? 'incentive_month_results' : 'incentive_quarter_results'
    const col = p_kind === 'month' ? 'month' : 'quarter'
    if (!p_reason?.trim()) throw new Error('a reason is required')
    const rows = db.tables[table].filter((r) => r[col] === p_period && r.status === 'locked' && p_plan_ids.includes(r.plan_id))
    if (rows.length !== p_plan_ids.length) throw new Error('not locked')
    for (const r of rows) Object.assign(r, { status: 'provisional', reopen_reason: p_reason, updated_by: p_by })
    return rows.length
  },
}

function setup({ results = [], quarters = [], inputs = [], zones = {} } = {}) {
  const db = createFakeDb({
    tables: {
      incentive_plans: plans(),
      incentive_plan_versions: versions(),
      incentive_inputs: inputs,
      incentive_month_results: results,
      incentive_quarter_results: quarters,
      locations: [LOC_1, LOC_2, LOC_X].map((id) => ({ id, timezone: zones[id] ?? 'UTC' })),
    },
    rpc,
  })
  // A raised SQL error reaches supabase-js as { error: { message } }.
  const call = db.rpc.bind(db)
  db.rpc = async (name, args) => {
    try {
      return await call(name, args)
    } catch (err) {
      if (err.name === 'FakeDbSchemaError') throw err
      return { data: null, error: { message: err.message } }
    }
  }
  return db
}
const rpcCalls = (db, name) => db.calls.filter((c) => c.rpc === name)

const snapshotFor = (plan, month, over = {}) => ({
  month,
  figures: Object.fromEntries(plan.location_ids.map((l) => [l, studioFigures])),
  kpis: {},
  tierReached: 1,
  paidTier: 0,
  lockedSupplement: 0,
  pay: { lines: [{ kind: 'base', label: 'Base', amount: 1000 }], total: 1000 },
  missing: [],
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-01T10:00:00Z') })
  monthSnapshot.mockImplementation(async (_db, plan, month) => snapshotFor(plan, month))
})
afterEach(() => vi.useRealTimers())

describe('lockablePlans', () => {
  it('every plan of the organisation whose span holds the period, ended ones included', async () => {
    const db = setup()
    db.tables.incentive_plans.push(
      planRow({ id: '00000000-0000-4000-8000-000000000204', status: 'ended', ends_on: '2027-01-15', starts_on: '2026-06-01' }),
      planRow({ id: '00000000-0000-4000-8000-000000000205', status: 'ended', ends_on: '2026-12-31', starts_on: '2026-06-01' }),
      planRow({ id: '00000000-0000-4000-8000-000000000206', starts_on: '2027-02-01' }),
    )
    const ids = (await lockablePlans(db, ORG_A, 'month', '2027-01')).map((p) => p.id).sort()
    expect(ids).toEqual([PLAN_1, PLAN_2, '00000000-0000-4000-8000-000000000204'].sort())
    expect((await lockablePlans(db, ORG_A, 'quarter', '2027-Q1')).map((p) => p.id)).toContain('00000000-0000-4000-8000-000000000206')
  })
})

describe('lockMonth', () => {
  it('locks January for both plans of the organisation in one call, storing each snapshot', async () => {
    const db = setup()
    const out = await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    expect(out).toEqual({ ok: true, count: 2 })
    const calls = rpcCalls(db, 'lock_incentive_period')
    expect(calls).toHaveLength(1)
    expect(calls[0].args).toMatchObject({ p_kind: 'month', p_period: '2027-01-01', p_by: ADMIN })
    expect(calls[0].args.p_rows.map((r) => r.plan_id).sort()).toEqual([PLAN_1, PLAN_2].sort())
    const row = db.tables.incentive_month_results.find((r) => r.plan_id === PLAN_1)
    expect(row).toMatchObject({ status: 'locked', tier: 1, pay: { total: 1000 } })
    expect(row.figures).toEqual({ figures: { [LOC_1]: studioFigures, [LOC_2]: studioFigures }, kpis: {}, tierReached: 1, paidTier: 0, lockedSupplement: 0 })
    expect(row.figures).not.toHaveProperty('missing')
  })

  it('never touches a plan of another organisation', async () => {
    const db = setup()
    await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    expect(monthSnapshot.mock.calls.map((c) => c[1].id)).not.toContain(PLAN_B)
    expect(db.tables.incentive_month_results.some((r) => r.plan_id === PLAN_B)).toBe(false)
  })

  it('reads the entered figures inside the request and hands the snapshot the raw rows', async () => {
    const entered = input('month_figure', '2027-01', { measure: 'qualifying', value: 20 }, { location_id: LOC_1, reason: 'Example reason', entered_at: '2027-02-01T09:00:00Z' })
    const db = setup({ inputs: [entered] })
    await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    const opts = monthSnapshot.mock.calls[0][3]
    expect(Array.isArray(opts.inputs)).toBe(true)
    expect(opts.inputs.map((r) => r.id)).toEqual([entered.id])
    expect(db.calls.some((c) => c.table === 'incentive_inputs' && c.op === 'select')).toBe(true)
  })

  it('refuses February while January is not locked', async () => {
    vi.setSystemTime(new Date('2027-03-01T10:00:00Z'))
    const db = setup()
    const out = await lockMonth(db, { user, orgId: ORG_A, month: '2027-02' })
    expect(out).toMatchObject({ ok: false, status: 409, error: 'Lock January 2027 first' })
    expect(rpcCalls(db, 'lock_incentive_period')).toHaveLength(0)
  })

  it('locks a plan\'s first month without asking for the month before it', async () => {
    vi.setSystemTime(new Date('2027-03-01T10:00:00Z'))
    const db = setup({ results: [lockedMonth(PLAN_1, '2027-01-01'), lockedMonth(PLAN_2, '2027-01-01', [LOC_1])] })
    db.tables.incentive_plans.push(planRow({ id: '00000000-0000-4000-8000-000000000204', profile_id: '00000000-0000-4000-8000-000000000105', starts_on: '2027-02-01' }))
    db.tables.incentive_plan_versions.push(versionRow({ id: '00000000-0000-4000-8000-000000000304', plan_id: '00000000-0000-4000-8000-000000000204', effective_from: '2027-02-01', terms: TERMS }))
    expect(await lockMonth(db, { user, orgId: ORG_A, month: '2027-02' })).toEqual({ ok: true, count: 3 })
  })

  it('refuses with the list when a figure is missing, naming the plan', async () => {
    monthSnapshot.mockImplementation(async (_db, plan, month) => snapshotFor(plan, month, plan.id === PLAN_2
      ? { missing: [{ kind: 'month_figure', location_id: LOC_1, measure: 'qualifying' }], tierReached: null }
      : {}))
    const db = setup()
    const out = await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    expect(out).toEqual({
      ok: false, status: 422, error: 'Enter the missing figures first',
      missing: [{ plan_id: PLAN_2, kind: 'month_figure', location_id: LOC_1, measure: 'qualifying' }],
    })
    expect(rpcCalls(db, 'lock_incentive_period')).toHaveLength(0)
  })

  it('refuses rather than store a null tier or pay', async () => {
    monthSnapshot.mockImplementation(async (_db, plan, month) => snapshotFor(plan, month, { tierReached: null, pay: { lines: [], total: null } }))
    const db = setup()
    const out = await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    expect(out.status).toBe(422)
    expect(out.missing).toContainEqual({ plan_id: PLAN_1, kind: 'tier', location_id: null })
    expect(out.missing).toContainEqual({ plan_id: PLAN_1, kind: 'pay', location_id: null })
    expect(rpcCalls(db, 'lock_incentive_period')).toHaveLength(0)
  })

  it('refuses on the month\'s last day at a studio, though it has ended at the other', async () => {
    // 1 February 05:00 UTC is still 31 January in Los Angeles.
    vi.setSystemTime(new Date('2027-02-01T05:00:00Z'))
    const db = setup({ zones: { [LOC_2]: 'America/Los_Angeles' } })
    expect(await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })).toMatchObject({ ok: false, status: 422, error: 'That month has not ended yet' })
    vi.setSystemTime(new Date('2027-02-01T09:00:00Z'))
    resetLocationZoneCache()
    expect(await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })).toEqual({ ok: true, count: 2 })
  })

  it('answers 409 when already locked, and when a concurrent lock got there first', async () => {
    const db = setup({ results: [lockedMonth(PLAN_1, '2027-01-01'), lockedMonth(PLAN_2, '2027-01-01', [LOC_1])] })
    expect(await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })).toMatchObject({ status: 409, error: 'Already locked' })
    const raced = setup()
    raced.rpc = async () => ({ data: null, error: { message: 'already locked' } })
    expect(await lockMonth(raced, { user, orgId: ORG_A, month: '2027-01' })).toMatchObject({ status: 409, error: 'Already locked' })
  })

  it('answers 409 when a figure is entered after the read, and hands the lock its read time', async () => {
    const db = setup()
    // The snapshot is being built when an admin's entry lands: the lock must not leave it out.
    monthSnapshot.mockImplementation(async (_db, plan, month) => {
      if (plan.id === PLAN_1 && !db.tables.incentive_inputs.length) {
        db.tables.incentive_inputs.push(input('month_figure', '2027-01', { measure: 'qualifying', value: 20 }, {
          location_id: LOC_1, reason: 'Example reason', entered_at: new Date().toISOString(),
        }))
      }
      return snapshotFor(plan, month)
    })
    const out = await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    expect(out).toEqual({ ok: false, status: 409, error: 'Figures changed while locking — try again' })
    const readAt = rpcCalls(db, 'lock_incentive_period')[0].args.p_read_at
    expect(Date.parse(readAt)).toBeLessThanOrEqual(Date.now())
    expect(db.tables.incentive_month_results).toHaveLength(0)
    // Tried again a minute later, it reads the entry and locks.
    vi.setSystemTime(new Date('2027-02-01T10:01:00Z'))
    expect(await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })).toEqual({ ok: true, count: 2 })
  })

  it('an entry for a locked month is refused with "That month is locked"', async () => {
    const db = setup()
    await lockMonth(db, { user, orgId: ORG_A, month: '2027-01' })
    const plan = db.tables.incentive_plans.find((p) => p.id === PLAN_1)
    const out = await writeInput(db, {
      user, plan, today: '2027-02-01',
      body: { kind: 'month_figure', location_id: LOC_1, period: '2027-01', value: { measure: 'qualifying', value: 20 }, reason: 'Example reason' },
    })
    expect(out).toEqual({ status: 422, error: 'That month is locked' })
  })
})

describe('reopenPeriod', () => {
  it('needs a reason', async () => {
    const db = setup({ results: [lockedMonth(PLAN_1, '2027-01-01')] })
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'month', period: '2027-01', reason: '  ' }))
      .toMatchObject({ ok: false, status: 422, error: 'Say why it is reopened' })
    expect(rpcCalls(db, 'reopen_incentive_period')).toHaveLength(0)
  })

  it('refuses January while February is locked; reopens February for every plan locked in it', async () => {
    const db = setup({
      results: [
        lockedMonth(PLAN_1, '2027-01-01'), lockedMonth(PLAN_2, '2027-01-01', [LOC_1]),
        lockedMonth(PLAN_1, '2027-02-01'), lockedMonth(PLAN_2, '2027-02-01', [LOC_1]),
        lockedMonth(PLAN_B, '2027-03-01', [LOC_X]),
      ],
    })
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'month', period: '2027-01', reason: 'Example reason' }))
      .toMatchObject({ ok: false, status: 409, error: 'Reopen February 2027 first' })
    // Another organisation's later lock does not count, and its rows are never touched.
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'month', period: '2027-02', reason: 'Example reason' })).toEqual({ ok: true, count: 2 })
    expect(rpcCalls(db, 'reopen_incentive_period')[0].args).toMatchObject({ p_kind: 'month', p_period: '2027-02-01', p_reason: 'Example reason', p_by: ADMIN })
    expect(rpcCalls(db, 'reopen_incentive_period')[0].args.p_plan_ids.sort()).toEqual([PLAN_1, PLAN_2].sort())
    expect(db.tables.incentive_month_results.find((r) => r.plan_id === PLAN_B).status).toBe('locked')
  })

  it('refuses a month that is not locked', async () => {
    const db = setup()
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'month', period: '2027-01', reason: 'Example reason' }))
      .toMatchObject({ status: 409, error: 'That month is not locked' })
  })

  it('refuses February inside a locked Q1; the quarter reopens first', async () => {
    const months = ['2027-01-01', '2027-02-01', '2027-03-01']
    const db = setup({
      results: months.flatMap((m) => [lockedMonth(PLAN_1, m), lockedMonth(PLAN_2, m, [LOC_1])]),
      quarters: [PLAN_1, PLAN_2].map((plan_id) => ({ id: randomUUID(), plan_id, quarter: '2027-Q1', status: 'locked', figures: {}, total: 100 })),
    })
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'month', period: '2027-02', reason: 'Example reason' }))
      .toMatchObject({ status: 409, error: 'Reopen Q1 2027 first' })
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'quarter', period: '2027-Q1', reason: 'Example reason' })).toEqual({ ok: true, count: 2 })
    expect(await reopenPeriod(db, { user, orgId: ORG_A, kind: 'month', period: '2027-02', reason: 'Example reason' }))
      .toMatchObject({ status: 409, error: 'Reopen March 2027 first' })
  })
})

describe('lockQuarter', () => {
  const months = ['2027-01-01', '2027-02-01', '2027-03-01']
  const gate = () => input('profit_gate', '2027-Q1', { minimum: 100, result: 200 })
  const coaching = (plan_id = PLAN_1) => input('coaching', '2027-Q1', { passed: true }, { plan_id })
  const liveFailed = (plan) => ({
    month: '2027-03-01',
    quarter: { from: '2027-01-01', to: '2027-03-31' },
    // The live member read failed: the stored months answer for it.
    byLocation: Object.fromEntries(plan.location_ids.map((l) => [l, {
      qualifying: null, churnPct: null, arrearsPct: null, attendancePct: null, trialPct: null,
      counts: { churn: null, arrears: null, attendance: null, trial: null },
    }])),
    unknown: plan.location_ids.map((l) => `members:${l}:2027-01`),
  })

  beforeEach(() => {
    vi.setSystemTime(new Date('2027-04-02T10:00:00Z'))
    loadPlanMeasures.mockImplementation(async (_db, plan) => liveFailed(plan))
  })

  it('refuses until March is locked, then until the profit gate is entered, then stores the total', async () => {
    const db = setup({
      results: months.slice(0, 2).flatMap((m) => [lockedMonth(PLAN_1, m), lockedMonth(PLAN_2, m, [LOC_1])]),
      inputs: [coaching(), coaching(PLAN_2)],
    })
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })).toMatchObject({ ok: false, status: 409, error: 'Lock March 2027 first' })

    expect(await lockMonth(db, { user, orgId: ORG_A, month: '2027-03' })).toEqual({ ok: true, count: 2 })
    const noGate = await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })
    expect(noGate).toMatchObject({ ok: false, status: 422, error: 'Enter the missing figures first' })
    expect(noGate.missing).toEqual([
      { plan_id: PLAN_1, kind: 'profit_gate', location_id: null },
      { plan_id: PLAN_2, kind: 'profit_gate', location_id: null },
    ])
    expect(rpcCalls(db, 'lock_incentive_period')).toHaveLength(1)

    // January to March are locked, and the gate is still taken: it is judged by the quarter's lock.
    const plan = db.tables.incentive_plans.find((p) => p.id === PLAN_1)
    const gateBody = { kind: 'profit_gate', period: '2027-Q1', value: { minimum: 100, result: 200 } }
    const entered = await writeInput(db, { user, plan, today: '2027-04-02', body: gateBody })
    expect(entered.status).toBe(201)
    expect(entered.data.map((r) => r.plan_id).sort()).toEqual([PLAN_1, PLAN_2].sort())

    vi.setSystemTime(new Date('2027-04-02T10:05:00Z'))
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })).toEqual({ ok: true, count: 2 })
    const call = rpcCalls(db, 'lock_incentive_period')[1].args
    expect(call).toMatchObject({ p_kind: 'quarter', p_period: '2027-Q1', p_by: ADMIN })
    const row = db.tables.incentive_quarter_results.find((r) => r.plan_id === PLAN_1)
    // Churn 2% at both studios every month (the stored months: stretch), coaching passed.
    expect(row.total).toBe(1100)
    expect(row.figures.quarter_total).toBe(1100)
    expect(row.figures.kpis.find((k) => k.key === 'churn').values).toEqual({ [LOC_1]: 2, [LOC_2]: 2 })
    expect(row.figures.profit_gate).toEqual({ passed: true })
    expect(JSON.stringify(row.figures)).not.toContain('minimum')
    expect(db.tables.incentive_quarter_results.some((r) => r.plan_id === PLAN_B)).toBe(false)

    // Q1 locked: a new gate figure is refused.
    const again = await writeInput(db, { user, plan, today: '2027-04-02', body: { ...gateBody, reason: 'Example reason' } })
    expect(again).toEqual({ status: 422, error: 'That quarter is locked' })
  })

  it('leaves a not-applicable month out of the quarter\'s churn', async () => {
    const na = { ...studioFigures, cancellations: 0, startActive: 0, churnPct: null, notApplicable: ['churn'] }
    const withNa = (plan_id, month) => {
      const row = lockedMonth(plan_id, month, plan_id === PLAN_1 ? [LOC_1, LOC_2] : [LOC_1])
      if (plan_id === PLAN_1 && month === '2027-02-01') row.figures.figures[LOC_2] = na
      return row
    }
    const db = setup({
      results: months.flatMap((m) => [withNa(PLAN_1, m), withNa(PLAN_2, m)]),
      inputs: [gate(), { ...gate(), id: randomUUID(), plan_id: PLAN_2 }, coaching(), coaching(PLAN_2)],
    })
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })).toEqual({ ok: true, count: 2 })
    const churn = db.tables.incentive_quarter_results.find((r) => r.plan_id === PLAN_1).figures.kpis.find((k) => k.key === 'churn')
    // LOC_2's churn is over January and March only.
    expect(churn.values).toEqual({ [LOC_1]: 2, [LOC_2]: 2 })
    expect(churn.left_out).toBe(false)
  })

  it('leaves churn out at a studio whose three months were all not applicable, and the quarter locks', async () => {
    const na = { ...studioFigures, cancellations: 0, startActive: 0, churnPct: null, notApplicable: ['churn'] }
    const db = setup({
      results: months.flatMap((m) => {
        const row = lockedMonth(PLAN_1, m)
        row.figures.figures[LOC_2] = na
        return [row, lockedMonth(PLAN_2, m, [LOC_1])]
      }),
      inputs: [gate(), { ...gate(), id: randomUUID(), plan_id: PLAN_2 }, coaching(), coaching(PLAN_2)],
    })
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })).toEqual({ ok: true, count: 2 })
    const row = db.tables.incentive_quarter_results.find((r) => r.plan_id === PLAN_1)
    const churn = row.figures.kpis.find((k) => k.key === 'churn')
    // LOC_2 is left out: LOC_1 carries the whole churn share, so the total is as with both at stretch.
    expect(churn.values).toEqual({ [LOC_1]: 2 })
    expect(row.total).toBe(1100)
  })

  it('leaves a combined churn out of the quarter when the pool had nobody every month', async () => {
    const combined = { ...TERMS, kpis: TERMS.kpis.map((k) => (k.key === 'churn' ? { ...k, scope: 'combined' } : k)) }
    const na = { ...studioFigures, cancellations: 0, startActive: 0, churnPct: null, notApplicable: ['churn'] }
    const db = setup({
      results: months.flatMap((m) => {
        const a = lockedMonth(PLAN_1, m)
        a.figures.figures = { [LOC_1]: na, [LOC_2]: na }
        const b = lockedMonth(PLAN_2, m, [LOC_1])
        b.figures.figures = { [LOC_1]: na }
        return [a, b]
      }),
      inputs: [gate(), { ...gate(), id: randomUUID(), plan_id: PLAN_2 }, coaching(), coaching(PLAN_2)],
    })
    db.tables.incentive_plan_versions = db.tables.incentive_plan_versions.map((v) => ({ ...v, terms: combined }))
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })).toEqual({ ok: true, count: 2 })
    const row = db.tables.incentive_quarter_results.find((r) => r.plan_id === PLAN_1)
    expect(row.figures.kpis.find((k) => k.key === 'churn').left_out).toBe(true)
    // Coaching passed carries the whole pot.
    expect(row.total).toBe(1000)
  })

  it('answers 503 when a live read failed, not "missing figures"', async () => {
    loadPlanMeasures.mockImplementation(async (_db, plan) => ({ ...liveFailed(plan), unknown: [`attendance:${LOC_1}`] }))
    const db = setup({
      results: months.flatMap((m) => [lockedMonth(PLAN_1, m), lockedMonth(PLAN_2, m, [LOC_1])]),
      inputs: [gate(), { ...gate(), id: randomUUID(), plan_id: PLAN_2 }, coaching(), coaching(PLAN_2)],
    })
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' }))
      .toEqual({ ok: false, status: 503, error: 'Could not read attendance — try again' })
    expect(rpcCalls(db, 'lock_incentive_period')).toHaveLength(0)
  })

  it('names a scored figure still unknown', async () => {
    const db = setup({
      results: months.flatMap((m) => [lockedMonth(PLAN_1, m), lockedMonth(PLAN_2, m, [LOC_1])]),
      inputs: [gate(), { ...gate(), id: randomUUID(), plan_id: PLAN_2 }, coaching(PLAN_2)],
    })
    const out = await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })
    expect(out.missing).toEqual([{ plan_id: PLAN_1, kind: 'coaching', location_id: null }])
  })

  it('refuses before the quarter has ended at every studio', async () => {
    vi.setSystemTime(new Date('2027-03-31T10:00:00Z'))
    const db = setup()
    expect(await lockQuarter(db, { user, orgId: ORG_A, quarter: '2027-Q1' })).toMatchObject({ status: 422, error: 'That quarter has not ended yet' })
  })
})
