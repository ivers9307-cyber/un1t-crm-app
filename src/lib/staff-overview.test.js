// TEAMSTEPS.1
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { loadStaffOverview, overviewSteps } from './staff-overview.js'

vi.mock('@/lib/staff-form-locations', () => ({ loadStaffFormLocations: vi.fn(async (db) => ({ locations: db.tables.locations, error: null })) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

const steps = (over = {}) => overviewSteps({ setup: null, policies: { total: 3, left: 3 }, hasPhoto: false, hasPhone: false, ...over })

describe('overviewSteps', () => {
  it('somebody never asked for anything', () => {
    expect(steps()).toEqual({ details: ['no', 'Not checked'], policies: ['no', '0 of 3 agreed'], photo: ['no', 'No photo'], app: ['no', 'Not seen'] })
    expect(steps({ policies: { total: 3, left: 0 }, hasPhoto: true, hasPhone: true })).toMatchObject({ policies: ['done', 'All agreed'], photo: ['done', 'Added'], app: ['done', 'Has it'] })
  })
  it('part done, waiting to be checked, and turned down', () => {
    expect(steps({ policies: { total: 3, left: 1 } }).policies).toEqual(['some', '2 of 3 agreed'])
    expect(steps({ policies: { total: 0, left: 0 } }).policies[0]).toBe('none')
    expect(steps({ setup: { photo_state: 'waiting' }, hasPhoto: true }).photo[0]).toBe('you')
    expect(steps({ setup: { photo_state: 'again' }, hasPhoto: true }).photo[0]).toBe('some')
    expect(steps({ setup: { details_at: 'x', app_at: 'x' } })).toMatchObject({ details: ['done', 'Checked'], app: ['done', 'Has it'] })
  })
  it('what could not be read is never "no"', () => {
    const r = steps({ setup: undefined, policies: null, hasPhoto: null, hasPhone: null })
    expect(Object.values(r).map(([s]) => s)).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
    expect(steps({ setup: undefined }).app[0]).toBe('unknown')
    expect(steps({ setup: { app_at: 'x' }, hasPhone: undefined }).app[0]).toBe('hidden')
  })
})

describe('loadStaffOverview', () => {
  let db
  const owner = { id: 'me', isMaster: false, role: 'owner', rolesByLocation: { a: 'owner', b: 'manager' }, orgAdminOrgIds: [] }
  beforeEach(() => {
    const p = (id, over = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, role: 'staff', employment_type: 'contractor', active: true, deleted_at: null, is_service_account: false, avatar_url: null, ...over })
    const l = (id, profile_id, location_id, role = 'staff') => ({ id, profile_id, location_id, role, position: 'coach', is_default: false, unifi_door_access: false, unifi_user_id: null })
    db = createFakeDb({ tables: {
      locations: ['a', 'b'].map((id) => ({ id, name: id, organization_id: 'o1', timezone: 'Europe/Dublin' })),
      profiles: [p('me', { role: 'owner' }), p('ann', { avatar_url: 'u' }), p('elsewhere'), p('gone', { active: false }), p('peer', { role: 'owner' })],
      profile_locations: [l('1', 'me', 'a', 'owner'), l('2', 'ann', 'a'), l('3', 'ann', 'b'), l('4', 'elsewhere', 'b'), l('5', 'gone', 'a'), l('6', 'peer', 'a', 'owner')],
      staff_setups: [{ profile_id: 'me', details_at: 'x' }],
      policies: [{ id: 'p1', slug: 'x', title: 'X', display_order: 1, organization_id: 'o1', active: true }],
      policy_versions: [{ id: 'v1', policy_id: 'p1', version_number: 1, is_current: true }],
      policy_agreements: [{ id: 'g', profile_id: 'ann', policy_version_id: 'v1', agreed_at: 'x' }],
      device_tokens: [{ id: 'd', user_id: 'ann' }],
    } })
  })
  const load = (user = owner) => loadStaffOverview({ db, user })

  it('an owner: the people they manage and themselves, once each, and no phone is read', async () => {
    const from = vi.spyOn(db, 'from')
    const rows = await load()
    expect(rows.map((r) => r.profile_id)).toEqual(['ann', 'me'])
    expect(rows[0].steps).toEqual({ details: ['no', 'Not checked'], policies: ['done', 'All agreed'], photo: ['done', 'Added'], app: ['hidden', 'Admins only'] })
    expect(rows[1].steps.details[0]).toBe('done')
    expect(from.mock.calls.flat()).not.toContain('device_tokens')
    expect(JSON.stringify(rows)).not.toContain('example.test')
  })
  it('an organisation admin sees the app too', async () => {
    const rows = await load({ id: 'boss', isMaster: true, role: 'master' })
    expect(rows.map((r) => [r.profile_id, r.steps.app[0]])).toEqual([['ann', 'done'], ['elsewhere', 'no'], ['me', 'no'], ['peer', 'no']])
  })
  it('a manager who owns nothing gets nothing', async () => {
    expect(await load({ ...owner, rolesByLocation: { a: 'manager' } })).toEqual([])
  })
  it('one read that fails leaves the others standing', async () => {
    const real = db.from.bind(db)
    db.from = (t) => { if (t === 'policy_agreements') throw new Error('timeout'); return real(t) }
    const [ann] = await load()
    expect([ann.steps.policies[0], ann.steps.photo[0]]).toEqual(['unknown', 'done'])
  })
})
