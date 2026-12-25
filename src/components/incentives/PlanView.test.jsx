// @vitest-environment jsdom
// INCPLAN.2 — the plan page: the holder and the admin see the same figures; only the admin gets the
// entry panel.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next/link', () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }))

import PlanView, { planStateWords } from './PlanView'
import { STUDIOS, TERMS } from './fixtures'

afterEach(cleanup)

const terms = {
  ...TERMS,
  base_rise: { amount: 200, condition: 'Made-up condition' },
  kpis: [
    { key: 'attendance', weight: 0.5, scope: 'combined', direction: 'higher_better', threshold: 40, target: 50, stretch: 60 },
    { key: 'cleanliness', weight: 0.5, scope: 'combined', direction: 'higher_better', threshold: 70, target: 80, stretch: 90 },
  ],
}
const quarter = { key: '2027-Q1', closed: true, quarter_total: null, profit_gate: { passed: null }, kpis: [], unknown: [], churn_by_month: {}, events: [] }
const detail = (over = {}) => ({
  plan: { id: 'plan-1', status: 'active', role_label: 'Head coach', starts_on: '2026-10-01', ends_on: null, location_ids: ['loc-a', 'loc-b'] },
  person: { id: 'p-1', name: 'Person Example' },
  version: { terms },
  measures: { month: '2027-04-01', byLocation: {}, unknown: [] },
  paid_tier: 1,
  pay: { base: 1000, supplement: 100, total: 1100 },
  next_tier: { tier: 2, rise: 150 },
  base_rise: null,
  kpis: [
    { key: 'attendance', scope: 'combined', weight: 0.5, values: null, level: null, earned: null },
    { key: 'cleanliness', scope: 'combined', weight: 0.5, values: null, level: null, earned: null },
  ],
  quarter_total: null,
  year: 2027,
  quarters: [quarter],
  bonus_so_far: { amount: null, quarters: 1 },
  year_bonus: null,
  previous_year: null,
  inputs: [],
  inputs_unreadable: false,
  debt: null,
  ...over,
})

describe('PlanView', () => {
  it('has no entry panel when the viewer cannot manage plans', () => {
    render(<PlanView detail={detail()} studios={STUDIOS} canManage={false} />)
    expect(screen.queryByRole('region', { name: /enter figures/i })).toBeNull()
    expect(screen.queryAllByRole('form').length).toBe(0)
  })

  it('has the entry panel for an admin', () => {
    render(<PlanView detail={detail()} studios={STUDIOS} canManage names={{}} zone="UTC" today="2027-04-10" />)
    expect(screen.getByRole('region', { name: /enter figures/i })).toBeTruthy()
  })

  it('shows null figures in words: no 0% and no €0', () => {
    const { container } = render(<PlanView detail={detail()} studios={STUDIOS} canManage={false} />)
    expect(screen.getAllByText('Awaiting sign-off').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Not tracked yet').length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/(^|[^\d.])0%/)
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })

  it('entered figures that could not be read: says so, and never "Not delivered yet"', () => {
    render(<PlanView detail={detail({ inputs: null, inputs_unreadable: true, pay: { base: null, supplement: 100, total: null } })} studios={STUDIOS} canManage={false} />)
    expect(screen.queryByText('Not delivered yet')).toBeNull()
    expect(screen.getAllByText(/could not be read/i).length).toBeGreaterThan(0)
  })

  it('shows the quarters and the bonus so far', () => {
    render(<PlanView detail={detail({ bonus_so_far: { amount: 150, quarters: 1, of: 4 } })} studios={STUDIOS} canManage={false} />)
    expect(screen.getByText(/after 1 of 4 quarters/)).toBeTruthy()
    expect(screen.getByRole('table', { name: /2027/ })).toBeTruthy()
  })

  it('says when an ending plan ends, and that an ended or lapsed one has, as the list does', () => {
    const base = detail().plan
    render(<PlanView detail={detail({ plan: { ...base, ends_on: '2027-06-30' } })} studios={STUDIOS} today="2027-04-10" />)
    expect(screen.getByText('Ends on 30 June 2027')).toBeTruthy()
    cleanup()
    render(<PlanView detail={detail({ plan: { ...base, ends_on: '2027-03-31' } })} studios={STUDIOS} today="2027-04-10" />)
    expect(screen.getAllByText('Ended')).toHaveLength(2)
    cleanup()
    render(<PlanView detail={detail({ plan: { ...base, status: 'ended', ends_on: '2027-06-30' } })} studios={STUDIOS} today="2027-04-10" />)
    // Beside the name, and in place of a pay figure for today; no tier is "paid now".
    expect(screen.getAllByText('Ended')).toHaveLength(2)
    expect(screen.queryByText('€1,100.00')).toBeNull()
    expect(screen.queryByText('(paid now)')).toBeNull()
    cleanup()
    render(<PlanView detail={detail()} studios={STUDIOS} today="2027-04-10" />)
    expect(screen.queryByText(/^Ends on|^Ended$/)).toBeNull()
    expect(planStateWords({ status: 'ended', ends_on: null })).toMatchObject({ words: 'Ended' })
  })

  it('an events KPI whose events could not be read is "Not tracked yet", not "Awaiting sign-off"', () => {
    const t = { ...terms, kpis: [{ key: 'events', weight: 1, scope: 'per_studio_half', direction: 'higher_better', threshold: 10, target: 20, stretch: 30 }] }
    const kpis = [{ key: 'events', scope: 'per_studio_half', weight: 1, values: { 'loc-a': null, 'loc-b': null }, level: { 'loc-a': null, 'loc-b': null }, earned: null }]
    render(<PlanView detail={detail({ version: { terms: t }, kpis, kpis_unknown: ['events'] })} studios={STUDIOS} />)
    const table = screen.getByRole('table', { name: /KPIs for the quarter/ })
    expect(within(table).getAllByText('Not tracked yet')).toHaveLength(2)
    expect(within(table).queryByText('Awaiting sign-off')).toBeNull()
  })

  it('the holder sees pay due and no lock panel or forms (INCPLAN.3)', () => {
    const months = [
      { month: '2027-01-01', status: 'locked', tier: 1, pay: { lines: [{ kind: 'base', label: 'Base', amount: 1000 }, { kind: 'tier', label: 'Tier 1 supplement', amount: 100 }], total: 1100 } },
      { month: '2027-02-01', status: 'provisional', tier: null, pay: null },
    ]
    render(<PlanView detail={detail({ months, year_bonus_due: null })} studios={STUDIOS} canManage={false} />)
    expect(screen.getByRole('region', { name: /pay due/i })).toBeTruthy()
    expect(screen.getByRole('row', { name: /January 2027/ })).toBeTruthy()
    expect(screen.queryByRole('region', { name: /lock months/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^(lock|reopen|withdraw)/i })).toBeNull()
    expect(screen.queryAllByRole('form').length).toBe(0)
  })
})
