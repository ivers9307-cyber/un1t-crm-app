// @vitest-environment jsdom
// INCPLAN.2 — the year's quarters: each total, the profit check, and the year's bonus.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import QuarterList from './QuarterList'

afterEach(cleanup)

const q = (key, over = {}) => ({ key, closed: true, quarter_total: null, profit_gate: { passed: null }, kpis: [], unknown: [], ...over })
const rowOf = (name) => screen.getAllByRole('row').find((r) => within(r).queryByRole('rowheader', { name }))

describe('QuarterList', () => {
  it('a 0 quarter with a missed gate reads "Profit gate missed"', () => {
    render(<QuarterList year={2027} quarters={[q('2027-Q1', { quarter_total: 0, profit_gate: { passed: false } })]} yearBonus={null} />)
    expect(within(rowOf('Q1 2027')).getByText('Profit gate missed')).toBeTruthy()
  })

  it('a quarter with no total is "Awaiting sign-off", never €0, and the gate not entered says so', () => {
    const { container } = render(<QuarterList year={2027} quarters={[q('2027-Q1')]} yearBonus={null} />)
    const row = rowOf('Q1 2027')
    expect(within(row).getByText('Awaiting sign-off')).toBeTruthy()
    expect(within(row).getByText('Not entered yet')).toBeTruthy()
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })

  it('shows a total and a passed gate, and marks the open quarter as so far', () => {
    render(<QuarterList year={2027} quarters={[q('2027-Q1', { quarter_total: 400, profit_gate: { passed: true } }), q('2027-Q2', { closed: false })]} yearBonus={null} />)
    expect(within(rowOf('Q1 2027')).getByText('€400.00')).toBeTruthy()
    expect(within(rowOf('Q1 2027')).getByText('Passed')).toBeTruthy()
    expect(within(rowOf(/Q2 2027/)).getByText(/so far/i)).toBeTruthy()
  })

  it('the year bonus is worked out once the quarters are signed off, with no payout month', () => {
    const { container } = render(<QuarterList year={2027} quarters={[q('2027-Q1')]} yearBonus={null} />)
    expect(screen.getByText(/Worked out once the year's quarters are signed off/)).toBeTruthy()
    expect(container.textContent).not.toMatch(/\bpaid\b|January/i)
  })

  it('shows last year\'s quarters and year bonus too', () => {
    const previous = { year: 2026, quarters: ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map((k) => q(k, { quarter_total: 400, profit_gate: { passed: true } })), year_bonus: 400, bonus_so_far: { amount: 400, quarters: 4 } }
    render(<QuarterList year={2027} quarters={[q('2027-Q1', { closed: false })]} yearBonus={null} previousYear={previous} />)
    expect(screen.getByRole('table', { name: /2026/ })).toBeTruthy()
    expect(within(rowOf('Q4 2026')).getByText('€400.00')).toBeTruthy()
    expect(screen.getByText(/2026 bonus/)).toBeTruthy()
  })

  it('says a locked quarter is locked (INCPLAN.3)', () => {
    const qs = [
      { key: '2027-Q1', closed: true, status: 'locked', quarter_total: 300, profit_gate: { passed: true }, events: null },
      { key: '2027-Q2', closed: false, status: 'provisional', quarter_total: null, profit_gate: { passed: null } },
    ]
    render(<QuarterList year={2027} quarters={qs} yearBonus={null} />)
    expect(within(screen.getByRole('row', { name: /Q1 2027/ })).getByText('Locked')).toBeTruthy()
    expect(within(screen.getByRole('row', { name: /Q2 2027/ })).queryByText('Locked')).toBeNull()
  })
})
