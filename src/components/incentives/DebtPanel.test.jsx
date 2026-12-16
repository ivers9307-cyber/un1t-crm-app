// @vitest-environment jsdom
// INCPLAN.2 — the debt milestones and the base rise, for a plan whose terms have them.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import DebtPanel from './DebtPanel'

afterEach(cleanup)

const TERMS = { base: 1000, debt: { per_milestone: 100, milestones: 3 }, base_rise: { amount: 200, condition: 'Made-up condition' } }
const debt = (over = {}) => ({ opening: 1000, balances: [{ day: '2027-01-15', amount: 850 }, { day: '2027-02-15', amount: 780 }], reached: [1, 2], confirmed: [1], earned: 100, unreadable: false, ...over })
const item = (name) => screen.getAllByRole('listitem').find((li) => li.textContent.includes(name))

describe('DebtPanel', () => {
  it('shows the opening and latest balance, each milestone\'s state in words, the conditions and the amount earned', () => {
    render(<DebtPanel terms={TERMS} debt={debt()} baseRise={null} inputsUnreadable={false} />)
    expect(screen.getByText('€1,000.00')).toBeTruthy()
    expect(screen.getByText(/€780\.00/)).toBeTruthy()
    expect(within(item('Milestone 1')).getByText('Confirmed')).toBeTruthy()
    expect(within(item('Milestone 2')).getByText(/Reached/)).toBeTruthy()
    expect(within(item('Milestone 3')).getByText('Not yet')).toBeTruthy()
    expect(screen.getByText(/accountant/i)).toBeTruthy()
    expect(screen.getByText(/new borrowing/i)).toBeTruthy()
    expect(screen.getByText(/cash reserve/i)).toBeTruthy()
    expect(screen.getByText('€100.00')).toBeTruthy()
  })

  it('an opening not entered is said so, and the amount earned is not known, never €0', () => {
    const { container } = render(<DebtPanel terms={TERMS} debt={debt({ opening: null, balances: [], reached: [], confirmed: [], earned: null })} baseRise={null} inputsUnreadable={false} />)
    expect(screen.getAllByText(/not entered yet/i).length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/€0(?![\d,])/)
  })

  it('the base rise: not delivered yet, or delivered with the month the raise starts', () => {
    render(<DebtPanel terms={TERMS} debt={debt()} baseRise={null} inputsUnreadable={false} />)
    expect(screen.getByText('Made-up condition')).toBeTruthy()
    expect(screen.getByText('Not delivered yet')).toBeTruthy()
    cleanup()
    render(<DebtPanel terms={TERMS} debt={debt()} baseRise={{ delivered_on: '2027-03-10' }} inputsUnreadable={false} />)
    expect(screen.getByText(/Delivered 10 March 2027/)).toBeTruthy()
    expect(screen.getByText(/April 2027/)).toBeTruthy()
  })

  it('figures that could not be read are said so: never "Not delivered yet"', () => {
    render(<DebtPanel terms={TERMS} debt={debt({ unreadable: true, opening: null, balances: [], reached: [], confirmed: [], earned: null })} baseRise={null} inputsUnreadable />)
    expect(screen.queryByText('Not delivered yet')).toBeNull()
    expect(screen.getAllByText(/could not be read/i).length).toBeGreaterThan(0)
  })

  it('renders only the base rise when the terms have no debt', () => {
    render(<DebtPanel terms={{ base: 1000, base_rise: TERMS.base_rise }} debt={null} baseRise={null} inputsUnreadable={false} />)
    expect(screen.queryByText(/Milestone/)).toBeNull()
    expect(screen.getByText('Not delivered yet')).toBeTruthy()
  })
})
