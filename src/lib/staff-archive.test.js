// STAFFARCH.1 — who may archive whom, and what the Archived tab lists. Invented names.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { doorsStillOnFrom, archiveErrorAnswer, archiveStudioIds, canArchiveStaffAt, listArchivedStaff, recordStudioDeparture } from './staff-archive.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

const person = (roles, extra = {}) => ({
  id: 'me', isMaster: false, role: Object.values(roles)[0], rolesByLocation: roles,
  locations: Object.keys(roles).map((id) => ({ id })), ...extra,
})
const owner = person({ a: 'owner', b: 'staff' })
const master = person({}, { isMaster: true, role: 'master', profileRole: 'master', locations: [{ id: 'a' }, { id: 'b' }] })

describe('canArchiveStaffAt', () => {
  const coach = { id: 'p1', role: 'staff' }
  it('an owner, at a studio they own, and nowhere else', () => {
    expect(canArchiveStaffAt(owner, coach, 'a', 'staff')).toBe(true)
    expect(canArchiveStaffAt(owner, coach, 'b', 'staff')).toBe(false)
    expect(canArchiveStaffAt(person({ a: 'manager' }), coach, 'a', 'staff')).toBe(false)
  })
  it('an owner never touches themselves, another owner or a master; a master may, but not themselves', () => {
    expect(canArchiveStaffAt(owner, { id: 'me', role: 'staff' }, 'a', 'staff')).toBe(false)
    expect(canArchiveStaffAt(owner, { id: 'p', role: 'staff' }, 'a', 'owner')).toBe(false)
    expect(canArchiveStaffAt(owner, { id: 'p', role: 'owner' }, 'a', 'staff')).toBe(false)
    expect(canArchiveStaffAt(owner, { id: 'p', role: 'master' }, 'a', 'staff')).toBe(false)
    expect(canArchiveStaffAt(master, { id: 'p', role: 'owner' }, 'a', 'owner')).toBe(true)
    expect(canArchiveStaffAt(master, { id: 'me', role: 'master' }, 'a', 'owner')).toBe(false)
  })
})

const seed = () => createFakeDb({ tables: {
  locations: [{ id: 'a', name: 'North', timezone: 'Europe/Dublin' }, { id: 'b', name: 'South', timezone: 'Europe/Dublin' }],
  profiles: [
    { id: 'me', full_name: 'Olive Owner', role: 'owner', active: true, deleted_at: null, is_service_account: false },
    { id: 'p1', full_name: 'Sam Sample', role: 'staff', active: true, deleted_at: null, is_service_account: false },
    { id: 'p2', full_name: 'Una Usual', role: 'manager', active: false, deleted_at: null, is_service_account: false },
    { id: 'p3', full_name: 'Nomad None', role: 'staff', active: false, deleted_at: null, is_service_account: false },
    { id: 'p4', full_name: 'Gone Person', role: 'staff', active: false, deleted_at: '2026-01-01', is_service_account: false },
  ],
  profile_locations: [
    { id: 'l1', profile_id: 'p1', location_id: 'b', role: 'staff' },
    { id: 'l2', profile_id: 'p2', location_id: 'a', role: 'manager', unifi_door_access: true, unifi_user_id: 'u2' }, { id: 'l3', profile_id: 'p2', location_id: 'b', role: 'staff' },
  ],
  staff_studio_archive: [
    { profile_id: 'p1', location_id: 'a', role: 'head_coach', link: { unifi_door_access: true, unifi_user_id: 'u1' }, archived_at: '2026-12-20T10:00:00Z', archived_by: 'me' },
    { profile_id: 'p1', location_id: 'c', role: 'staff', link: {}, archived_at: '2026-12-21T10:00:00Z', archived_by: null },
  ],
  audit_events: [
    { id: 'e1', action: 'profile.deactivated', category: 'business', target_profile_id: 'p2', occurred_at: '2026-11-01T10:00:00Z', actor_label: 'Mel Master <mel@example.test>' },
  ],
} })

describe('listArchivedStaff', () => {
  it('a deactivated person whose doors did not go off is marked, at that studio only (ONBOARD.2)', async () => {
    const { data } = await listArchivedStaff({ db: seed(), user: master })
    expect(data.filter((r) => r.profile_id === 'p2').map((r) => [r.location_id, r.doors_open]).sort()).toEqual([['a', true], ['b', false]])
  })
  it('an owner sees their own studio only: archived people and deactivated ones', async () => {
    const { data } = await listArchivedStaff({ db: seed(), user: owner })
    expect(data.map((r) => [r.full_name, r.role, r.location_name, r.archived_by, r.can_restore])).toEqual([
      ['Sam Sample', 'head_coach', 'North', 'Olive Owner', true],
      ['Una Usual', 'manager', 'North', 'Mel Master', true],
    ])
    expect(JSON.stringify(data)).not.toContain('@')
    expect(data.map((r) => r.doors_open)).toEqual([true, false])
    expect(JSON.stringify(data)).not.toContain('u1')
  })
  it('a master sees every studio, and people with no studio at all, but never a deleted one', async () => {
    const { data } = await listArchivedStaff({ db: seed(), user: master })
    expect(data.map((r) => r.key).sort()).toEqual(['p1:a', 'p1:c', 'p2:a', 'p2:b', 'p3:none'])
    expect(data.find((r) => r.key === 'p3:none')).toMatchObject({ can_restore: false, archived_at: null })
  })
  it('somebody who manages nowhere gets nothing', async () => {
    const coach = person({ a: 'head_coach' })
    expect(archiveStudioIds(coach)).toEqual([])
    expect(await listArchivedStaff({ db: seed(), user: coach })).toEqual({ ok: true, data: [] })
  })
  it('a failed read is a failure, never an empty archive', async () => {
    const db = createFakeDb({ tables: {}, errors: { staff_studio_archive: { select: { message: 'boom' } } } })
    expect(await listArchivedStaff({ db, user: master })).toEqual({ ok: false })
  })
})

it('recordStudioDeparture never stores the joined studio, and never throws', async () => {
  const db = createFakeDb({ tables: { staff_studio_archive: [] } })
  await recordStudioDeparture({ db, actorId: 'me', link: { profile_id: 'p1', location_id: 'a', role: 'staff', permissions: { x: true }, locations: { settings: { secret: 1 } } } })
  expect(db.tables.staff_studio_archive[0]).toMatchObject({ role: 'staff', archived_by: 'me', link: { permissions: { x: true } } })
  expect(JSON.stringify(db.tables.staff_studio_archive)).not.toContain('secret')
  expect(await recordStudioDeparture({ db: { from() { throw new Error('x') } }, actorId: 'me', link: {} })).toBe(false)
})

it('an unreadable archive never passes for "their doors are off"', async () => {
  const db = createFakeDb({ tables: {}, errors: { staff_studio_archive: { select: { message: 'boom' } } } })
  await expect(doorsStillOnFrom(db, 'p1', 'a')).rejects.toThrow(/nothing was changed/)
})

it('archiveErrorAnswer: known refusals in words, database text never', () => {
  expect(archiveErrorAnswer('staff_reaches_all: x').status).toBe(409)
  expect(archiveErrorAnswer('Cannot deactivate the last active master. Promote').status).toBe(409)
  expect(archiveErrorAnswer('relation "x" does not exist').error).not.toContain('relation')
})
