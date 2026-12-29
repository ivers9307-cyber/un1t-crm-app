// ONBOARD.2 — the hourly half of leaving. Invented names and addresses.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/unifi-access', () => ({ getUnifiConfig: vi.fn(async () => ({ configured: true })), revokeUnifiUserPolicies: vi.fn() }))
vi.mock('@/lib/postmark', () => ({ sendEmail: vi.fn(async () => ({ ErrorCode: 0 })) }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { leavingEmail, runStaffLeaving } from './staff-leaving-run.js'
import { revokeUnifiUserPolicies } from '@/lib/unifi-access'
import { sendEmail } from '@/lib/postmark'

const person = (id, over = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, role: 'staff', active: true, unifi_door_access: true, deleted_at: null, is_service_account: false, ...over })
process.env.NEXT_PUBLIC_APP_URL ||= 'https://crm.example.test'
let db
beforeEach(() => {
  vi.clearAllMocks()
  sendEmail.mockResolvedValue({ ErrorCode: 0 })
  revokeUnifiUserPolicies.mockReset()
  db = createFakeDb({ tables: {
    locations: [
      { id: 'dub', name: 'North', timezone: 'Europe/Dublin', organization_id: 'o1', settings: {} },
      { id: 'ny', name: 'West', timezone: 'America/New_York', organization_id: 'o1', settings: {} },
    ],
    profiles: [person('sol'), person('own', { role: 'owner' }), person('mgr'), person('adm'), person('gone', { active: false })],
    profile_locations: [
      { id: '1', profile_id: 'sol', location_id: 'dub', role: 'manager', unifi_door_access: true, unifi_user_id: 'u1' },
      { id: '2', profile_id: 'sol', location_id: 'ny', role: 'staff', unifi_door_access: true, unifi_user_id: 'u2' },
      { id: '3', profile_id: 'own', location_id: 'dub', role: 'owner', unifi_door_access: true },
      { id: '4', profile_id: 'own', location_id: 'ny', role: 'owner', unifi_door_access: true },
      { id: '5', profile_id: 'mgr', location_id: 'dub', role: 'manager', unifi_door_access: false },
      { id: '6', profile_id: 'gone', location_id: 'dub', role: 'manager', unifi_door_access: false },
    ],
    profile_compensation: [{ profile_id: 'sol', employment_end_date: '2027-03-09' }],
    profile_organizations: [{ profile_id: 'adm', organization_id: 'o1', role: 'org_admin' }, { profile_id: 'own', organization_id: 'o1', role: 'org_admin' }],
    push_event_sends: [],
  } })
})
const run = (iso) => runStaffLeaving(db, { nowMs: Date.parse(iso) })
const doorAt = (id) => db.tables.profile_locations.find((l) => l.id === id).unifi_door_access

describe('doors after the last day', () => {
  it('go off when the day is over on each studio’s own clock, and nobody else’s do', async () => {
    expect((await run('2027-03-09T23:30:00Z')).outcome.doors_closed).toBe(0) // still the 9th in both
    expect(await run('2027-03-10T00:30:00Z')).toMatchObject({ ok: true, outcome: { doors_closed: 1 } })
    expect([doorAt('1'), doorAt('2')]).toEqual([false, true]) // 19:30 on the 9th in New York
    expect(db.tables.profiles[0].unifi_door_access).toBe(true)
    await run('2027-03-10T06:00:00Z')
    expect(revokeUnifiUserPolicies.mock.calls.map((c) => c[1])).toEqual(['u1', 'u2'])
    expect(db.tables.profiles[0].unifi_door_access).toBe(false)
    expect(db.tables.profiles[0].active).toBe(true) // finishing is a person's
    expect(doorAt('3')).toBe(true)
  })
  it('a door system that is down is not recorded as off, is not ok, and is tried again', async () => {
    revokeUnifiUserPolicies.mockRejectedValueOnce(new Error('offline'))
    const first = await run('2027-03-10T12:00:00Z')
    expect(first).toMatchObject({ ok: false, outcome: { doors_failed: 1, doors_closed: 1 } })
    expect(doorAt('1')).toBe(true)
    expect(await run('2027-03-10T13:00:00Z')).toMatchObject({ ok: true, outcome: { doors_closed: 1 } })
  })
  it('a failed read throws', async () => {
    db.from = () => { throw new Error('down') }
    await expect(run('2027-03-10T12:00:00Z')).rejects.toThrow('down')
  })
})

describe('the notice a week before', () => {
  const told = () => sendEmail.mock.calls.map(([m]) => m.to).sort()
  it('goes once to the owners, managers and organisation admins, not the leaver or anyone gone, in the daytime', async () => {
    await run('2027-03-01T12:00:00Z') // eight days
    await run('2027-03-02T04:00:00Z') // night in both
    expect(told()).toEqual([])
    await run('2027-03-02T15:00:00Z')
    expect(told()).toEqual(['adm@example.test', 'mgr@example.test', 'own@example.test'])
    expect(sendEmail.mock.calls.find(([m]) => m.to === 'own@example.test')[0].htmlBody).toContain('North and West')
    await run('2027-03-03T15:00:00Z')
    expect(sendEmail).toHaveBeenCalledTimes(3)
  })
  it('a moved last day is told again; a failed send is tried again', async () => {
    await run('2027-03-05T15:00:00Z')
    db.tables.profile_compensation[0].employment_end_date = '2027-03-10'
    sendEmail.mockRejectedValueOnce(new Error('down'))
    expect((await run('2027-03-05T16:00:00Z')).ok).toBe(false)
    expect((await run('2027-03-05T17:00:00Z'))).toMatchObject({ ok: true, outcome: { told: 1 } })
  })
  it('a name cannot put markup in the email', () => {
    expect(leavingEmail({ person: '<b>x</b>', last: '2027-03-10', studios: ['A'] }).htmlBody).not.toContain('<b>x</b>')
  })
})
