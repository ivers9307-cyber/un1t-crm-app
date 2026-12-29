// @vitest-environment jsdom
// STAFFARCH.1 — archiving from the list, and restoring from the archive. Invented names.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import StaffSearchableList from './StaffSearchableList'
import ArchivedStaffList from './ArchivedStaffList'

const NORTH = { id: 'a', name: 'North' }
const SOUTH = { id: 'b', name: 'South' }
const at = (...s) => s.map((x) => ({ location_id: x.id, role: 'staff', locations: { name: x.name } }))
const STAFF = [
  { id: 's1', full_name: 'Sam Sample', email: 's@example.test', role: 'staff', active: true, profile_locations: at(NORTH, SOUTH) },
  { id: 's2', full_name: 'Una Usual', email: 'u@example.test', role: 'staff', active: true, profile_locations: at(SOUTH) },
]
const SHIFT = { date: '2027-01-04', start_time: '06:00:00', end_time: '09:00:00', name: 'Early' }
const answer = (body, ok = true) => ({ ok, json: async () => body })
const list = () => render(<StaffSearchableList staff={STAFF} canEditFns={{}} studios={[NORTH, SOUTH]} archivableById={{ s1: [NORTH, SOUTH] }} />)

beforeEach(() => { refresh.mockClear(); global.fetch = vi.fn() })
afterEach(cleanup)

describe('the Active list', () => {
  it('filters by studio, and offers Archive only where allowed', () => {
    list()
    expect(screen.queryByRole('button', { name: 'Archive Una Usual' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Studio'), { target: { value: 'a' } })
    expect(screen.queryByText('Una Usual')).toBeNull()
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })

  it('asks which studio, lists the shifts, and only then archives', async () => {
    fetch.mockResolvedValueOnce(answer({ success: true, data: { last_studio: false, shifts: [SHIFT] } }))
    list()
    fireEvent.click(screen.getByRole('button', { name: 'Archive Sam Sample' }))
    fireEvent.click(screen.getByRole('button', { name: 'Archive' })) // no studio yet
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Which studio have they left?'), { target: { value: 'a' } })
    expect(await screen.findByText(/4 Jan, 06:00 to 09:00, Early/)).toBeTruthy()
    fetch.mockResolvedValueOnce(answer({ success: true, data: { last_studio: false, removed_shifts: 1 } }))
    fireEvent.click(screen.getByRole('button', { name: 'Archive from North' }))
    expect(await screen.findByText('Sam Sample is archived at North. 1 shift now needs cover.')).toBeTruthy()
    expect(fetch.mock.calls.map(([u, o]) => [u, o?.method])).toEqual([
      ['/api/staff/s1/studios/a/archive', undefined], ['/api/staff/s1/studios/a/archive', 'POST'],
    ])
    expect(refresh).toHaveBeenCalled()
  })

  it('a check that failed says so and does not archive', async () => {
    fetch.mockResolvedValue(answer({ success: false, error: 'No.' }, false))
    list()
    fireEvent.change(screen.getByLabelText('Studio'), { target: { value: 'a' } })
    fireEvent.click(screen.getByRole('button', { name: 'Archive Sam Sample' }))
    expect(await screen.findByText('No.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('the Archived list', () => {
  const row = { key: 's3:a', profile_id: 's3', full_name: 'Gil Gone', role: 'reception', location_id: 'a', location_name: 'North', timezone: 'Europe/Dublin', archived_at: '2026-12-20T10:00:00Z', archived_by: 'Olive Owner', can_restore: true }

  it('shows who, when and by whom, and restores after a yes', async () => {
    fetch.mockResolvedValue(answer({ success: true, data: {} }))
    render(<ArchivedStaffList rows={[row, { ...row, key: 's4:a', full_name: 'No Date', archived_at: null, archived_by: null, can_restore: false }]} studios={[NORTH]} />)
    expect(screen.getAllByText('Reception')).toHaveLength(2)
    expect(screen.getByText('Olive Owner')).toBeTruthy()
    expect(screen.getByText('Date not recorded')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Restore Gil Gone at North' }))
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/staff/s3/studios/a/restore', { method: 'POST' }))
    expect(await screen.findByText(/Gil Gone is back at North/)).toBeTruthy()
  })

  it('doors that may still be on are flagged, and can be tried again', async () => {
    fetch.mockResolvedValueOnce(answer({ success: true, data: { doors_open: true } })).mockResolvedValueOnce(answer({ success: true, data: { doors_open: false } }))
    render(<ArchivedStaffList rows={[{ ...row, doors_open: true }]} studios={[NORTH]} />)
    expect(screen.getAllByText('Doors may still be on').length).toBeGreaterThan(0)
    const button = () => screen.getByRole('button', { name: 'Turn off doors for Gil Gone at North' })
    fireEvent.click(button())
    expect(await screen.findByText(/did not answer/)).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith('/api/staff/s3/studios/a/archive', { method: 'POST' })
    fireEvent.click(button())
    expect(await screen.findByText("Gil Gone's doors at North are off.")).toBeTruthy()
  })
})
