// @vitest-environment jsdom
// TEAMSTEPS.1
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import StaffOverview from './StaffOverview'

afterEach(cleanup)
const row = (app) => ({ profile_id: '1', full_name: 'Ann Example', location_name: 'Northside', steps: { details: ['no', 'Not checked'], policies: ['some', '2 of 3 agreed'], photo: ['unknown', 'Could not check'], app } })
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent)

it('one row per person, in words, with nothing to press', () => {
  render(<StaffOverview rows={[row(['done', 'Has it'])]} />)
  expect(headers()).toEqual(['Name', 'Studio', 'Details', 'Policies', 'Photo', 'App'])
  expect(screen.getByRole('table', { name: 'The whole team' })).toBeTruthy()
  for (const words of ['Not checked', '2 of 3 agreed', 'Could not check', 'Has it']) expect(screen.getByText(words)).toBeTruthy()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
})
it('no App column for somebody who may not see phones', () => {
  render(<StaffOverview rows={[row(['hidden', 'Admins only'])]} />)
  expect(headers()).not.toContain('App')
  expect(screen.queryByText(/Not seen/)).toBeNull()
})
