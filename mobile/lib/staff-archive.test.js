import { describe, it, expect } from 'vitest'
import { activeStaff, archivedLine, archivedMessage, canArchiveAt, canSeeArchive, doorsAnswer, shiftLine } from './staff-archive.js'

const owner = { id: 'me', role: 'staff', rolesByLocation: { a: 'owner', b: 'staff' } }
const coach = { id: 'p', role: 'staff', active: true }

describe('who is offered the archive (STAFFARCH.1)', () => {
  it('owners and managers of some studio, and masters', () => {
    expect(canSeeArchive(owner)).toBe(true)
    expect(canSeeArchive({ rolesByLocation: { a: 'manager' } })).toBe(true)
    expect(canSeeArchive({ rolesByLocation: { a: 'head_coach' } })).toBe(false)
    expect(canSeeArchive({ isMaster: true })).toBe(true)
    expect(canSeeArchive(null)).toBe(false)
  })
  it('Archive only at a studio they own, never on themselves, an owner or a master', () => {
    expect(canArchiveAt(owner, coach, { location_id: 'a', role: 'staff' })).toBe(true)
    expect(canArchiveAt(owner, coach, { location_id: 'b', role: 'staff' })).toBe(false)
    expect(canArchiveAt(owner, { ...coach, id: 'me' }, { location_id: 'a', role: 'staff' })).toBe(false)
    expect(canArchiveAt(owner, { ...coach, role: 'master' }, { location_id: 'a', role: 'staff' })).toBe(false)
    expect(canArchiveAt(owner, coach, { location_id: 'a', role: 'owner' })).toBe(false)
    expect(canArchiveAt({ id: 'm', isMaster: true }, { ...coach, role: 'owner' }, { location_id: 'a', role: 'owner' })).toBe(true)
  })
})

it('the active list leaves out leavers and other studios', () => {
  const rows = [{ id: 1, active: true, profile_locations: [{ location_id: 'a' }] }, { id: 2, active: false, profile_locations: [{ location_id: 'a' }] }, { id: 3, active: true, profile_locations: [] }]
  expect(activeStaff(rows, null).map((r) => r.id)).toEqual([1, 3])
  expect(activeStaff(rows, 'a').map((r) => r.id)).toEqual([1])
})

it('the words', () => {
  expect(shiftLine({ date: '2027-01-04', start_time: '06:00:00', end_time: '09:00:00', name: 'Early' })).toBe('Mon 4 Jan, 06:00 to 09:00, Early')
  expect(archivedLine({ archived_at: '2026-12-29T23:30:00Z', timezone: 'Europe/Dublin', archived_by: 'Olive Owner' })).toBe('Archived 29 Dec 2026 by Olive Owner')
  expect(archivedLine({ archived_at: null })).toBe('Date not recorded')
  expect(archivedMessage('Sam', 'North', { removed_shifts: 1 }, null)).toBe('Sam is archived at North. 1 shift now needs cover.')
})

it('says plainly whether the doors went off', () => {
  const row = { full_name: 'Sam', location_name: 'North' }
  expect(doorsAnswer(row, { success: true, data: { doors_open: false } })[0]).toBe('Doors are off')
  expect(doorsAnswer(row, { success: true, data: { doors_open: true } })[0]).toBe('Doors may still be on')
  expect(doorsAnswer(row, { success: false, error: 'No.' })).toEqual(['Doors not turned off', 'No.'])
})
