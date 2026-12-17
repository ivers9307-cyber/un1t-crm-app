// @vitest-environment jsdom
// INCPLAN.3 — pay due month by month: unknown is "Not known yet", never €0; the year's KPI bonus
// appears only once its quarters are locked, and names no month.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'

import PayDue from './PayDue'

afterEach(cleanup)

const lines = (base, tier, milestones = []) => [
  { kind: 'base', label: 'Base', amount: base },
  { kind: 'tier', label: 'Tier 1 supplement', amount: tier },
  ...milestones.map((amount, i) => ({ kind: 'milestone', label: `Debt milestone ${i + 1}`, amount })),
]
const MONTHS = [
  { month: '2027-01-01', status: 'locked', tier: 2, paid_tier: 1, pay: { lines: lines(1000, 100, [500]), total: 1600 } },
  { month: '2027-02-01', status: 'provisional', tier: null, paid_tier: null, pay: null },
  { month: '2027-03-01', status: 'provisional', tier: 1, paid_tier: 0, pay: { lines: lines(1000, 0), total: null } },
]

describe('PayDue', () => {
  it('names the tier the month is PAID at, never the tier it reached', () => {
    render(<PayDue months={MONTHS} yearBonusDue={null} />)
    expect(screen.getByRole('columnheader', { name: 'Tier paid' })).toBeTruthy()
    const jan = screen.getByRole('row', { name: /January 2027/ })
    expect(within(jan).getByText('Tier 1')).toBeTruthy()
    expect(within(jan).queryByText('Tier 2')).toBeNull()
  })

  it('has a row per month with its state, tier, lines and total', () => {
    render(<PayDue months={MONTHS} yearBonusDue={null} />)
    const jan = screen.getByRole('row', { name: /January 2027/ })
    expect(within(jan).getByText('Locked')).toBeTruthy()
    expect(within(jan).getByText('Tier 1')).toBeTruthy()
    expect(within(jan).getByText('€1,000.00')).toBeTruthy()
    expect(within(jan).getByText('€500.00')).toBeTruthy()
    expect(within(jan).getByText('€1,600.00')).toBeTruthy()
    expect(within(screen.getByRole('row', { name: /February 2027/ })).getByText('Provisional')).toBeTruthy()
    // Tier 0 is "Base", as the list and the phone say it.
    expect(within(screen.getByRole('row', { name: /March 2027/ })).getByText('Base')).toBeTruthy()
    expect(screen.queryByText('No tier')).toBeNull()
  })

  it('says "Not known yet" for a null figure and never shows €0', () => {
    render(<PayDue months={MONTHS} yearBonusDue={null} />)
    const feb = screen.getByRole('row', { name: /February 2027/ })
    expect(within(feb).getAllByText('Not known yet').length).toBeGreaterThanOrEqual(4)
    const mar = screen.getByRole('row', { name: /March 2027/ })
    expect(within(mar).getByText('Not known yet')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/€0(\.00)?\b/)
  })

  it('shows the year\'s KPI bonus only once it is due, naming no month', () => {
    render(<PayDue months={MONTHS} yearBonusDue={null} />)
    expect(screen.queryByText(/KPI bonus for/)).toBeNull()
    cleanup()
    render(<PayDue months={MONTHS} yearBonusDue={{ year: 2026, amount: 1200 }} />)
    const row = screen.getByRole('row', { name: /KPI bonus for 2026/ })
    expect(within(row).getByText('€1,200.00')).toBeTruthy()
    expect(row.textContent).not.toMatch(/January|February|March|April|May|June|July|August|September|October|November|December|paid/i)
  })
})
