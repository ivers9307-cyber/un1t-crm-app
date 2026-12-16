// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'


vi.mock('next/link', () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }))

import PlanList, { planStateLabel } from './PlanList'

afterEach(cleanup)

const row = (over = {}) => ({
  id: 'p1', person_name: 'Test Person', role_label: 'Head coach', status: 'active', state: 'active', ends_on: null,
  paid_tier: 0, provisional_pay: { total: 4000 }, bonus_so_far: null, ...over,
})

describe('planStateLabel', () => {
  it('says when an ending plan ends, and that an ended one has', () => {
    expect(planStateLabel(row({ state: 'ending', ends_on: '2026-12-31' }))).toBe('Ends on 2026-12-31')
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
    expect(screen.getByText(/Head coach · Ends on 2026-12-31/)).toBeTruthy()
    expect(screen.getByText(/Head coach · Ended/)).toBeTruthy()
  })
})
