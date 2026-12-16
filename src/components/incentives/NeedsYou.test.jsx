// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }))

import NeedsYou from './NeedsYou'

afterEach(cleanup)

const item = (over = {}) => ({
  plan_id: 'p1', kind: 'cleanliness', location_id: null, period: '2027-01', label: 'Cleanliness, January 2027', due_since: '2027-02-01', ...over,
})

describe('NeedsYou', () => {
  it('says nothing needs you when the list is empty', () => {
    render(<NeedsYou items={[]} />)
    expect(screen.getByText('Nothing needs you')).toBeTruthy()
  })

  it('links each item to its entry panel', () => {
    render(<NeedsYou items={[item(), item({ kind: 'coaching', period: '2026-Q4', label: 'Coaching standards, Studio A, Q4 2026' })]} />)
    expect(screen.getByRole('link', { name: /Cleanliness, January 2027/ }).getAttribute('href')).toBe('/dashboard/plan/p1#enter-cleanliness-2027-01')
    expect(screen.getByRole('link', { name: /Coaching standards/ }).getAttribute('href')).toBe('/dashboard/plan/p1#enter-coaching-2026-Q4')
    expect(screen.queryByText('Nothing needs you')).toBeNull()
  })

  it('says when it could not check, never "Nothing needs you"', () => {
    render(<NeedsYou items={[]} error />)
    expect(screen.getByText(/could not check/i)).toBeTruthy()
    expect(screen.queryByText('Nothing needs you')).toBeNull()
  })
})
