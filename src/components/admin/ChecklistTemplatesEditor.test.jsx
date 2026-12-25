// @vitest-environment jsdom
//
// What the checklist editor sends, who can open it, and that a failed save
// keeps what was typed.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import ChecklistTemplatesEditor from './ChecklistTemplatesEditor.jsx'

const URL = '/api/checklists/templates'
const TPL = { id: 't1', role: 'staff', day_of_week: 1, enabled: true, name: 'Monday closer', items: [{ id: 'a', label: 'Lights off' }, { id: 'b', label: 'Doors locked' }] }
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
const fail = (error) => ({ ok: false, status: 500, json: async () => ({ success: false, error }) })
let answers
const sent = (method) => fetch.mock.calls.filter(([, init]) => init?.method === method)

// The yes to a question, whether the page or the browser asks it.
const yes = async (name) => { const b = await screen.findByRole('button', { name }).catch(() => null); if (b) fireEvent.click(b) }

beforeEach(() => {
  vi.stubGlobal('confirm', () => true)
  answers = { [`GET ${URL}`]: ok([TPL]) }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => answers[`${init?.method || 'GET'} ${url}`] || ok(null)))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('ChecklistTemplatesEditor', () => {
  it('someone who cannot edit sees the lists and no way to change them', async () => {
    render(<ChecklistTemplatesEditor canEdit={false} />)
    expect(await screen.findByText('Monday closer')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull()
    expect(screen.getByText(/Read-only/)).toBeTruthy()
  })

  it('creates for the role and day pressed, leaving out empty lines', async () => {
    answers[`GET ${URL}`] = ok([])
    render(<ChecklistTemplatesEditor canEdit />)
    // First empty cell: Staff on a Monday.
    fireEvent.click((await screen.findAllByRole('button', { name: /Add/ }))[0])
    fireEvent.change(screen.getByPlaceholderText('e.g. Mon staff closer'), { target: { value: ' Opening ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
    fireEvent.change(screen.getByPlaceholderText('Item 1'), { target: { value: ' Heating on ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(JSON.parse(sent('POST')[0][1].body)).toEqual({ role: 'staff', day_of_week: 1, name: 'Opening', items: [{ label: 'Heating on' }] })
  })

  it('saves an edit with the item ids, and keeps the words when refused', async () => {
    answers[`PATCH ${URL}/t1`] = fail('Could not save')
    render(<ChecklistTemplatesEditor canEdit />)
    fireEvent.click(await screen.findByText('Monday closer'))
    fireEvent.change(screen.getByDisplayValue('Lights off'), { target: { value: 'All lights off' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not save')).toBeTruthy()
    expect(JSON.parse(sent('PATCH')[0][1].body)).toEqual({ name: 'Monday closer', items: [{ id: 'a', label: 'All lights off' }, { id: 'b', label: 'Doors locked' }] })
    expect(screen.getByDisplayValue('All lights off')).toBeTruthy()
  })

  it('removes a checklist only after a yes', async () => {
    render(<ChecklistTemplatesEditor canEdit />)
    fireEvent.click(await screen.findByText('Monday closer'))
    fireEvent.click(await screen.findByRole('button', { name: /^(Remove|Delete)( checklist)?$/ }))
    await yes('Remove it')
    await waitFor(() => expect(sent('DELETE').map(([u]) => u)).toEqual([`${URL}/t1`]))
  })

  it('a list that cannot be read says so', async () => {
    answers[`GET ${URL}`] = fail('Database away')
    render(<ChecklistTemplatesEditor canEdit />)
    expect(await screen.findByText(/Database away/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull()
  })
})
