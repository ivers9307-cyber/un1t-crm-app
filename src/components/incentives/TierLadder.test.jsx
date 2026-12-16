// @vitest-environment jsdom
// INCPLAN.1 — the tier ladder: one bar per studio, the count, and how far to the next tier.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import TierLadder from './TierLadder'
import { STUDIOS, TERMS } from './fixtures'

afterEach(cleanup)

describe('TierLadder', () => {
  it('says how many members a studio is short of Tier 1', () => {
    render(<TierLadder terms={TERMS} studios={STUDIOS} counts={{ 'loc-a': { qualifying: 7 }, 'loc-b': { qualifying: 8 } }} paidTier={0} />)
    expect(screen.getByText(/3 to Tier 1/)).toBeTruthy()
    // loc-b has reached tier 1 and is 8 short of tier 2
    expect(screen.getByText(/8 to Tier 2/)).toBeTruthy()
  })

  it('a studio with no count says Not tracked yet, never 0 members', () => {
    const { container } = render(<TierLadder terms={TERMS} studios={STUDIOS} counts={{ 'loc-a': { qualifying: null }, 'loc-b': { qualifying: 9 } }} paidTier={null} />)
    expect(screen.getByText('Not tracked yet')).toBeTruthy()
    expect(container.textContent).not.toMatch(/0 members/)
  })

  it('marks the tier being paid, and a bar per studio with an accessible name', () => {
    render(<TierLadder terms={TERMS} studios={STUDIOS} counts={{ 'loc-a': { qualifying: 12 }, 'loc-b': { qualifying: 9 } }} paidTier={1} />)
    expect(screen.getByText('Tier 1').closest('li').getAttribute('aria-current')).toBe('true')
    const bars = screen.getAllByRole('progressbar')
    expect(bars.length).toBe(2)
    expect(bars[0].getAttribute('aria-label') || bars[0].getAttribute('aria-labelledby')).toBeTruthy()
  })

  it('says Top tier when every threshold is met', () => {
    render(<TierLadder terms={TERMS} studios={STUDIOS} counts={{ 'loc-a': { qualifying: 31 }, 'loc-b': { qualifying: 30 } }} paidTier={3} />)
    expect(screen.getAllByText(/Top tier reached/).length).toBe(2)
  })

  it('labels month-to-date counts as provisional', () => {
    render(<TierLadder terms={TERMS} studios={STUDIOS} counts={{ 'loc-a': { qualifying: 12, provisional: true }, 'loc-b': { qualifying: 9, provisional: true } }} paidTier={1} />)
    expect(screen.getAllByText(/provisional/i).length).toBeGreaterThan(0)
  })
})

describe('TierLadder accessibility', () => {
  it('ties the members text to its progress bar', () => {
    render(<TierLadder terms={TERMS} studios={STUDIOS} counts={{ 'loc-a': { qualifying: 7 }, 'loc-b': { qualifying: 8 } }} paidTier={0} />)
    const bar = screen.getAllByRole('progressbar')[0]
    const ids = bar.getAttribute('aria-describedby').split(' ')
    expect(ids.map((i) => document.getElementById(i)?.textContent).join(' ')).toMatch(/3 to Tier 1/)
  })
})
