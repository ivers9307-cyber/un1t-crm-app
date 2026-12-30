// @vitest-environment jsdom
// ONBOARD.4 — the wizard opened for one new person. Invented names.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
import ContractIssueWizard from './ContractIssueWizard'

const staff = [{ id: 'p', full_name: 'Robin Vale', email: 'r@example.test', employment_type: 'fte', profile_locations: [{ location_id: 'a' }] }]
const templates = [{
  id: 't', name: 'Salaried', version: 1, organization_id: 'o', employment_type: 'fte', active: true, body_markdown: 'With {{legal_entity_name}}. Starts {{start_date}}, paid {{pay_day}}',
  variables_schema: [{ key: 'start_date', label: 'Start', type: 'date', required: true }, { key: 'pay_day', label: 'Pay day', type: 'text', required: true }],
}]
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async (url) => ({
  ok: true, status: 200,
  json: async () => (url === '/api/contracts' ? { success: true, data: { id: 'c' } } : { success: true, data: String(url).startsWith('/api/staff') ? staff : templates }),
}))))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const open = (start) => render(<ContractIssueWizard issuerName="Sam Lee" locationOrgs={{ a: 'o' }} start={{ profileId: 'p', name: 'Robin Vale', words: '', vars: {}, templateId: null, ...start }} />)

it('goes straight to the finished text when nothing is missing, and sends nothing by itself', async () => {
  open({ templateId: 't', vars: { start_date: '2027-03-01', pay_day: 'Friday' }, locationVars: { legal_entity_name: 'Example Ltd' } })
  expect(await screen.findByText(/With Example Ltd. Starts 2027-03-01, paid Friday/)).toBeTruthy()
  expect(fetch.mock.calls.every(([url]) => url !== '/api/contracts')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: /Issue contract/ }))
  await waitFor(() => expect(fetch.mock.calls.at(-1)[0]).toBe('/api/contracts'))
  expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toMatchObject({ profile_id: 'p', template_id: 't', issuer_signature: 'Sam Lee', variables: { start_date: '2027-03-01', pay_day: 'Friday' } })
})
it('stops at the details when one is missing, with the known one filled in', async () => {
  open({ templateId: 't', vars: { start_date: '2027-03-01' } })
  expect((await screen.findByLabelText(/Start/)).value).toBe('2027-03-01')
  expect(screen.getByLabelText(/Pay day/).value).toBe('')
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true)
  // Going back is not undone.
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(await screen.findByRole('combobox')).toBeTruthy()
})
it('with no template it says why and starts at the choice', async () => {
  open({ words: 'Part-time on a salary. Choose their contract by hand' })
  expect(await screen.findByText(/Part-time on a salary/)).toBeTruthy()
  expect(screen.getByRole('combobox').value).toBe('')
})
