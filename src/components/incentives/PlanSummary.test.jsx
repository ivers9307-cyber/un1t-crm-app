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

  it('names a milestone due this month in the note, so the note adds up to the total (INCPLAN.3)', () => {
    const lines = [
      { kind: 'base', label: 'Base', amount: 1000 }, { kind: 'tier', label: 'Tier 1 supplement', amount: 100 },
      { kind: 'milestone', label: 'Debt milestone 2', amount: 50 },
    ]
    render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1150, lines }} />)
    expect(screen.getByText('€1,150.00')).toBeTruthy()
    expect(screen.getByText(/Base €1,000\.00 \+ €100\.00 tier supplement \+ €50\.00 debt milestone 2/)).toBeTruthy()
  })

  it('an unknown tier is "not known yet", never a zero pay', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={null} pay={{ base: 1000, supplement: null, total: null }} quarterTotal={null} />)
    expect(screen.getAllByText(/not known yet/i).length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })

  it('names the next tier and what it adds', () => {
    render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1100 }} quarterTotal={null} nextTier={{ tier: 2, rise: 150 }} />)
    expect(screen.getByText(/\+€150\.00 a month at Tier 2/)).toBeTruthy()
  })

  it('has no next tier at the top', () => {
    render(<PlanSummary terms={TERMS} paidTier={3} pay={{ base: 1000, supplement: 400, total: 1400 }} quarterTotal={null} nextTier={null} />)
    expect(screen.getByText(/Top tier/)).toBeTruthy()
  })

  it('says the next tier adds nothing when the locked part already covers it', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 250, total: 1250 }} quarterTotal={null} nextTier={{ tier: 2, rise: 0 }} />)
    expect(screen.getByText(/Tier 2 adds nothing/)).toBeTruthy()
    expect(container.textContent).not.toMatch(/\+€/)
  })

  it('promises no payout month or date for the KPI bonus', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1100 }} bonusSoFar={{ amount: 150, quarters: 1 }} />)
    expect(container.textContent).not.toMatch(/January|February|March|April|May|June|July|August|September|October|November|December|\bpaid\b/i)
  })
})

// INCPLAN.2 — the KPI bonus so far, over the closed quarters.
describe('PlanSummary bonus so far', () => {
  const pay = { base: 1000, supplement: 100, total: 1100 }
  it('reads "after 1 of 4 quarters"', () => {
    render(<PlanSummary terms={TERMS} paidTier={1} pay={pay} bonusSoFar={{ amount: 150, quarters: 1, of: 4 }} />)
    expect(screen.getByText('€150.00')).toBeTruthy()
    expect(screen.getByText(/after 1 of 4 quarters/)).toBeTruthy()
  })
  it('counts the quarters a plan from 1 May covers: "after 1 of 3 quarters" (INCPLAN.3)', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={pay} bonusSoFar={{ amount: 200, quarters: 1, of: 3 }} />)
    expect(screen.getByText(/after 1 of 3 quarters/)).toBeTruthy()
    expect(container.textContent).not.toMatch(/of 4/)
  })
  it('starts after the first quarter when none has closed', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={pay} bonusSoFar={{ amount: null, quarters: 0 }} />)
    expect(screen.getByText('Starts after the first quarter')).toBeTruthy()
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })
  it('is "Awaiting sign-off" when a closed quarter has no total, never €0', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={pay} bonusSoFar={{ amount: null, quarters: 2 }} />)
    expect(screen.getByText('Awaiting sign-off')).toBeTruthy()
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })
  it('is "Not known yet" when the entered figures could not be read, not "Awaiting sign-off"', () => {
    render(<PlanSummary terms={TERMS} paidTier={1} pay={pay} bonusSoFar={{ amount: null, quarters: 2 }} inputsUnreadable />)
    expect(screen.getByText('Not known yet')).toBeTruthy()
    expect(screen.queryByText('Awaiting sign-off')).toBeNull()
  })
  it('says the base is not known when the entered figures could not be read', () => {
    render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: null, supplement: 100, total: null }} bonusSoFar={{ amount: null, quarters: 0 }} inputsUnreadable />)
    expect(screen.getByText(/could not be read/i)).toBeTruthy()
  })

  it('an ended plan says Ended with its last day, never a pay figure for today or a next tier', () => {
    const { container } = render(<PlanSummary terms={TERMS} paidTier={1} pay={{ base: 1000, supplement: 100, total: 1100 }} nextTier={{ tier: 2, rise: 150 }} endedPlan={{ ends_on: '2026-06-30' }} />)
    expect(screen.getByText('Ended')).toBeTruthy()
    expect(screen.getByText('Last day 30 June 2026')).toBeTruthy()
    expect(container.textContent).not.toMatch(/€|Next tier|provisional/)
  })
})
