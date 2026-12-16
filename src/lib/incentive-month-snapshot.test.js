import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { monthSnapshot } from './incentive-month-snapshot.js'

// Made-up ids and round numbers.
const LOC = '00000000-0000-4000-8000-0000000000a1'
const LOC2 = '00000000-0000-4000-8000-0000000000a2'
const PLAN = '00000000-0000-4000-8000-000000000201'
const ORG = '00000000-0000-4000-8000-0000000000f1'
const ADMIN = '00000000-0000-4000-8000-000000000103'
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const iid = (n) => `00000000-0000-4000-8000-0000000007${String(n).padStart(2, '0')}`
const ZONE = 'UTC'

const TERMS = {
  base: 1000,
  base_rise: { amount: 100, condition: 'Example condition' },
  tiers: [
    { tier: 1, supplement: 100, thresholds: { [LOC]: 10, [LOC2]: 10 } },
    { tier: 2, supplement: 200, thresholds: { [LOC]: 20, [LOC2]: 20 } },
  ],
  kpi_max: 1000,
  kpis: [
    { key: 'cleanliness', weight: 0.3, scope: 'per_studio_half', direction: 'higher_better', threshold: 60, target: 80, stretch: 90 },
    { key: 'communication', weight: 0.3, scope: 'combined', direction: 'pass_fail' },
    { key: 'churn', weight: 0.4, scope: 'per_studio_half', direction: 'lower_better', threshold: 6, target: 4, stretch: 2 },
  ],
  debt: { per_milestone: 500, milestones: 5 },
}
const plan = { id: PLAN, organization_id: ORG, location_ids: [LOC, LOC2], starts_on: '2027-01-01', ends_on: null, status: 'active' }
const version = (over = {}) => ({ id: '00000000-0000-4000-8000-000000000301', plan_id: PLAN, effective_from: '2027-01-01', terms: TERMS, ...over })

const days = (from, to) => {
  const out = []
  for (let d = Date.parse(`${from}T00:00:00Z`); d <= Date.parse(`${to}T00:00:00Z`); d += 86400000) out.push(new Date(d).toISOString().slice(0, 10))
  return out
}
const runs = (loc, from, to) => days(from, to).map((day) => ({ location_id: loc, day, status: 'ok' }))
const roster = (loc, day, active, offset = 0) => Array.from({ length: active }, (_, i) => ({
  location_id: loc, contact_id: cid(offset + i + 1), day, platform: 'un1t_online', standing: 'active',
  member_since: '2020-01-01', member_since_exact: true, unknown: [],
}))
const input = (n, kind, location_id, period, value, over = {}) => ({
  id: iid(n), plan_id: PLAN, kind, location_id, period, value, reason: 'Example reason', entered_by: ADMIN,
  entered_at: '2027-02-02T10:00:00Z', ...over,
})
// January's entered KPIs, complete.
const januaryKpis = [
  input(1, 'cleanliness', LOC, '2027-01', { score: 80 }),
  input(2, 'cleanliness', LOC2, '2027-01', { score: 70 }),
  input(3, 'communication', null, '2027-01', { passed: true }),
]

/** January read cleanly at both studios: 30 members at LOC, 15 at LOC2, every day ok. */
function members({ failLocEnd = false } = {}) {
  const locRuns = runs(LOC, '2026-12-31', '2027-01-31').filter((r) => !(failLocEnd && r.day === '2027-01-31'))
  return {
    member_day_runs: [...locRuns, ...runs(LOC2, '2026-12-31', '2027-01-31')],
    member_days: [
      ...roster(LOC, '2026-12-31', 30), ...roster(LOC, '2027-01-31', 30),
      ...roster(LOC2, '2026-12-31', 15, 500), ...roster(LOC2, '2027-01-31', 15, 500),
    ],
    member_changes: [],
  }
}

function dbWith(tables, errors) {
  return createFakeDb({
    tables: {
      member_days: [], member_day_runs: [], member_changes: [], membership_transitions: [],
      incentive_plan_versions: [version()], incentive_inputs: [], incentive_month_results: [],
      locations: [{ id: LOC, timezone: ZONE }, { id: LOC2, timezone: ZONE }],
      ...tables,
    },
    ...(errors ? { errors } : {}),
  })
}
const zones = new Map([[LOC, ZONE], [LOC2, ZONE]])

describe('monthSnapshot', () => {
  it('names a figure the month-end record could not give as missing, and has no tier', async () => {
    const db = dbWith({ ...members({ failLocEnd: true }), incentive_inputs: januaryKpis })
    const snap = await monthSnapshot(db, plan, '2027-01-01', { zones })
    expect(snap.month).toBe('2027-01-01')
    expect(snap.figures[LOC].qualifying).toBeNull()
    expect(snap.figures[LOC].entered).toEqual([])
    expect(snap.figures[LOC2].qualifying).toBe(15)
    expect(snap.missing).toContainEqual({ kind: 'month_figure', location_id: LOC, measure: 'qualifying' })
    // The terms score churn, so the month's churn at that studio is missing too; arrears is not scored.
    expect(snap.missing).toContainEqual({ kind: 'month_figure', location_id: LOC, measure: 'churn' })
    expect(snap.missing.some((m) => m.measure === 'arrears')).toBe(false)
    expect(snap.missing.some((m) => m.location_id === LOC2)).toBe(false)
    expect(snap.tierReached).toBeNull()
    // The plan's first month pays tier 0 whatever its own month end reached.
    expect(snap.paidTier).toBe(0)
  })

  it('fills a figure from the latest month_figure entry and names it in entered', async () => {
    const db = dbWith({
      ...members({ failLocEnd: true }),
      incentive_inputs: [
        ...januaryKpis,
        input(10, 'month_figure', LOC, '2027-01', { measure: 'qualifying', value: 5 }, { entered_at: '2027-02-02T09:00:00Z' }),
        input(11, 'month_figure', LOC, '2027-01', { measure: 'qualifying', value: 25 }, { entered_at: '2027-02-02T11:00:00Z' }),
        input(12, 'month_figure', LOC, '2027-01', { measure: 'churn', value: 3 }),
      ],
    })
    const snap = await monthSnapshot(db, plan, '2027-01-01', { zones })
    expect(snap.figures[LOC].qualifying).toBe(25)
    expect(snap.figures[LOC].churnPct).toBe(3)
    expect(snap.figures[LOC].entered.sort()).toEqual(['churn', 'qualifying'])
    expect(snap.missing).toEqual([])
    // 25 at LOC and 15 at LOC2: tier 1 (tier 2 needs 20 at both).
    expect(snap.tierReached).toBe(1)
  })

  it('lists a monthly KPI the month\'s terms score and nobody entered', async () => {
    const db = dbWith({ ...members(), incentive_inputs: [januaryKpis[0], januaryKpis[2]] })
    const snap = await monthSnapshot(db, plan, '2027-01-01', { zones })
    expect(snap.missing).toEqual([{ kind: 'cleanliness', location_id: LOC2 }])
    expect(snap.kpis.cleanliness).toEqual({ [LOC]: 80, [LOC2]: null })
    expect(snap.kpis.communication).toBe(true)
    expect(snap.tierReached).toBe(1)
  })

  it('says a combined monthly KPI with no entry is missing with no studio', async () => {
    const db = dbWith({ ...members(), incentive_inputs: januaryKpis.slice(0, 2) })
    const snap = await monthSnapshot(db, plan, '2027-01-01', { zones })
    expect(snap.missing).toEqual([{ kind: 'communication', location_id: null }])
    expect(snap.kpis.communication).toBeNull()
  })

  it('works pay out with monthPayDue on the month\'s own terms', async () => {
    const febTerms = { ...TERMS, base: 2000, tiers: TERMS.tiers.map((t) => ({ ...t, supplement: t.supplement * 3 })) }
    const db = dbWith({
      member_day_runs: [...runs(LOC, '2027-01-31', '2027-02-28'), ...runs(LOC2, '2027-01-31', '2027-02-28')],
      member_days: [
        ...roster(LOC, '2027-01-31', 30), ...roster(LOC, '2027-02-28', 30),
        ...roster(LOC2, '2027-01-31', 30, 500), ...roster(LOC2, '2027-02-28', 30, 500),
      ],
      incentive_plan_versions: [version(), version({ id: '00000000-0000-4000-8000-000000000302', effective_from: '2027-02-01', terms: febTerms })],
      incentive_month_results: [{ plan_id: PLAN, month: '2027-01-01', status: 'locked', tier: 1 }],
      incentive_inputs: [
        input(1, 'cleanliness', LOC, '2027-02', { score: 80 }),
        input(2, 'cleanliness', LOC2, '2027-02', { score: 80 }),
        input(3, 'communication', null, '2027-02', { passed: true }),
        input(4, 'base_rise', null, 'plan', { delivered_on: '2027-01-15' }),
        // Milestone 1 confirmed in January (due February), milestone 2 late on 31 January UTC.
        input(5, 'debt_milestone', null, 'm1', { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }, { entered_at: '2027-01-20T10:00:00Z' }),
        input(6, 'debt_milestone', null, 'm2', { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }, { entered_at: '2027-01-31T23:30:00Z' }),
      ],
    })
    const snap = await monthSnapshot(db, plan, '2027-02-01', { zones })
    expect(snap.paidTier).toBe(1)
    expect(snap.tierReached).toBe(2)
    expect(snap.pay.lines).toEqual([
      { kind: 'base', label: 'Base', amount: 2100 },
      { kind: 'tier', label: 'Tier 1 supplement', amount: 300 },
      { kind: 'milestone', label: 'Debt milestone 1', amount: 500 },
      { kind: 'milestone', label: 'Debt milestone 2', amount: 500 },
    ])
    expect(snap.pay.total).toBe(3400)
  })

  it('dates a milestone by the studio day it was entered on, in the plan\'s zone', async () => {
    const tables = {
      member_day_runs: [...runs(LOC, '2027-01-31', '2027-02-28'), ...runs(LOC2, '2027-01-31', '2027-02-28')],
      member_days: [
        ...roster(LOC, '2027-01-31', 30), ...roster(LOC, '2027-02-28', 30),
        ...roster(LOC2, '2027-01-31', 30, 500), ...roster(LOC2, '2027-02-28', 30, 500),
      ],
      incentive_month_results: [{ plan_id: PLAN, month: '2027-01-01', status: 'locked', tier: 1 }],
      incentive_inputs: [
        input(1, 'cleanliness', LOC, '2027-02', { score: 80 }),
        input(2, 'cleanliness', LOC2, '2027-02', { score: 80 }),
        input(3, 'communication', null, '2027-02', { passed: true }),
        // 23:30 UTC on 31 January is already 1 February in a zone ahead of UTC: due March, not February.
        input(6, 'debt_milestone', null, 'm2', { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }, { entered_at: '2027-01-31T23:30:00Z' }),
      ],
    }
    const ahead = new Map([[LOC, 'Asia/Tokyo'], [LOC2, 'Asia/Tokyo']])
    const snap = await monthSnapshot(dbWith(tables), plan, '2027-02-01', { zones: ahead })
    expect(snap.pay.lines.some((l) => l.kind === 'milestone')).toBe(false)
    const march = await monthSnapshot(dbWith({
      ...tables,
      member_day_runs: [...runs(LOC, '2027-01-31', '2027-03-31'), ...runs(LOC2, '2027-01-31', '2027-03-31')],
      member_days: [...tables.member_days, ...roster(LOC, '2027-03-31', 30), ...roster(LOC2, '2027-03-31', 30, 500)],
      incentive_month_results: [...tables.incentive_month_results, { plan_id: PLAN, month: '2027-02-01', status: 'locked', tier: 2 }],
      incentive_inputs: [...tables.incentive_inputs.map((r) => ({ ...r, period: r.period === '2027-02' ? '2027-03' : r.period }))],
    }), plan, '2027-03-01', { zones: ahead })
    expect(march.pay.lines.filter((l) => l.kind === 'milestone')).toEqual([{ kind: 'milestone', label: 'Debt milestone 2', amount: 500 }])
  })

  it('takes a past month\'s tier from its stored result, and an unknown past month leaves the paid tier unknown', async () => {
    const tables = {
      member_day_runs: [...runs(LOC, '2027-01-31', '2027-02-28'), ...runs(LOC2, '2027-01-31', '2027-02-28')].filter((r) => !(r.location_id === LOC && r.day === '2027-01-31')),
      member_days: [
        ...roster(LOC, '2027-02-28', 30),
        ...roster(LOC2, '2027-01-31', 30, 500), ...roster(LOC2, '2027-02-28', 30, 500),
      ],
      incentive_inputs: [
        input(1, 'cleanliness', LOC, '2027-02', { score: 80 }),
        input(2, 'cleanliness', LOC2, '2027-02', { score: 80 }),
        input(3, 'communication', null, '2027-02', { passed: true }),
      ],
    }
    // January's month end at LOC could not be read and nothing was entered or stored: unknown.
    const unknown = await monthSnapshot(dbWith(tables), plan, '2027-02-01', { zones })
    expect(unknown.paidTier).toBeNull()
    expect(unknown.pay.total).toBeNull()
    // An entered January figure stands in for it.
    const entered = await monthSnapshot(dbWith({
      ...tables,
      incentive_inputs: [...tables.incentive_inputs, input(9, 'month_figure', LOC, '2027-01', { measure: 'qualifying', value: 25 })],
    }), plan, '2027-02-01', { zones })
    expect(entered.paidTier).toBe(2)
  })

  it('throws when the member record cannot be read', async () => {
    const db = dbWith({ ...members(), incentive_inputs: januaryKpis }, { member_days: { select: { message: 'boom' } } })
    await expect(monthSnapshot(db, plan, '2027-01-01', { zones })).rejects.toThrow()
  })

  it('throws when the entered figures cannot be read', async () => {
    const db = dbWith({ ...members() }, { incentive_inputs: { select: { message: 'boom' } } })
    await expect(monthSnapshot(db, plan, '2027-01-01', { zones })).rejects.toThrow()
  })

  it('refuses a month that is not a first day', async () => {
    await expect(monthSnapshot(dbWith({}), plan, '2027-01-15', { zones })).rejects.toThrow()
  })
})
