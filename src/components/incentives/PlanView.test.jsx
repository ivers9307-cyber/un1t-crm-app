// @vitest-environment jsdom
// INCPLAN.2 — the plan page: the holder and the admin see the same figures; only the admin gets the
// entry panel.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import PlanView from './PlanView'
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
    render(<PlanView detail={detail({ bonus_so_far: { amount: 150, quarters: 1 } })} studios={STUDIOS} canManage={false} />)
    expect(screen.getByText(/after 1 of 4 quarters/)).toBeTruthy()
    expect(screen.getByRole('table', { name: /2027/ })).toBeTruthy()
  })
})
