// @vitest-environment jsdom
// ONBOARD.4 — adding someone says which contract they will get, before saving.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import StaffForm from './StaffForm.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: {} }) })))
afterEach(cleanup)
const A = 'a0000000-0000-4000-8000-00000000000a'
const draw = (contractRules) => {
  render(<StaffForm locations={[{ id: A, name: 'Alpha', slug: 'alpha', features: {}, organization_id: 'o' }]} callerIsMaster callerOwnerLocationIds={[A]} contractRules={contractRules} />)
  fireEvent.change(screen.getByLabelText('Add a studio'), { target: { value: A } })
}
const line = () => screen.queryByText(/^Contract: /)?.textContent

it('follows the pay and the start date as they are typed', () => {
  draw({ o: [{ id: 't', name: 'Salaried', auto_for: 'salary' }] })
  expect(line()).toBe('Contract: none yet. Add their pay and start date first.')
  fireEvent.change(screen.getByLabelText('Annual salary (€)'), { target: { value: '1000' } })
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2027-03-01' } })
  expect(line()).toBe('Contract: Salaried. It will be ready for an organisation admin to check, sign and send.')
  fireEvent.click(screen.getByRole('button', { name: 'Hourly' }))
  fireEvent.change(screen.getByLabelText('Hourly rate (€)'), { target: { value: '5' } })
  expect(line()).toBe('Contract: none yet. No contract is set for employees paid by the hour.')
})
it('says nothing when the rules could not be read', () => {
  draw(null)
  expect(line()).toBeUndefined()
})
