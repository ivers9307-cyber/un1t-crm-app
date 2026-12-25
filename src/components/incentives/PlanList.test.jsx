// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }))

import PlanList, { planStateLabel } from './PlanList'

afterEach(cleanup)

const row = (over = {}) => ({
  id: 'p1', person_name: 'Test Person', role_label: 'Head coach', status: 'active', state: 'active', ends_on: null,
  paid_tier: 0, provisional_pay: { base: 4000, supplement: 0, total: 4000, lines: [{ kind: 'base', label: 'Base', amount: 4000 }, { kind: 'tier', label: 'Tier 0 supplement', amount: 0 }] }, bonus_so_far: null, bonus_quarters: 1, bonus_unreadable: false, ...over,
})

describe('planStateLabel', () => {
  it('says when an ending plan ends, and that an ended one has', () => {
    expect(planStateLabel(row({ state: 'ending', ends_on: '2026-12-31' }))).toBe('Ends on 31 December 2026')
    expect(planStateLabel(row({ state: 'ended', ends_on: '2026-12-01' }))).toBe('Ended')
    expect(planStateLabel(row())).toBeNull()
  })
})

describe('PlanList', () => {
  it('shows "Ends on {date}" and "Ended" beside the role', () => {
    render(<PlanList rows={[
      row({ id: 'p1', person_name: 'Test One', state: 'ending', ends_on: '2026-12-31' }),
      row({ id: 'p2', person_name: 'Test Two', status: 'ended', state: 'ended', ends_on: '2026-12-01' }),
    ]} />)
    expect(screen.getByText(/Head coach · Ends on 31 December 2026/)).toBeTruthy()
    expect(screen.getByText(/Head coach · Ended/)).toBeTruthy()
  })
})

describe('PlanList pay now', () => {
  it('an ended plan says Ended, never a figure for this month', () => {
    render(<PlanList rows={[row({ state: 'ended', ends_on: '2026-12-01', provisional_pay: { total: 1100 } })]} />)
    expect(screen.getAllByRole('cell')[1].textContent).toBe('Ended')
  })
})

describe('PlanList bonus so far', () => {
  const cell = (r) => {
    render(<PlanList rows={[r]} />)
    return screen.getAllByRole('cell')[2].textContent
  }
  it('starts after the first quarter when no quarter has closed (January to March)', () => {
    expect(cell(row({ bonus_so_far: null, bonus_quarters: 0 }))).toBe('Starts after the first quarter')
  })
  it('is not known when the entered figures could not be read', () => {
    expect(cell(row({ bonus_so_far: null, bonus_quarters: null, bonus_unreadable: true }))).toBe('Not known yet')
  })
  it('awaits sign-off when a closed quarter has no total', () => {
    expect(cell(row({ bonus_so_far: null, bonus_quarters: 2 }))).toBe('Awaiting sign-off')
  })
  it('shows the amount when known', () => {
    expect(cell(row({ bonus_so_far: 750, bonus_quarters: 2 }))).toBe('€750.00')
  })
})
