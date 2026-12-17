import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/incentive-month-snapshot', () => ({ monthSnapshot: vi.fn() }))
vi.mock('@/lib/log', async () => {
  const actual = await vi.importActual('@/lib/log')
  return { ...actual, logError: vi.fn() }
})
vi.mock('@/lib/incentive-locks', async () => {
  const actual = await vi.importActual('@/lib/incentive-locks')
  return { ...actual, scoreQuarterFromMonths: vi.fn() }
})

import { monthSnapshot } from '@/lib/incentive-month-snapshot'
import { logError } from '@/lib/log'
import { scoreQuarterFromMonths } from '@/lib/incentive-locks'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { latestInputs } from '@/lib/incentive-inputs'
import { needsYouItems, loadNeedsYou, lockCandidates, loadPlanOutstanding } from './incentive-needs-you.js'

// Made-up ids and round figures.
const rid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORG = rid(1)
const A = rid(11)
const B = rid(12)
const PLAN = rid(201)
const PLAN_2 = rid(202)
const ADMIN = rid(901)
const names = { [A]: 'Studio A', [B]: 'Studio B' }

const KPIS = [
  { key: 'cleanliness', weight: 0.25, scope: 'combined', direction: 'higher_better', threshold: 70, target: 80, stretch: 90 },
  { key: 'coaching', weight: 0.25, scope: 'per_studio_half', direction: 'pass_fail' },
  { key: 'communication', weight: 0.25, scope: 'combined', direction: 'pass_fail' },
  { key: 'events', weight: 0.25, scope: 'per_studio_half', direction: 'higher_better', threshold: 10, target: 20, stretch: 30 },
]
const terms = (over = {}) => ({ base: 1000, kpi_max: 600, tiers: [], kpis: KPIS, ...over })
const version = (planId, effective_from, t = terms(), n = 1) => ({ id: rid(300 + n), plan_id: planId, effective_from, terms: t, created_at: '2026-01-01T00:00:00Z' })
const plan = (over = {}) => ({
  id: PLAN, organization_id: ORG, profile_id: rid(101), location_ids: [A, B], starts_on: '2026-10-01', ends_on: null, status: 'active', ...over,
})

let seq = 0
const entered = (kind, period, location_id = null, planId = PLAN) => ({
  id: rid(700 + (++seq)), plan_id: planId, kind, location_id, period, value: {}, entered_at: '2026-12-02T10:00:00Z',
})

const run = (over = {}) => {
  const p = over.plan || plan()
  return needsYouItems({
    plan: p,
    versions: over.versions || [version(p.id, '2026-10-01')],
    inputs: latestInputs(over.rows || []),
    today: over.today || '2027-02-01',
    eventsByLocation: over.events || {},
    studioNames: names,
  })
}
const find = (items, kind, period, loc = null) => items.find((i) => i.kind === kind && i.period === period && i.location_id === loc)

describe('needsYouItems', () => {
  it('does not ask for January cleanliness on 31 January, and does from 1 February', () => {
    expect(find(run({ today: '2027-01-31' }), 'cleanliness', '2027-01')).toBeUndefined()
    const item = find(run({ today: '2027-02-01' }), 'cleanliness', '2027-01')
    expect(item).toMatchObject({ plan_id: PLAN, kind: 'cleanliness', location_id: null, period: '2027-01', due_since: '2027-02-01' })
    expect(item.label).toBe('Cleanliness, January 2027')
  })

  it('asks for Q1 coaching per studio from 1 April, with the studio named', () => {
    const p = plan({ starts_on: '2027-01-01' })
    const v = [version(PLAN, '2027-01-01')]
    expect(find(run({ plan: p, versions: v, today: '2027-03-31' }), 'coaching', '2027-Q1', A)).toBeUndefined()
    const items = run({ plan: p, versions: v, today: '2027-04-01' })
    expect(find(items, 'coaching', '2027-Q1', A).label).toBe('Coaching standards, Studio A, Q1 2027')
    expect(find(items, 'coaching', '2027-Q1', B)).toBeTruthy()
    expect(find(items, 'coaching', '2027-Q1', null)).toBeUndefined()
    expect(find(items, 'profit_gate', '2027-Q1').label).toBe('Profit check, Q1 2027')
    expect(find(items, 'profit_gate', '2027-Q1').due_since).toBe('2027-04-01')
  })

  it('asks for the cost of a counted event after its day, not on it', () => {
    const events = { [A]: [{ id: rid(801), name: 'Test Race', race_date: '2027-01-10', host_id: null, status: 'published' }] }
    expect(find(run({ events, today: '2027-01-10' }), 'event_cost', `event:${rid(801)}`, A)).toBeUndefined()
    const item = find(run({ events, today: '2027-01-11' }), 'event_cost', `event:${rid(801)}`, A)
    expect(item.due_since).toBe('2027-01-11')
    expect(item.label).toBe('Event cost, Test Race, Studio A, 10 January 2027')
  })

  it('does not ask about a host event, an unpublished one, or one outside the plan', () => {
    const events = {
      [A]: [
        { id: rid(802), name: 'Host Race', race_date: '2027-01-10', host_id: rid(55), status: 'published' },
        { id: rid(803), name: 'Draft Race', race_date: '2027-01-10', host_id: null, status: 'draft' },
        { id: rid(804), name: 'Early Race', race_date: '2026-09-10', host_id: null, status: 'published' },
      ],
    }
    expect(run({ events }).filter((i) => i.kind === 'event_cost')).toEqual([])
  })

  it('drops an item once its figure is entered', () => {
    const rows = [entered('cleanliness', '2027-01')]
    expect(find(run({ rows }), 'cleanliness', '2027-01')).toBeUndefined()
    expect(find(run({ rows }), 'cleanliness', '2026-12')).toBeTruthy()
    const done = [entered('coaching', '2026-Q4', A)]
    expect(find(run({ rows: done }), 'coaching', '2026-Q4', A)).toBeUndefined()
    expect(find(run({ rows: done }), 'coaching', '2026-Q4', B)).toBeTruthy()
  })

  it('has no item for a KPI that is not in that period\'s terms', () => {
    const noClean = terms({ kpis: KPIS.filter((k) => k.key !== 'cleanliness') })
    const versions = [version(PLAN, '2026-10-01', noClean, 1), version(PLAN, '2027-01-01', terms(), 2)]
    const items = run({ versions, today: '2027-03-01' })
    expect(find(items, 'cleanliness', '2026-11')).toBeUndefined()
    expect(find(items, 'cleanliness', '2027-01')).toBeTruthy()
    expect(find(run({ versions: [version(PLAN, '2026-10-01', noClean)], today: '2027-03-01' }), 'cleanliness', '2027-01')).toBeUndefined()
  })

  it('has no item for a period outside the plan\'s span', () => {
    const p = plan({ starts_on: '2026-11-15', ends_on: '2027-01-31', status: 'active' })
    const items = run({ plan: p, today: '2027-01-20' })
    expect(find(items, 'cleanliness', '2026-10')).toBeUndefined()
    expect(find(items, 'cleanliness', '2026-11')).toBeTruthy()
    expect(find(items, 'cleanliness', '2027-02')).toBeUndefined()
  })

  it('asks a plan ending 15 November for October and November only (INCPLAN.3)', () => {
    const p = plan({ starts_on: '2026-10-01', ends_on: '2026-11-15' })
    const items = run({ plan: p, today: '2027-01-05' })
    expect(find(items, 'communication', '2026-10')).toBeTruthy()
    expect(find(items, 'communication', '2026-11')).toBeTruthy()
    expect(find(items, 'communication', '2026-12')).toBeUndefined()
    expect(find(items, 'cleanliness', '2026-12')).toBeUndefined()
  })

  it('offers to lock Q1 of a plan starting 1 February once February and March are locked (INCPLAN.3)', () => {
    const p = plan({ starts_on: '2027-02-01' })
    const zones = new Map([[A, 'Europe/Dublin'], [B, 'Europe/Dublin']])
    const args = { plans: [p], lockedQuarters: new Set(), zones, nowMs: Date.parse('2027-04-10T12:00:00Z'), today: '2027-04-10' }
    expect(lockCandidates({ ...args, lockedMonths: new Set([`${PLAN}|2027-02-01`]) }).quarter).toBeNull()
    const out = lockCandidates({ ...args, lockedMonths: new Set([`${PLAN}|2027-02-01`, `${PLAN}|2027-03-01`]) })
    expect(out.quarter).toMatchObject({ period: '2027-Q1', last: '2027-03-31' })
  })

  it('keeps asking an ended plan for its periods inside the span, and nothing after it', () => {
    const debt = { milestones: 2, target: 1000 }
    for (const p of [plan({ ends_on: '2026-12-31' }), plan({ status: 'ended', ends_on: '2026-12-31' })]) {
      const items = run({ plan: p, versions: [version(PLAN, '2026-10-01', terms({ debt }))], today: '2027-01-05' })
      expect(find(items, 'cleanliness', '2026-12')).toMatchObject({ due_since: '2027-01-01' })
      expect(find(items, 'coaching', '2026-Q4', A)).toBeTruthy()
      expect(find(items, 'profit_gate', '2026-Q4')).toBeTruthy()
      expect(items.some((i) => i.period >= '2027')).toBe(false)
      // A plan-wide figure: the route no longer takes one for an ended plan.
      expect(find(items, 'debt_opening', 'plan')).toBeUndefined()
    }
    expect(run({ plan: plan({ status: 'ended', ends_on: null }) })).toEqual([])
  })

  it('lists what the quarter\'s first-day terms score, when a version starts mid-quarter', () => {
    // From 1 November cleanliness is per studio and coaching gone: Q4 keeps October's terms.
    const nov = terms({ kpis: KPIS.filter((k) => k.key !== 'coaching').map((k) => (k.key === 'cleanliness' ? { ...k, scope: 'per_studio_half' } : k)) })
    const versions = [version(PLAN, '2026-10-01', terms(), 1), version(PLAN, '2026-11-01', nov, 2)]
    const items = run({ versions, today: '2027-01-05' })
    expect(find(items, 'cleanliness', '2026-11')).toBeTruthy()
    expect(find(items, 'cleanliness', '2026-11', A)).toBeUndefined()
    expect(find(items, 'coaching', '2026-Q4', A)).toBeTruthy()
    const events = { [A]: [{ id: rid(805), name: 'Test Race', race_date: '2026-12-05', host_id: null, status: 'published' }] }
    const noEvents = terms({ kpis: KPIS.filter((k) => k.key !== 'events') })
    expect(find(run({ versions: [version(PLAN, '2026-10-01', terms(), 1), version(PLAN, '2026-11-01', noEvents, 2)], events, today: '2027-01-05' }), 'event_cost', `event:${rid(805)}`, A)).toBeTruthy()
  })

  it('still asks for an ending plan', () => {
    const items = run({ plan: plan({ ends_on: '2027-03-31' }), today: '2027-02-01' })
    expect(find(items, 'cleanliness', '2027-01')).toBeTruthy()
  })

  it('asks for the opening debt from the plan start when the terms have debt', () => {
    const debt = { milestones: 2, target: 1000 }
    expect(find(run(), 'debt_opening', 'plan')).toBeUndefined()
    const items = run({ versions: [version(PLAN, '2026-10-01', terms({ debt }))] })
    expect(find(items, 'debt_opening', 'plan')).toMatchObject({ due_since: '2026-10-01', label: 'Opening debt figure' })
    const done = run({ versions: [version(PLAN, '2026-10-01', terms({ debt }))], rows: [entered('debt_opening', 'plan')] })
    expect(find(done, 'debt_opening', 'plan')).toBeUndefined()
  })

  it('lists the oldest first', () => {
    const items = run({ today: '2027-02-01' })
    const days = items.map((i) => i.due_since)
    expect(days).toEqual([...days].sort())
  })

  it('never puts a figure in a label', () => {
    for (const i of run({ today: '2027-05-01' })) expect(i.label).not.toMatch(/[€%]|\d+\.\d/)
  })
})

// A month with every figure: nothing missing, a tier and a pay to store.
const fullSnapshot = (month) => ({ month, missing: [], tierReached: 0, paidTier: 0, pay: { lines: [], total: 1000 } })
// A quarter with every figure its lock scores.
const fullQuarter = (key) => ({ key, kpis: [], unknown: [], profit_gate: { passed: true }, quarter_total: 500 })
beforeEach(() => {
  monthSnapshot.mockReset()
  monthSnapshot.mockImplementation(async (_db, _plan, month) => fullSnapshot(month))
  scoreQuarterFromMonths.mockReset()
  scoreQuarterFromMonths.mockImplementation(async (_db, _plan, { quarter }) => fullQuarter(quarter))
})

describe('loadNeedsYou', () => {
  const adminUser = { id: ADMIN, isMaster: false, orgAdminOrgIds: [ORG], locations: [{ id: A, organization_id: ORG }], activeLocation: { id: A, organization_id: ORG }, rolesByLocation: {} }
  const ownerUser = { id: rid(902), isMaster: false, orgAdminOrgIds: [], employment_type: 'fte', locations: [{ id: A, organization_id: ORG }, { id: B, organization_id: ORG }], activeLocation: { id: A, organization_id: ORG }, rolesByLocation: { [A]: 'owner', [B]: 'owner' } }
  const planRow = (over = {}) => ({ ...plan(), created_by: null, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', ...over })
  const dbWith = (extra = {}, errors = {}) => createFakeDb({
    tables: {
      locations: [{ id: A, name: 'Studio A', organization_id: ORG, timezone: 'Europe/Dublin' }, { id: B, name: 'Studio B', organization_id: ORG, timezone: 'Europe/Dublin' }],
      incentive_plans: [planRow()],
      incentive_plan_versions: [version(PLAN, '2026-10-01')],
      incentive_inputs: [],
      race_events: [],
      ...extra,
    },
    errors,
  })
  // A fixed clock: planToday reads Date.now().
  const withToday = async (iso, fn) => {
    const real = Date.now
    Date.now = () => Date.parse(`${iso}T12:00:00Z`)
    try { return await fn() } finally { Date.now = real }
  }

  it('gives an organisation admin the items', async () => {
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith(), adminUser))
    expect(find(items, 'cleanliness', '2027-01')).toBeTruthy()
    expect(find(items, 'coaching', '2026-Q4', A).label).toBe('Coaching standards, Studio A, Q4 2026')
  })

  it('gives an owner who is not an admin an empty list, not an error', async () => {
    expect(await withToday('2027-02-01', () => loadNeedsYou(dbWith(), ownerUser))).toEqual([])
    expect(await loadNeedsYou(dbWith(), null)).toEqual([])
  })

  it('lists a shared figure once for two plans, and drops it once every plan has it', async () => {
    const two = {
      incentive_plans: [planRow(), planRow({ id: PLAN_2, profile_id: rid(102) })],
      incentive_plan_versions: [version(PLAN, '2026-10-01'), version(PLAN_2, '2026-10-01', terms(), 2)],
    }
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith(two), adminUser))
    expect(items.filter((i) => i.kind === 'cleanliness' && i.period === '2027-01')).toHaveLength(1)
    // a coaching figure is per plan, so both plans ask
    expect(items.filter((i) => i.kind === 'coaching' && i.period === '2026-Q4' && i.location_id === A)).toHaveLength(2)
    const withRows = { ...two, incentive_inputs: [entered('cleanliness', '2027-01', null, PLAN), entered('cleanliness', '2027-01', null, PLAN_2)] }
    const after = await withToday('2027-02-01', () => loadNeedsYou(dbWith(withRows), adminUser))
    expect(after.filter((i) => i.kind === 'cleanliness' && i.period === '2027-01')).toHaveLength(0)
    // one plan missing it still asks, once: that plan would otherwise stay unscored
    const partial = { ...two, incentive_inputs: [entered('cleanliness', '2027-01', null, PLAN)] }
    const some = await withToday('2027-02-01', () => loadNeedsYou(dbWith(partial), adminUser))
    expect(some.filter((i) => i.kind === 'cleanliness' && i.period === '2027-01')).toHaveLength(1)
  })

  it('lists a combined figure for another organisation, and for another set of studios, separately', async () => {
    const ORG_2 = rid(2)
    const C = rid(13)
    const clean = (items) => items.filter((i) => i.kind === 'cleanliness' && i.period === '2027-01')
    const otherOrg = {
      locations: [{ id: A, name: 'Studio A', organization_id: ORG, timezone: 'Europe/Dublin' }, { id: B, name: 'Studio B', organization_id: ORG, timezone: 'Europe/Dublin' }, { id: C, name: 'Studio C', organization_id: ORG_2, timezone: 'Europe/Dublin' }],
      incentive_plans: [planRow(), planRow({ id: PLAN_2, organization_id: ORG_2, location_ids: [C] })],
      incentive_plan_versions: [version(PLAN, '2026-10-01'), version(PLAN_2, '2026-10-01', terms(), 2)],
    }
    const both = { ...adminUser, orgAdminOrgIds: [ORG, ORG_2] }
    expect(clean(await withToday('2027-02-01', () => loadNeedsYou(dbWith(otherOrg), both)))).toHaveLength(2)
    const otherSet = { ...otherOrg, incentive_plans: [planRow(), planRow({ id: PLAN_2, location_ids: [A] })] }
    expect(clean(await withToday('2027-02-01', () => loadNeedsYou(dbWith(otherSet), adminUser)))).toHaveLength(2)
  })

  it('still lists December for a plan that ended on 31 December', async () => {
    const ended = { incentive_plans: [planRow({ status: 'ended', ends_on: '2026-12-31' })] }
    const items = await withToday('2027-01-05', () => loadNeedsYou(dbWith(ended), adminUser))
    expect(find(items, 'cleanliness', '2026-12')).toBeTruthy()
    expect(find(items, 'coaching', '2026-Q4', A)).toBeTruthy()
  })

  it('asks for the cost of an event read from race_events', async () => {
    const race = [{ id: rid(801), location_id: A, name: 'Test Race', race_date: '2027-01-10', host_id: null, status: 'published' }]
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith({ race_events: race }), adminUser))
    expect(find(items, 'event_cost', `event:${rid(801)}`, A)).toBeTruthy()
  })

  it('throws when a read fails, so the page can say so rather than "Nothing needs you"', async () => {
    await expect(withToday('2027-02-01', () => loadNeedsYou(dbWith({}, { incentive_inputs: { select: { message: 'boom' } } }), adminUser))).rejects.toThrow()
  })
})

describe('loadNeedsYou, the locks (INCPLAN.3)', () => {
  const adminUser = { id: ADMIN, isMaster: false, orgAdminOrgIds: [ORG], locations: [{ id: A, organization_id: ORG }], activeLocation: { id: A, organization_id: ORG }, rolesByLocation: {} }
  const planRow = (over = {}) => ({ ...plan({ starts_on: '2027-01-01' }), created_by: null, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z', ...over })
  let n = 0
  const lockedMonth = (planId, month) => ({ id: rid(1000 + (++n)), plan_id: planId, month, status: 'locked', tier: 0, figures: {}, pay: { lines: [], total: 1000 } })
  const lockedQuarter = (planId, quarter) => ({ id: rid(1100 + (++n)), plan_id: planId, quarter, status: 'locked', figures: {}, total: 500 })
  const two = {
    incentive_plans: [planRow(), planRow({ id: PLAN_2, profile_id: rid(102) })],
    incentive_plan_versions: [version(PLAN, '2027-01-01'), version(PLAN_2, '2027-01-01', terms(), 2)],
  }
  const dbWith = (extra = {}) => createFakeDb({
    tables: {
      locations: [{ id: A, name: 'Studio A', organization_id: ORG, timezone: 'Europe/Dublin' }, { id: B, name: 'Studio B', organization_id: ORG, timezone: 'Europe/Dublin' }],
      incentive_inputs: [],
      race_events: [],
      incentive_month_results: [],
      incentive_quarter_results: [],
      profiles: [{ id: rid(101), full_name: 'Test Person' }, { id: rid(102), full_name: 'Other Person' }],
      ...two,
      ...extra,
    },
  })
  const withToday = async (iso, fn) => {
    const real = Date.now
    Date.now = () => Date.parse(`${iso}T12:00:00Z`)
    try { return await fn() } finally { Date.now = real }
  }
  const locks = (items) => items.filter((i) => i.kind === 'lock_month' || i.kind === 'lock_quarter')

  it('lists "Lock January" once for the organisation once January has ended with nothing missing', async () => {
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith(), adminUser))
    expect(locks(items)).toEqual([expect.objectContaining({
      kind: 'lock_month', period: '2027-01', organization_id: ORG, label: 'Lock January 2027', due_since: '2027-02-01',
    })])
    // One snapshot per plan, for January only, worked out with the rows already read and never stored.
    expect(monthSnapshot).toHaveBeenCalledTimes(2)
    expect(monthSnapshot.mock.calls.map(([, p, m]) => [p.id, m]).sort()).toEqual([[PLAN, '2027-01-01'], [PLAN_2, '2027-01-01']])
    expect(Array.isArray(monthSnapshot.mock.calls[0][3].inputs)).toBe(true)
  })

  it('a month snapshot that throws holds "Lock January" back and logs it; the rest of Needs you still answers', async () => {
    monthSnapshot.mockImplementation(async (_db, p, month) => {
      if (p.id === PLAN) throw new Error('boom')
      return fullSnapshot(month)
    })
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith(), adminUser))
    expect(Array.isArray(items)).toBe(true)
    expect(locks(items)).toEqual([])
    expect(logError).toHaveBeenCalledWith('incentive-needs-you', 'month snapshot failed', expect.objectContaining({ plan_id: PLAN }))
  })

  it('lists nothing to lock on January\'s last day', async () => {
    const items = await withToday('2027-01-31', () => loadNeedsYou(dbWith(), adminUser))
    expect(locks(items)).toEqual([])
    expect(monthSnapshot).not.toHaveBeenCalled()
  })

  it('lists the missing month-end figure instead of the lock while one is missing', async () => {
    monthSnapshot.mockImplementation(async (_db, p, month) => (p.id === PLAN
      ? { ...fullSnapshot(month), tierReached: null, missing: [{ kind: 'month_figure', location_id: B, measure: 'qualifying' }] }
      : fullSnapshot(month)))
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith(), adminUser))
    expect(locks(items)).toEqual([])
    const fig = items.filter((i) => i.kind === 'month_figure')
    expect(fig).toEqual([expect.objectContaining({ plan_id: PLAN, location_id: B, period: '2027-01', measure: 'qualifying', due_since: '2027-02-01' })])
    expect(fig[0].label).toBe('Month-end figure, Test Person, qualifying members, Studio B, January 2027')
  })

  it('a missing monthly KPI also holds the lock (its own item asks for it)', async () => {
    monthSnapshot.mockImplementation(async (_db, _p, month) => ({ ...fullSnapshot(month), missing: [{ kind: 'cleanliness', location_id: null }] }))
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith(), adminUser))
    expect(locks(items)).toEqual([])
    expect(items.filter((i) => i.kind === 'month_figure')).toEqual([])
    expect(find(items, 'cleanliness', '2027-01')).toBeTruthy()
  })

  it('asks for the month the other plan has not locked yet, once, and snapshots only that plan', async () => {
    const items = await withToday('2027-02-01', () => loadNeedsYou(dbWith({ incentive_month_results: [lockedMonth(PLAN, '2027-01-01')] }), adminUser))
    expect(locks(items).map((i) => [i.kind, i.period, i.plan_id])).toEqual([['lock_month', '2027-01', PLAN_2]])
    expect(monthSnapshot.mock.calls.map(([, p]) => p.id)).toEqual([PLAN_2])
  })

  it('once January is locked for every plan, lists nothing until February has ended, then February', async () => {
    const jan = { incentive_month_results: [lockedMonth(PLAN, '2027-01-01'), lockedMonth(PLAN_2, '2027-01-01')] }
    expect(locks(await withToday('2027-02-20', () => loadNeedsYou(dbWith(jan), adminUser)))).toEqual([])
    expect(locks(await withToday('2027-03-01', () => loadNeedsYou(dbWith(jan), adminUser))).map((i) => i.period)).toEqual(['2027-02'])
  })

  it('lists "Lock Q1" once its three months are locked and it has ended, and not before March is locked', async () => {
    const months = (list) => ({ incentive_month_results: [PLAN, PLAN_2].flatMap((p) => list.map((m) => lockedMonth(p, m))) })
    const upToFeb = await withToday('2027-04-01', () => loadNeedsYou(dbWith(months(['2027-01-01', '2027-02-01'])), adminUser))
    expect(locks(upToFeb).map((i) => [i.kind, i.period])).toEqual([['lock_month', '2027-03']])
    const all = await withToday('2027-04-01', () => loadNeedsYou(dbWith(months(['2027-01-01', '2027-02-01', '2027-03-01'])), adminUser))
    expect(locks(all)).toEqual([expect.objectContaining({ kind: 'lock_quarter', period: '2027-Q1', organization_id: ORG, label: 'Lock Q1 2027', due_since: '2027-04-01' })])
    const locked = {
      ...months(['2027-01-01', '2027-02-01', '2027-03-01']),
      incentive_quarter_results: [lockedQuarter(PLAN, '2027-Q1'), lockedQuarter(PLAN_2, '2027-Q1')],
    }
    expect(locks(await withToday('2027-04-01', () => loadNeedsYou(dbWith(locked), adminUser)))).toEqual([])
  })

  it('holds "Lock Q1" back while a figure its lock scores is missing, and asks for that figure instead', async () => {
    const months = { incentive_month_results: [PLAN, PLAN_2].flatMap((p) => ['2027-01-01', '2027-02-01', '2027-03-01'].map((m) => lockedMonth(p, m))) }
    scoreQuarterFromMonths.mockImplementation(async (_db, p, { quarter }) => (p.id === PLAN_2
      ? { ...fullQuarter(quarter), profit_gate: { passed: null }, quarter_total: null }
      : fullQuarter(quarter)))
    const items = await withToday('2027-04-01', () => loadNeedsYou(dbWith(months), adminUser))
    expect(locks(items)).toEqual([])
    expect(find(items, 'profit_gate', '2027-Q1')).toBeTruthy()
    // A read that fails holds it back too, and the list still answers.
    scoreQuarterFromMonths.mockRejectedValue(new Error('boom'))
    expect(locks(await withToday('2027-04-01', () => loadNeedsYou(dbWith(months), adminUser)))).toEqual([])
  })

  it('throws when the stored results cannot be read', async () => {
    const db = createFakeDb({
      tables: { locations: [{ id: A, name: 'Studio A', organization_id: ORG, timezone: 'Europe/Dublin' }, { id: B, name: 'Studio B', organization_id: ORG, timezone: 'Europe/Dublin' }], ...two },
      errors: { incentive_quarter_results: { select: { message: 'boom' } } },
    })
    await expect(withToday('2027-02-01', () => loadNeedsYou(db, adminUser))).rejects.toThrow(/quarter results/)
  })
})

describe('loadPlanOutstanding (INCPLAN.3)', () => {
  const adminUser = { id: ADMIN, isMaster: false, orgAdminOrgIds: [ORG], locations: [{ id: A, organization_id: ORG }], activeLocation: { id: A, organization_id: ORG }, rolesByLocation: {} }
  const ownerUser = { ...adminUser, orgAdminOrgIds: [], rolesByLocation: { [A]: 'owner' } }
  const planRow = (over = {}) => ({ ...plan(), created_by: null, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', ...over })
  const P1 = planRow()
  const P2 = planRow({ id: PLAN_2, profile_id: rid(102) })
  let n = 0
  const lockedMonth = (planId, month) => ({ id: rid(1200 + (++n)), plan_id: planId, month, status: 'locked', tier: 0, figures: {}, pay: { lines: [], total: 1000 } })
  const dbWith = (extra = {}) => createFakeDb({
    tables: {
      locations: [{ id: A, name: 'Studio A', organization_id: ORG, timezone: 'UTC' }, { id: B, name: 'Studio B', organization_id: ORG, timezone: 'UTC' }],
      incentive_plans: [P1, P2],
      incentive_plan_versions: [version(PLAN, '2026-10-01'), version(PLAN_2, '2026-10-01', terms(), 2)],
      incentive_inputs: [],
      race_events: [],
      incentive_month_results: [],
      incentive_quarter_results: [],
      profiles: [{ id: rid(101), full_name: 'Test Person' }, { id: rid(102), full_name: 'Other Person' }],
      ...extra,
    },
  })
  const at = (iso) => ({ nowMs: Date.parse(`${iso}T12:00:00Z`) })
  const withToday = async (iso, fn) => {
    const real = Date.now
    Date.now = () => Date.parse(`${iso}T12:00:00Z`)
    try { return await fn() } finally { Date.now = real }
  }

  it('gives a shared earlier figure to every plan it goes to, not only the first', async () => {
    const db = dbWith()
    for (const p of [P1, P2]) {
      const items = await withToday('2027-02-01', () => loadPlanOutstanding(db, adminUser, p, at('2027-02-01')))
      expect(find(items, 'profit_gate', '2026-Q4'), p.id).toMatchObject({ plan_id: p.id })
      expect(items.every((i) => i.plan_id === p.id)).toBe(true)
    }
    // No quarter is scored and no lock is listed: the lock panel has those.
    expect(scoreQuarterFromMonths).not.toHaveBeenCalled()
  })

  it('asks for a month-end count only while this plan is open in the next lockable month', async () => {
    monthSnapshot.mockImplementation(async (_db, _p, month) => ({ ...fullSnapshot(month), tierReached: null, missing: [{ kind: 'month_figure', location_id: B, measure: 'active' }] }))
    const autumn = ['2026-10-01', '2026-11-01', '2026-12-01']
    const db = dbWith({ incentive_month_results: [...autumn.map((m) => lockedMonth(PLAN, m)), ...autumn.map((m) => lockedMonth(PLAN_2, m))] })
    const items = await withToday('2027-02-01', () => loadPlanOutstanding(db, adminUser, P1, at('2027-02-01')))
    expect(items.filter((i) => i.kind === 'month_figure')).toEqual([expect.objectContaining({ plan_id: PLAN, period: '2027-01', location_id: B, measure: 'active' })])
    expect(monthSnapshot.mock.calls.map(([, p, m]) => [p.id, m])).toEqual([[PLAN, '2027-01-01']])
    expect(items.some((i) => i.kind === 'lock_month' || i.kind === 'lock_quarter')).toBe(false)

    // January locked for this plan only: the other plan is still open, this one has nothing to snapshot.
    monthSnapshot.mockClear()
    const locked = dbWith({ incentive_month_results: [...autumn.map((m) => lockedMonth(PLAN, m)), ...autumn.map((m) => lockedMonth(PLAN_2, m)), lockedMonth(PLAN, '2027-01-01')] })
    const after = await withToday('2027-02-01', () => loadPlanOutstanding(locked, adminUser, P1, at('2027-02-01')))
    expect(after.filter((i) => i.kind === 'month_figure')).toEqual([])
    expect(monthSnapshot).not.toHaveBeenCalled()
  })

  it('gives anyone who may not manage the plans an empty list', async () => {
    expect(await withToday('2027-02-01', () => loadPlanOutstanding(dbWith(), ownerUser, P1, at('2027-02-01')))).toEqual([])
    expect(await loadPlanOutstanding(dbWith(), null, P1)).toEqual([])
  })
})
