// @vitest-environment jsdom
// INCPLAN.2 — the admin's entry panel: a section per quarter, a form for each figure the terms score,
// each anchored where "Needs you" links (#enter-{kind}-{period}).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next/link', () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }))

import EnterFigures from './EnterFigures'
import { entryHref } from './NeedsYou'
import { needsYouItems } from '@/lib/incentive-needs-you'
import { STUDIOS } from './fixtures'

afterEach(cleanup)

const TERMS = {
  base: 1000,
  kpi_max: 600,
  tiers: [{ tier: 1, supplement: 100, thresholds: { 'loc-a': 10, 'loc-b': 8 } }],
  kpis: [
    { key: 'coaching', weight: 0.2, scope: 'per_studio_half', direction: 'pass_fail' },
    { key: 'communication', weight: 0.2, scope: 'combined', direction: 'pass_fail' },
    { key: 'cleanliness', weight: 0.2, scope: 'combined', direction: 'higher_better', threshold: 70, target: 80, stretch: 90 },
    { key: 'cost_control', weight: 0.2, scope: 'combined', direction: 'higher_better', threshold: 80, target: 90, stretch: 100 },
    { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 },
  ],
}
const plan = { id: 'plan-1', starts_on: '2026-10-01', ends_on: null, location_ids: ['loc-a', 'loc-b'] }
// A quarter's scored KPIs carry the key and scope of the terms in force on its first day.
const scored = (terms) => terms.kpis.map((k) => ({ key: k.key, scope: k.scope, weight: k.weight, values: null, level: null, earned: null }))
const quarter = (key, over = {}) => ({ key, closed: true, quarter_total: null, profit_gate: { passed: null }, kpis: scored(TERMS), unknown: [], churn_by_month: {}, events: [], ...over })
const detail = (over = {}) => ({
  plan,
  version: { terms: TERMS },
  measures: { month: '2027-02-01' },
  year: 2027,
  quarters: [quarter('2027-Q1', { closed: false, churn_by_month: { 'loc-a': { '2027-01': 2.5, '2027-02': null, '2027-03': null }, 'loc-b': { '2027-01': null } } })],
  previous_year: { year: 2026, quarters: [quarter('2026-Q4', { events: [{ id: 'ev-1', name: 'Made-up race', race_date: '2026-11-07', location_id: 'loc-a', sales: 1000 }] })], year_bonus: null, bonus_so_far: { amount: null, quarters: 1 } },
  inputs: [],
  inputs_unreadable: false,
  debt: null,
  ...over,
})

describe('EnterFigures', () => {
  it('anchors each figure where "Needs you" links', () => {
    const { container } = render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    for (const [kind, period] of [
      ['cleanliness', '2027-01'], ['communication', '2027-01'],
      ['coaching', '2026-Q4'], ['cost_control', '2026-Q4'], ['profit_gate', '2026-Q4'],
      ['cleanliness', '2026-10'], ['event_cost', 'event:ev-1'],
    ]) {
      const hash = entryHref({ plan_id: plan.id, kind, period }).split('#')[1]
      expect(container.querySelector(`[id="${hash}"]`), hash).toBeTruthy()
    }
  })

  it('a month or quarter that has not ended has no form yet', () => {
    const { container } = render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    expect(container.querySelector('[id="enter-cleanliness-2027-02"]')).toBeNull()
    expect(container.querySelector('[id="enter-coaching-2027-Q1"]')).toBeNull()
    expect(screen.getAllByText(/after .* ends/i).length).toBeGreaterThan(0)
  })

  it('asks a plan ending 15 November for October and November only (INCPLAN.3)', () => {
    const nov = { ...plan, ends_on: '2026-11-15' }
    const d = detail({ plan: nov, quarters: [], previous_year: { year: 2026, quarters: [quarter('2026-Q4')], year_bonus: null, bonus_so_far: { amount: null, quarters: 1 } } })
    const { container } = render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-01-10" />)
    expect(container.querySelector('[id="enter-communication-2026-10"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-communication-2026-11"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-communication-2026-12"]')).toBeNull()
    expect(container.querySelector('[id="enter-cleanliness-2026-12"]')).toBeNull()
  })

  it('a per-studio sign-off has a form for each studio under one anchor', () => {
    const { container } = render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    const block = container.querySelector('[id="enter-coaching-2026-Q4"]')
    expect(within(block).getAllByRole('form').length).toBe(2)
    expect(within(block).getByText(/Studio A/)).toBeTruthy()
    expect(within(block).getByText(/Studio B/)).toBeTruthy()
  })

  it('the communication form shows the month\'s churn', () => {
    const { container } = render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    const block = container.querySelector('[id="enter-communication-2027-01"]')
    expect(block.textContent).toMatch(/Studio A[^]*2\.5%/)
    expect(block.textContent).toMatch(/Studio B[^]*Not tracked yet/)
  })

  it('lists the quarter\'s events with their sales', () => {
    const { container } = render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    const block = container.querySelector('[id="enter-event_cost-event:ev-1"]')
    expect(block.textContent).toMatch(/Made-up race/)
    expect(block.textContent).toMatch(/€1,000\.00/)
  })

  it('says when the events could not be read', () => {
    const d = detail({ previous_year: null, quarters: [quarter('2026-Q4', { events: null })] })
    render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    expect(screen.getByText(/events could not be read/i)).toBeTruthy()
  })

  it('shows the figure held now from the inputs', () => {
    const inputs = [{ kind: 'cleanliness', location_id: null, period: '2027-01', value: { score: 80 }, entered_by: 'u-1', entered_at: '2027-02-01T10:00:00Z', reason: null }]
    const { container } = render(<EnterFigures detail={detail({ inputs })} studios={STUDIOS} names={{ 'u-1': 'Admin Example' }} zone="UTC" today="2027-02-10" />)
    const block = container.querySelector('[id="enter-cleanliness-2027-01"]')
    expect(block.textContent).toMatch(/80%/)
    expect(block.textContent).toMatch(/Admin Example/)
    expect(within(block).getByLabelText(/why/i)).toBeTruthy()
  })

  it('says it cannot show the entry forms when the entered figures could not be read', () => {
    render(<EnterFigures detail={detail({ inputs: null, inputs_unreadable: true })} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    expect(screen.getByText(/could not be read/i)).toBeTruthy()
    expect(screen.queryAllByRole('form').length).toBe(0)
  })

  it('has the debt and base rise forms for a plan with them', () => {
    const terms = { ...TERMS, debt: { per_milestone: 100, milestones: 3 }, base_rise: { amount: 100, condition: 'Made-up condition' } }
    const debt = { opening: 1000, balances: [{ day: '2027-01-15', amount: 800 }], reached: [1, 2], confirmed: [1], earned: 100, unreadable: false }
    const { container } = render(<EnterFigures detail={detail({ version: { terms }, debt })} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    expect(container.querySelector('[id="enter-debt_opening-plan"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-base_rise-plan"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-debt_balance-new"]')).toBeTruthy()
    // Milestone 2 is reached and not confirmed: it can be confirmed. 1 is done (it can only be
    // withdrawn, INCPLAN.3), 3 not reached.
    expect(container.querySelector('[id="enter-debt_milestone-m2"]')).toBeTruthy()
    const m1 = container.querySelector('[id="enter-debt_milestone-m1"]')
    expect(within(m1).getByRole('button', { name: /withdraw milestone 1/i })).toBeTruthy()
    expect(within(m1).queryByRole('checkbox')).toBeNull()
    expect(container.querySelector('[id="enter-debt_milestone-m3"]')).toBeNull()
  })

  it('a failed measures read still shows the forms for a month that has ended (from the plan\'s own day)', () => {
    const { container } = render(<EnterFigures detail={detail({ measures: null })} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    expect(container.querySelector('[id="enter-cleanliness-2027-01"]')).toBeTruthy()
    expect(screen.queryByText(/after January 2027 ends/)).toBeNull()
  })

  it('an ended plan keeps the forms of its last periods inside its span, and loses the plan-wide ones', () => {
    const terms = { ...TERMS, debt: { per_milestone: 100, milestones: 3 }, base_rise: { amount: 100, condition: 'Made-up condition' } }
    const ended = { ...plan, ends_on: '2026-12-31', status: 'ended' }
    const events = [
      { id: 'ev-in', name: 'Made-up race', race_date: '2026-12-05', location_id: 'loc-a', sales: 1000 },
      { id: 'ev-out', name: 'Made-up later race', race_date: '2027-01-02', location_id: 'loc-a', sales: 1000 },
    ]
    const d = detail({
      plan: ended,
      version: { terms },
      year: 2026,
      previous_year: null,
      quarters: [quarter('2026-Q4', { events })],
      debt: { opening: null, balances: [], reached: [], confirmed: [], earned: null, unreadable: false },
    })
    const { container } = render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-01-05" />)
    expect(container.querySelector('[id="enter-cleanliness-2026-12"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-coaching-2026-Q4"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-profit_gate-2026-Q4"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-event_cost-event:ev-in"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-event_cost-event:ev-out"]')).toBeNull()
    expect(container.querySelector('[id="enter-debt_opening-plan"]')).toBeNull()
    expect(container.querySelector('[id="enter-base_rise-plan"]')).toBeNull()
    expect(container.querySelector('[id="enter-debt_balance-new"]')).toBeNull()
  })

  it('chooses each quarter\'s forms from that quarter\'s own terms, not today\'s', () => {
    const before = { ...TERMS, kpis: TERMS.kpis.filter((k) => k.key !== 'cleanliness') }
    const d = detail({
      previous_year: null,
      quarters: [quarter('2026-Q4', { kpis: scored(before) }), quarter('2027-Q1', { closed: false })],
    })
    const { container } = render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    expect(container.querySelector('[id="enter-cleanliness-2026-10"]')).toBeNull()
    expect(container.querySelector('[id="enter-communication-2026-10"]')).toBeTruthy()
    expect(container.querySelector('[id="enter-cleanliness-2027-01"]')).toBeTruthy()
  })

  it('in May, keeps the forms of last year\'s Q4 while it is not locked, where "Needs you" links (INCPLAN.3)', () => {
    // An unscored quarter of last year: its terms' KPIs with no values, no total, no churn read.
    const q4 = quarter('2026-Q4', { status: 'provisional', churn_by_month: null, kpis: scored(TERMS) })
    const d = detail({ year: 2027, measures: { month: '2027-05-01' }, previous_year: { year: 2026, quarters: [q4], year_bonus: null, bonus_so_far: { amount: null, quarters: 1 } } })
    const { container } = render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-05-10" />)
    const items = needsYouItems({
      plan, versions: [{ id: 'v-1', plan_id: plan.id, effective_from: '2026-10-01', terms: TERMS }], inputs: new Map(), today: '2027-05-10',
    })
    const clean = items.find((i) => i.kind === 'cleanliness' && i.period === '2026-12')
    expect(clean).toBeTruthy()
    const hash = entryHref(clean).split('#')[1]
    expect(container.querySelector(`[id="${hash}"]`)).toBeTruthy()
  })

  it('a locked month shows Locked and no form, with the way to the lock panel (INCPLAN.3)', () => {
    const inputs = [{ kind: 'cleanliness', location_id: null, period: '2027-01', value: { score: 80 }, entered_by: 'u-1', entered_at: '2027-02-01T10:00:00Z', reason: null }]
    const { container } = render(<EnterFigures detail={detail({ inputs, locked_months: ['2027-01-01'] })} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    for (const id of ['enter-cleanliness-2027-01', 'enter-communication-2027-01']) {
      const block = container.querySelector(`[id="${id}"]`)
      expect(within(block).getByText('Locked')).toBeTruthy()
      expect(within(block).queryAllByRole('form').length).toBe(0)
      expect(within(block).getByRole('link', { name: /lock panel/i }).getAttribute('href')).toBe('/settings/incentive-plans#lock-2027-01')
    }
    expect(container.querySelector('[id="enter-cleanliness-2027-01"]').textContent).toMatch(/80%/)
    // Last year's Q4 is not locked: its forms are still open.
    expect(within(container.querySelector('[id="enter-coaching-2026-Q4"]')).getAllByRole('form').length).toBe(2)
  })

  it('a locked quarter\'s figures are read-only, its events included (INCPLAN.3)', () => {
    const q4 = quarter('2026-Q4', { status: 'locked', events: null })
    const { container } = render(<EnterFigures detail={detail({ previous_year: { year: 2026, quarters: [q4], year_bonus: null, bonus_so_far: { amount: null, quarters: 1 } } })} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    for (const id of ['enter-coaching-2026-Q4', 'enter-profit_gate-2026-Q4', 'enter-cleanliness-2026-12']) {
      expect(within(container.querySelector(`[id="${id}"]`)).queryAllByRole('form').length, id).toBe(0)
    }
    expect(screen.queryByText(/events could not be read/i)).toBeNull()
    expect(screen.getByText(/event costs for Q4 2026 are locked/i)).toBeTruthy()
  })

  it('a locked quarter shows its event costs read-only (INCPLAN.3)', () => {
    const q4 = quarter('2026-Q4', { status: 'locked', events: [{ id: 'ev-1', name: 'Made-up race', race_date: '2026-11-07', location_id: 'loc-a', sales: 1000 }] })
    const inputs = [{ kind: 'event_cost', location_id: 'loc-a', period: 'event:ev-1', value: { cost: 250 }, entered_by: 'u-1', entered_at: '2026-11-10T10:00:00Z', reason: null }]
    const d = detail({ inputs, previous_year: { year: 2026, quarters: [q4], year_bonus: null, bonus_so_far: { amount: null, quarters: 1 } } })
    const { container } = render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" />)
    const block = container.querySelector('[id="enter-event_cost-event:ev-1"]')
    expect(within(block).getByText('Locked')).toBeTruthy()
    expect(block.textContent).toMatch(/€250\.00/)
    expect(within(block).queryAllByRole('form').length).toBe(0)
  })

  it('has a form for each month-end count "Needs you" asks for, where it links (INCPLAN.3)', () => {
    const item = { plan_id: plan.id, kind: 'month_figure', location_id: 'loc-b', period: '2027-01', measure: 'start_active', label: 'x', due_since: '2027-02-01' }
    const { container } = render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" outstanding={[item]} />)
    const hash = entryHref(item).split('#')[1]
    const block = container.querySelector(`[id="${hash}"]`)
    expect(block).toBeTruthy()
    expect(within(block).getByRole('heading').textContent).toBe('Members at the start of the month, Studio B, January 2027')
    expect(within(block).getByLabelText(/why is it entered by hand/i)).toBeTruthy()
  })

  it('a Q4 item from last year has a form in May, after this year\'s Q1 is locked (INCPLAN.3)', () => {
    const d = detail({
      year: 2027,
      measures: { month: '2027-05-01' },
      previous_year: null,
      locked_months: ['2027-01-01', '2027-02-01', '2027-03-01'],
      quarters: [quarter('2027-Q1', { status: 'locked', events: null }), quarter('2027-Q2', { closed: false })],
    })
    const items = [
      { plan_id: plan.id, kind: 'coaching', location_id: 'loc-a', period: '2026-Q4', label: 'Coaching standards, Studio A, Q4 2026', due_since: '2027-01-01' },
      { plan_id: plan.id, kind: 'cleanliness', location_id: null, period: '2026-12', label: 'Cleanliness, December 2026', due_since: '2027-01-01' },
      { plan_id: 'another-plan', kind: 'coaching', location_id: 'loc-a', period: '2025-Q4', label: 'Not this plan', due_since: '2026-01-01' },
    ]
    const { container } = render(<EnterFigures detail={d} studios={STUDIOS} names={{}} zone="UTC" today="2027-05-10" outstanding={items} />)
    expect(screen.getByRole('heading', { name: 'Earlier figures' })).toBeTruthy()
    for (const i of items.slice(0, 2)) {
      const block = container.querySelector(`[id="${entryHref(i).split('#')[1]}"]`)
      expect(block, i.period).toBeTruthy()
      expect(within(block).getAllByRole('form').length).toBe(1)
    }
    expect(container.querySelector('[id="enter-coaching-2025-Q4"]')).toBeNull()
  })

  it('says when it could not check which figures are still due', () => {
    render(<EnterFigures detail={detail()} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" outstanding={null} />)
    expect(screen.getByText(/could not check which figures are still due/i)).toBeTruthy()
  })

  it('a shared earlier figure has a form on every plan it goes to (INCPLAN.3)', () => {
    const d = (p) => detail({ plan: p, previous_year: null, quarters: [quarter('2027-Q1', { closed: false })] })
    for (const id of ['plan-1', 'plan-2']) {
      const p = { ...plan, id }
      const item = { plan_id: id, kind: 'profit_gate', location_id: null, period: '2026-Q4', label: 'Profit check, Q4 2026', due_since: '2027-01-01' }
      const { container } = render(<EnterFigures detail={d(p)} studios={STUDIOS} names={{}} zone="UTC" today="2027-02-10" outstanding={[item]} />)
      const block = container.querySelector('[id="enter-profit_gate-2026-Q4"]')
      expect(block, id).toBeTruthy()
      expect(within(block).getAllByRole('form').length).toBe(1)
      cleanup()
    }
  })
})
