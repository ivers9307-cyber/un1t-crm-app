// @vitest-environment jsdom
//
// HANDOVER.1 — "Handover" on web Today: the open notes, and Sorted after a yes.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import HandoverNotes from './HandoverNotes'

const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
const NOTE = { id: 'n1', body: 'Rower 4 is down', author: 'Casey Coach', mine: false, edited: false, created_at: new Date().toISOString() }
const answer = (notes, over = {}) => json(200, { success: true, data: { notes, timezone: 'Europe/Dublin', can_sort: true, ...over } })

beforeEach(() => { globalThis.fetch = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('HandoverNotes', () => {
  it('draws nothing when there are no notes', async () => {
    fetch.mockResolvedValue(answer([]))
    const { container } = render(<HandoverNotes locationId="loc-1" />)
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/schedule/handovers?location_id=loc-1'))
    expect(container.innerHTML).toBe('')
  })
  it('draws the notes the page sent at once, then takes the newer list', async () => {
    fetch.mockResolvedValue(answer([]))
    const initial = { notes: [NOTE], timezone: 'Europe/Dublin', can_sort: true }
    render(<HandoverNotes locationId="loc-1" initial={initial} />)
    expect(screen.getByText('Rower 4 is down')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Rower 4 is down')).toBeNull())
  })
  it('reads again when the page is refreshed', async () => {
    fetch.mockResolvedValue(answer([]))
    const sent = (notes) => ({ notes, timezone: 'Europe/Dublin', can_sort: true })
    const { rerender } = render(<HandoverNotes locationId="loc-1" initial={sent([])} />)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    fetch.mockResolvedValue(answer([NOTE]))
    rerender(<HandoverNotes locationId="loc-1" initial={sent([NOTE])} />)
    expect(await screen.findByText('Rower 4 is down')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('shows the newest three, counts them all and links to the page', async () => {
    fetch.mockResolvedValue(answer([1, 2, 3, 4].map((n) => ({ ...NOTE, id: `n${n}`, body: `Note ${n}` }))))
    render(<HandoverNotes locationId="loc-1" />)
    await screen.findByText('Note 3')
    expect(screen.queryByText('Note 4')).toBeNull()
    expect(screen.getByRole('heading').textContent).toBe('Handover 4')
    expect(screen.getByRole('link', { name: 'View all' }).getAttribute('href')).toBe('/handover')
  })
  it('says so when the notes could not be read', async () => {
    fetch.mockResolvedValue(json(500, { success: false }))
    render(<HandoverNotes locationId="loc-1" />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not load/)
  })
  it('marks a note as sorted only after a yes', async () => {
    fetch.mockResolvedValueOnce(answer([NOTE])).mockResolvedValueOnce(json(200, { success: true })).mockResolvedValueOnce(answer([]))
    render(<HandoverNotes locationId="loc-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sorted: Rower 4 is down' }))
    expect(fetch).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Mark as sorted' }))
    await waitFor(() => expect(screen.queryByText('Rower 4 is down')).toBeNull())
    expect(fetch.mock.calls[1]).toEqual(['/api/schedule/handovers/n1/sorted', { method: 'POST' }])
  })
  it('keeps the note and says why when it was refused; no button while viewing as somebody', async () => {
    fetch.mockResolvedValueOnce(answer([NOTE])).mockResolvedValueOnce(json(500, { success: false, error: 'Something went wrong.' }))
    render(<HandoverNotes locationId="loc-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sorted: Rower 4 is down' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mark as sorted' }))
    expect(await screen.findByText('Something went wrong.')).toBeTruthy()
    expect(screen.getByText('Rower 4 is down')).toBeTruthy()
    cleanup()
    fetch.mockResolvedValueOnce(answer([NOTE], { can_sort: false }))
    render(<HandoverNotes locationId="loc-1" />)
    await screen.findByText('Rower 4 is down')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
