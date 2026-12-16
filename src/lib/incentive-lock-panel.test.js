// INCPLAN.3 — the lock panel's periods: ended months and quarters of the plan year, in order, each
// locked, next to lock, or waiting; only the latest locked one reopens.
import { describe, it, expect } from 'vitest'
import { lockPanelPeriods } from './incentive-lock-panel.js'

const rid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = rid(11)
const PLAN = rid(201)
const plan = (over = {}) => ({ id: PLAN, organization_id: rid(1), location_ids: [A], starts_on: '2026-10-01', ends_on: null, status: 'active', ...over })
const zones = new Map([[A, 'UTC']])
const at = (day) => ({ nowMs: Date.parse(`${day}T12:00:00Z`), today: day })
const months = (...ms) => new Set(ms.map((m) => `${PLAN}|${m}-01`))
const quarters = (...qs) => new Set(qs.map((q) => `${PLAN}|${q}`))

describe('lockPanelPeriods', () => {
  it('lists this year\'s ended months, and an earlier one still open', () => {
    const out = lockPanelPeriods({ plans: [plan()], lockedMonths: months('2026-10', '2026-11'), lockedQuarters: new Set(), zones, ...at('2027-03-10') })
    // November 2026 stays listed: it is the latest locked month, the one that reopens.
    expect(out.months.map((m) => [m.period, m.state])).toEqual([
      ['2026-11', 'locked'], ['2026-12', 'next'], ['2027-01', 'waiting'], ['2027-02', 'waiting'],
    ])
    expect(out.months[2].waits_for).toBe('2026-12')
    // Q4 2026 waits on its own months; nothing of 2027 has ended as a quarter.
    expect(out.quarters).toEqual([{ period: '2026-Q4', state: 'waiting', reopenable: false, waits_for: 'months' }])
  })

  it('offers only the latest locked month to reopen, and not inside a locked quarter', () => {
    const lockedMonths = months('2026-10', '2026-11', '2026-12', '2027-01')
    const out = lockPanelPeriods({ plans: [plan()], lockedMonths, lockedQuarters: new Set(), zones, ...at('2027-03-10') })
    expect(out.months.filter((m) => m.reopenable).map((m) => m.period)).toEqual(['2027-01'])
    expect(out.quarters[0]).toMatchObject({ period: '2026-Q4', state: 'next' })

    const q = lockPanelPeriods({ plans: [plan()], lockedMonths: months('2026-10', '2026-11', '2026-12'), lockedQuarters: quarters('2026-Q4'), zones, ...at('2027-02-10') })
    expect(q.months.map((m) => [m.period, m.state, m.reopenable])).toEqual([['2027-01', 'next', false]])
    // Last year's Q4 stays listed while it is the quarter that reopens.
    expect(q.quarters).toEqual([{ period: '2026-Q4', state: 'locked', reopenable: true, waits_for: null }])
  })

  it('lists nothing for an organisation with no live plan', () => {
    const out = lockPanelPeriods({ plans: [plan({ status: 'ended', ends_on: null })], lockedMonths: new Set(), lockedQuarters: new Set(), zones, ...at('2027-03-10') })
    expect(out.months).toEqual([])
    expect(out.quarters).toEqual([])
  })

  it('judges the latest locked month on any locked row of the organisation, as reopenPeriod does', () => {
    // A plan ended with no last day holds no period, but its locked February row still makes February
    // the latest locked month: February reopens (the route would take it), January does not.
    const lockedMonths = new Set([...months('2026-10', '2026-11', '2026-12', '2027-01'), `${rid(299)}|2027-02-01`])
    const out = lockPanelPeriods({ plans: [plan()], lockedMonths, lockedQuarters: new Set(), zones, ...at('2027-03-10') })
    expect(out.months.filter((m) => m.reopenable).map((m) => m.period)).toEqual(['2027-02'])
  })
})
