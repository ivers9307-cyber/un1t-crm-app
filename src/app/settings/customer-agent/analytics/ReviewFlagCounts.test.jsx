// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import ReviewFlagCounts from './ReviewFlagCounts'

const COUNTS = [
  { flag: 'wrong_date_or_time', label: 'Wrong date or time', count: 12 },
  { flag: 'premature_confirmation', label: 'Said "done" too early', count: 6 },
  { flag: 'tone', label: 'Tone', count: 0 },
]

afterEach(() => { cleanup() })

describe('ReviewFlagCounts', () => {
  it('lists each flag that was filed with its count, in the order given', () => {
    render(<ReviewFlagCounts counts={COUNTS} />)
    expect(screen.getByText('What the reviewer flagged')).toBeTruthy()
    const items = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual(['Wrong date or time12', 'Said "done" too early6'])
    expect(screen.getByText(/before the fixed list of flags are not counted/)).toBeTruthy()
  })

  it('leaves out a flag never filed', () => {
    render(<ReviewFlagCounts counts={COUNTS} />)
    expect(screen.queryByText('Tone')).toBeNull()
  })

  it('draws nothing when nothing was flagged', () => {
    const { container } = render(<ReviewFlagCounts counts={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('draws nothing when the counts could not be read: never a zero that was not read', () => {
    const { container } = render(<ReviewFlagCounts counts={null} />)
    expect(container.innerHTML).toBe('')
  })
})
