// @vitest-environment jsdom
//
// HANDOVER.2 — /handover: leaving, changing, deleting and looking back.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import HandoverPage from './HandoverPage'

const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
const now = new Date().toISOString()
const MINE = { id: 'n1', body: 'Rower 4 is down', author: 'Casey Coach', mine: true, edited: false, created_at: now }
const THEIRS = { ...MINE, id: 'n2', body: 'Towels are low', author: 'Nel Next', mine: false }
const DATA = { notes: [MINE, THEIRS], earlier: [], timezone: 'Europe/Dublin', can_write: true, can_sort: true }
const writes = () => fetch.mock.calls.filter(([, init]) => init?.method)
let data

const show = (over = {}) => {
  data = { ...DATA, ...over }
  return render(<HandoverPage studio={{ id: 'loc-1', name: 'North' }} initial={data} />)
}
beforeEach(() => {
  globalThis.fetch = vi.fn(async (_url, init) => json(200, init?.method ? { success: true } : { success: true, data }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('HandoverPage', () => {
  it('leaves a note at this studio, empties the box and reads the list again', async () => {
    show()
    const box = screen.getByLabelText('What should the next team know?')
    fireEvent.click(screen.getByRole('button', { name: 'Leave note' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Write the note first.')
    expect(writes()).toEqual([])
    fireEvent.change(box, { target: { value: '  Door 2 sticks  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Leave note' }))
    await waitFor(() => expect(box.value).toBe(''))
    expect(writes()[0][0]).toBe('/api/schedule/handovers')
    expect(JSON.parse(writes()[0][1].body)).toEqual({ location_id: 'loc-1', body: 'Door 2 sticks' })
    expect(fetch.mock.calls.at(-1)[0]).toBe('/api/schedule/handovers?location_id=loc-1&earlier=1')
  })
  it('keeps the words when saving was refused', async () => {
    show()
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    fetch.mockResolvedValueOnce(json(403, { success: false, error: 'Not today.' }))
    const box = screen.getByLabelText('What should the next team know?')
    fireEvent.change(box, { target: { value: 'Door 2 sticks' } })
    fireEvent.click(screen.getByRole('button', { name: 'Leave note' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Not today.')
    expect(box.value).toBe('Door 2 sticks')
  })
  it('offers Edit and Delete on your own note only', async () => {
    show()
    expect(screen.getAllByRole('button', { name: /^(Edit|Delete):/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Edit: Rower 4 is down', 'Delete: Rower 4 is down'])
    expect(screen.getAllByRole('button', { name: /^Mark as sorted:/ })).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Rower 4 is down' }))
    const box = screen.getByDisplayValue('Rower 4 is down')
    fireEvent.change(box, { target: { value: 'Rower 5 is down' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save change' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(writes()[0]).toMatchObject(['/api/schedule/handovers/n1', { method: 'PATCH', body: '{"body":"Rower 5 is down"}' }])
  })
  it('deletes only after a yes', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Delete: Rower 4 is down' }))
    expect(writes()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Delete note' }))
    await waitFor(() => expect(writes()).toEqual([['/api/schedule/handovers/n1', { method: 'DELETE' }]]))
    await waitFor(() => expect(screen.queryByText('Delete this note?')).toBeNull())
  })
  it('says who sorted an earlier note, and when nobody did', async () => {
    show({ notes: [], earlier: [{ ...THEIRS, sorted_at: now, sorted_by: 'Casey Coach' }, { ...THEIRS, id: 'n3', body: 'Old one', sorted_at: null, sorted_by: null }] })
    expect(screen.getByText('No notes waiting.')).toBeTruthy()
    expect(screen.getByText(/^Sorted by Casey Coach, Today/)).toBeTruthy()
    expect(screen.getByText('Not marked as sorted')).toBeTruthy()
    await waitFor(() => expect(fetch).toHaveBeenCalled())
  })
  it('has no box for somebody not on today, and no buttons at all while viewing as somebody', async () => {
    show({ can_write: false })
    expect(screen.queryByLabelText('What should the next team know?')).toBeNull()
    expect(screen.getByText(/Only people on today/)).toBeTruthy()
    cleanup()
    show({ can_write: false, can_sort: false })
    expect(screen.queryByRole('button')).toBeNull()
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  })
})
