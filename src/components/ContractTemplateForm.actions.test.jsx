// @vitest-environment jsdom
//
// What the template form sends when it creates and when it saves.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push }) }))

import ContractTemplateForm from './ContractTemplateForm'

let answer
beforeEach(() => {
  push.mockClear(); refresh.mockClear()
  answer = { ok: true, status: 200, body: { success: true } }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: answer.ok, status: answer.status, json: async () => answer.body })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const sent = () => { const [url, init] = fetch.mock.calls.at(-1); return [init.method, url, JSON.parse(init.body)] }

const initial = {
  id: 't-1', name: 'Coach', description: null, employment_type: 'fte', active: true, body_markdown: 'Hello {{start_date}}',
  variables_schema: [{ key: 'start_date', label: 'Start date', type: 'date', required: true, default: '2027-01-04' }],
}

describe('ContractTemplateForm', () => {
  it('creates: POST, half-written details left out, an empty default left off', async () => {
    const { container } = render(<ContractTemplateForm />)
    fireEvent.change(screen.getByPlaceholderText(/e.g. Coach/), { target: { value: 'New one' } })
    fireEvent.change(container.querySelector('textarea'), { target: { value: 'Text {{size}}' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Add/ }))
    fireEvent.change(screen.getAllByPlaceholderText(/start_date/)[0], { target: { value: 'si ze!' } })
    fireEvent.change(screen.getAllByPlaceholderText(/^label/i)[0], { target: { value: 'Shirt size' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create template' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/contracts/templates'))
    expect(sent()).toEqual(['POST', '/api/contract-templates', {
      name: 'New one', description: null, body_markdown: 'Text {{size}}', employment_type: 'both', auto_for: null, active: true,
      variables_schema: [{ key: 'size', label: 'Shirt size', type: 'text', required: false }],
    }])
    expect(refresh).toHaveBeenCalled()
  })

  it('saves: PATCH with every field, the default kept and Active off', async () => {
    render(<ContractTemplateForm initial={initial} isEdit />)
    fireEvent.change(screen.getByPlaceholderText(/Internal note/), { target: { value: 'For coaches' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Active/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(sent()).toEqual(['PATCH', '/api/contract-templates/t-1', {
      name: 'Coach', description: 'For coaches', body_markdown: 'Hello {{start_date}}', employment_type: 'fte', auto_for: null, active: false,
      variables_schema: initial.variables_schema,
    }])
  })

  it('is used for new people when chosen, and not once its employment type stops fitting', async () => {
    render(<ContractTemplateForm initial={{ ...initial, auto_for: 'hourly' }} isEdit />)
    const auto = screen.getByLabelText('Use it for new people')
    expect([...auto.options].map((o) => o.value)).toEqual(['', 'salary', 'hourly'])
    fireEvent.change(auto, { target: { value: 'salary' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(sent()[2].auto_for).toBe('salary'))
    cleanup()
    render(<ContractTemplateForm initial={{ ...initial, auto_for: 'hourly' }} isEdit />)
    fireEvent.change(screen.getByLabelText('Employment type'), { target: { value: 'contractor' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(sent()[2].auto_for).toBeNull())
  })

  it('removing a detail leaves it out', async () => {
    render(<ContractTemplateForm initial={initial} isEdit />)
    fireEvent.click(screen.getByRole('button', { name: /Remove/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(sent()[2].variables_schema).toEqual([])
  })

  it('a refusal is shown, stays on the page and keeps the text', async () => {
    answer = { ok: false, status: 500, body: { success: false, error: 'No answer' } }
    const { container } = render(<ContractTemplateForm initial={initial} isEdit />)
    fireEvent.change(container.querySelector('textarea'), { target: { value: 'My long text' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('No answer')).toBeTruthy()
    expect(container.querySelector('textarea').value).toBe('My long text')
    expect(push).not.toHaveBeenCalled()
  })
})
