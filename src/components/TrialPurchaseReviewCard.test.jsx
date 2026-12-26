// @vitest-environment jsdom
// STUCKTRIAL.1 — the card says which class to book by hand.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import TrialPurchaseReviewCard from './TrialPurchaseReviewCard'

const ITEM = { id: 'tp1', kind: 'grant', title: 'Ava Byrne', amount: 39, submittedAt: '2026-12-26T15:52:00Z', why: 'Glofox refused the plan purchase.', reasons: [], chosenClass: 'TETRA, Sun 27 Dec, 09:00' }
afterEach(cleanup)

describe('TrialPurchaseReviewCard class line', () => {
  it('names the class and says marking granted does not book it', () => {
    render(<TrialPurchaseReviewCard item={ITEM} />)
    expect(screen.getByText('TETRA, Sun 27 Dec, 09:00')).toBeTruthy()
    expect(screen.getByText(/Mark granted does not book it/)).toBeTruthy()
  })
  it('a help card names the class without the granting note', () => {
    render(<TrialPurchaseReviewCard item={{ ...ITEM, kind: 'help' }} />)
    expect(screen.getByText('TETRA, Sun 27 Dec, 09:00')).toBeTruthy()
    expect(screen.queryByText(/Mark granted does not book it/)).toBeNull()
  })
  it('shows no class line when none was picked', () => {
    render(<TrialPurchaseReviewCard item={{ ...ITEM, chosenClass: null }} />)
    expect(screen.queryByText(/Wants to book/)).toBeNull()
  })
})
