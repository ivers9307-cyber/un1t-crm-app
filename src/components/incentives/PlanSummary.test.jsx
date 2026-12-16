// @vitest-environment jsdom
// INCPLAN.1 — the summary row: pay now, KPI bonus this year, next tier.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import PlanSummary from './PlanSummary'
import { TERMS } from './fixtures'

afterEach(cleanup)

describe('PlanSummary', () => {
  it('shows base, supplement and total in euros', () => {
    render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1100 }} quarterTotal={null} />)
    expect(screen.getByText('€1,100.00')).toBeTruthy()
    expect(screen.getByText(/Awaiting sign-off/)).toBeTruthy()
  })

  it('an unknown tier is "not known yet", never a zero pay', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={null} pay={{ base: 1000, supplement: null, total: null }} quarterTotal={null} />)
    expect(screen.getAllByText(/not known yet/i).length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })

  it('names the next tier and what it adds', () => {
    render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1100 }} quarterTotal={null} />)
    expect(screen.getByText(/\+€150\.00 a month at Tier 2/)).toBeTruthy()
  })

  it('has no next tier at the top', () => {
    render(<PlanSummary terms={TERMS} paidTier={3} pay={{ base: 1000, supplement: 400, total: 1400 }} quarterTotal={null} />)
    expect(screen.getByText(/Top tier/)).toBeTruthy()
  })

  it('promises no payout month or date for the KPI bonus', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1100 }} quarterTotal={null} />)
    expect(container.textContent).not.toMatch(/January|February|March|April|May|June|July|August|September|October|November|December|\bpaid\b/i)
  })
})
