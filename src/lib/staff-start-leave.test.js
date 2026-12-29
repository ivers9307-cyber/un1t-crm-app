// ONBOARD.2 — when doors may go on, and who is on "Needs you". Invented names.
import { describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/staff-form-locations', () => ({ loadStaffFormLocations: vi.fn(async (db) => ({ locations: db.tables.locations.map((l) => ({ ...l, unifi_configured: l.id !== 'c' })), error: null })) }))

import { doorReasons, loadDoorReasons, loadStaffNeeds, needsAt } from './staff-start-leave.js'

const TODAY = '2027-03-10'
const signed = (organization_id, signed_at = '2027-03-08T10:00:00Z') => ({ organization_id, signed_at })
const facts = (over = {}) => ({ start: null, end: null, signed: [signed('o1')], ...over })
const fte = { id: 'p1', full_name: 'Sol Sample', role: 'staff', employment_type: 'fte' }
const why = (over = {}) => doorReasons({ person: fte, role: 'staff', organizationId: 'o1', facts: facts(), today: TODAY, ...over })

describe('doorReasons', () => {
  it('a contract on paper counts for its own organisation only', () => {
    const at = (organizationId) => doorReasons({ person: { role: 'staff', employment_type: 'fte' }, role: 'staff', organizationId, facts: { start: null, end: null, signed: [], onPaper: ['o1'] }, today: '2027-03-10' })
    expect(at('o1')).toEqual([])
    expect(at('o2')).toEqual(['They have no signed contract.'])
  })
  it('signed and started is ready; the start and last days themselves count as working', () => {
    expect(why()).toEqual([])
    expect(why({ facts: facts({ start: TODAY, end: TODAY }) })).toEqual([])
  })
  it('no contract, or one signed for another organisation, waits', () => {
    expect(why({ facts: facts({ signed: [] }) })).toEqual(['They have no signed contract.'])
    expect(why({ facts: facts({ signed: [signed('o2')] }) })).toHaveLength(1)
  })
  it('a contractor and an owner need none', () => {
    expect(why({ person: { ...fte, employment_type: 'contractor' }, facts: facts({ signed: [] }) })).toEqual([])
    expect(why({ role: 'owner', facts: facts({ signed: [] }) })).toEqual([])
  })
  it('says the day it is waiting for, and the day that has passed', () => {
    expect(why({ facts: facts({ start: '2027-03-11' }) })[0]).toMatch(/They start on Thu,? 11 Mar 2027/)
    expect(why({ facts: facts({ end: '2027-03-09' }) })[0]).toMatch(/last day was Tue,? 9 Mar 2027/)
  })
})

describe('needsAt', () => {
  const studio = { id: 'a', name: 'North', organization_id: 'o1', unifi_configured: true }
  const at = (f, link = {}, s = studio) => needsAt({ person: fte, link: { role: 'staff', unifi_door_access: false, ...link }, studio: s, facts: facts(f), today: TODAY })
  it('offers doors for a month after they sign or start, and only where there are doors', () => {
    expect(at({})).toMatchObject([{ kind: 'doors', signed: true }])
    expect(at({ signed: [signed('o1', '2026-01-01T10:00:00Z')] })).toEqual([])
    expect(at({ signed: [signed('o1', '2026-01-01T10:00:00Z')], start: '2027-03-01' })).toHaveLength(1)
    expect(at({ start: '2027-03-12' })).toEqual([])
    expect(at({}, { unifi_door_access: true })).toEqual([])
    expect(at({}, {}, { ...studio, unifi_configured: false })).toEqual([])
  })
  it('lists somebody leaving from a week before, until a person finishes it', () => {
    expect(at({ end: '2027-03-18' })).toMatchObject([{ kind: 'doors' }])
    expect(at({ end: '2027-03-17' }, { unifi_door_access: true })).toMatchObject([{ kind: 'leaving', over: false, doors_on: true }])
    expect(at({ end: '2026-12-01' })).toMatchObject([{ kind: 'leaving', over: true, doors_on: false }])
  })
})

const db = () => createFakeDb({ tables: {
  locations: [{ id: 'a', name: 'North', organization_id: 'o1', timezone: 'Europe/Dublin' }, { id: 'b', name: 'South', organization_id: 'o1', timezone: 'Europe/Dublin' }],
  profiles: [
    { ...fte, active: true, deleted_at: null, is_service_account: false },
    { ...fte, id: 'p2', full_name: 'Lee Leaver', active: true, deleted_at: null, is_service_account: false },
    { ...fte, id: 'p3', full_name: 'Gone Already', active: false, deleted_at: null, is_service_account: false },
    { ...fte, id: 'me', full_name: 'Olive Owner', role: 'owner', active: true, deleted_at: null, is_service_account: false },
  ],
  profile_locations: [
    { id: '1', profile_id: 'p1', location_id: 'a', role: 'staff', unifi_door_access: false },
    { id: '2', profile_id: 'p2', location_id: 'a', role: 'staff', unifi_door_access: true },
    { id: '3', profile_id: 'p2', location_id: 'b', role: 'staff', unifi_door_access: false },
    { id: '4', profile_id: 'p3', location_id: 'a', role: 'staff', unifi_door_access: true },
    { id: '5', profile_id: 'me', location_id: 'a', role: 'owner', unifi_door_access: false },
  ],
  profile_compensation: [{ profile_id: 'p2', employment_end_date: '2027-03-09' }, { profile_id: 'p3', employment_end_date: '2027-03-09' }, { profile_id: 'me', employment_end_date: TODAY }],
  contracts: [{ id: 'c1', profile_id: 'p1', organization_id: 'o1', status: 'signed', signed_at: '2027-03-08T10:00:00Z' }, { id: 'c2', profile_id: 'p2', organization_id: 'o1', status: 'revoked', signed_at: '2027-03-08T10:00:00Z' }],
} })
const owner = { id: 'me', role: 'owner', isMaster: false, rolesByLocation: { a: 'owner', b: 'manager' }, locations: [{ id: 'a' }, { id: 'b' }] }
const now = Date.parse('2027-03-10T12:00:00Z')

describe('loadStaffNeeds', () => {
  it('lists leaving first, only at studios the caller owns, never themselves or somebody already gone', async () => {
    const rows = await loadStaffNeeds({ db: db(), user: owner, nowMs: now })
    expect(rows.map((r) => [r.kind, r.profile_id, r.location_id])).toEqual([['leaving', 'p2', 'a'], ['doors', 'p1', 'a']])
    expect(JSON.stringify(rows)).not.toMatch(/unifi_user_id|email|salary/)
  })
  it('a manager who owns no studio reads nothing', async () => {
    const d = db()
    expect(await loadStaffNeeds({ db: d, user: { ...owner, rolesByLocation: { a: 'manager' } }, nowMs: now })).toEqual([])
    expect(d.calls.filter((c) => c.table === 'contracts')).toEqual([])
  })
  it('a failed read throws, never an empty list', async () => {
    const d = db()
    const from = d.from.bind(d)
    d.from = (t) => { if (t === 'contracts') throw new Error('down'); return from(t) }
    await expect(loadStaffNeeds({ db: d, user: owner, nowMs: now })).rejects.toThrow()
  })
  it('the form gets its reasons by studio', async () => {
    const d = db()
    const out = await loadDoorReasons(d, d.tables.profiles[1], [{ location_id: 'a', role: 'staff' }, { location_id: 'zz', role: 'staff' }], d.tables.locations)
    expect(Object.keys(out)).toEqual(['a'])
    expect(out.a[0]).toBe('They have no signed contract.')
  })
})
