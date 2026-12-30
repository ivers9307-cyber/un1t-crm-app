// ONEASK.1 — asking people who already work here for one step. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/staff-welcome', () => ({ sendStaffWelcome: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/staff-form-locations', () => ({ loadStaffFormLocations: vi.fn(async (db) => ({ locations: db.tables.locations, error: null })) }))
import { POST as ask } from './route.js'
import { sendStaffWelcome } from '@/lib/staff-welcome'

const id = (n) => `a0000000-0000-4000-8000-00000000000${n}`
const [A, B, P, Q, FAR] = [id(1), id(2), id(3), id(4), id(5)]
const req = (body) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })
const go = (step, ...profile_ids) => ask(req({ profile_ids, step }))
const setups = () => h.db.tables.staff_setups

beforeEach(() => {
  vi.clearAllMocks()
  h.user = { id: 'me', role: 'owner', isMaster: false, rolesByLocation: { [A]: 'owner' }, locations: [{ id: A }] }
  const person = (pid) => ({ id: pid, full_name: `Person ${pid.at(-1)}`, email: `${pid.at(-1)}@example.test`, role: 'staff', employment_type: 'fte', active: true, deleted_at: null, is_service_account: false })
  h.db = createFakeDb({ tables: {
    locations: [{ id: A, name: 'North', organization_id: 'o1' }, { id: B, name: 'South', organization_id: 'o2' }],
    profiles: [P, Q, FAR].map(person),
    profile_locations: [[P, A], [Q, A], [FAR, B]].map(([profile_id, location_id], i) => ({ id: String(i), profile_id, location_id, role: 'staff', is_default: true })),
    staff_setups: [], device_tokens: [], contracts: [], policy_agreements: [],
    policies: [{ id: 'pol', slug: 'handbook', title: 'Handbook', display_order: 1, organization_id: 'o1', active: true }],
    policy_versions: [{ id: 'v', policy_id: 'pol', version_number: 1, is_current: true }],
  } })
})

describe('asking for one step', () => {
  it('writes the step, and emails each once about it', async () => {
    expect((await (await go('photo', P, Q)).json()).data).toEqual({ asked: 2, emailed: 2, already: 0, failed: 0 })
    expect(setups()).toHaveLength(2)
    expect(setups()[0]).toMatchObject({ here_before: true, asked_step: 'photo', location_id: A })
    expect(sendStaffWelcome).toHaveBeenCalledWith(expect.objectContaining({ askedStep: 'photo' }))
    expect(sendStaffWelcome).toHaveBeenCalledTimes(2)
  })
  it('asks the same person again, clearing only that step', async () => {
    setups().push({ profile_id: P, here_before: true, asked_step: 'photo', photo_state: 'ok', details_at: 'then', policies_agreed_at: 'then', started_at: 'then' })
    expect((await (await go('details', P)).json()).data.asked).toBe(1)
    expect(setups()[0]).toMatchObject({ asked_step: 'details', details_at: null, photo_state: 'ok', policies_agreed_at: 'then' })
    expect(setups()[0].started_at).not.toBe('then')
    await go('photo', P)
    expect(setups()[0]).toMatchObject({ asked_step: 'photo', photo_state: null })
  })
  it('a photo that was turned down is let go when something else is asked', async () => {
    setups().push({ profile_id: P, here_before: true, asked_step: 'photo', photo_state: 'again', started_at: 'then' })
    await go('details', P)
    expect(setups()[0]).toMatchObject({ asked_step: 'details', photo_state: null })
  })
  it('two presses at once email them once', async () => {
    setups().push({ profile_id: P, here_before: true, asked_step: 'details', details_at: 'x', photo_state: null, started_at: 'then' })
    const answers = await Promise.all([go('details', P), go('details', P)])
    expect((await Promise.all(answers.map((r) => r.json()))).reduce((n, b) => n + b.data.asked, 0)).toBe(1)
    expect(sendStaffWelcome).toHaveBeenCalledTimes(1)
  })
  it('somebody who has nothing to do is marked done and not emailed', async () => {
    h.db.tables.device_tokens.push({ id: 'd', user_id: P })
    expect((await (await go('app', P, Q)).json()).data).toEqual({ asked: 1, emailed: 1, already: 1, failed: 0 })
    expect(setups().find((s) => s.profile_id === P).app_at).toBeTruthy()
    expect(setups().find((s) => s.profile_id === Q).app_at).toBeNull()
    h.db.tables.policy_agreements.push({ id: 'g', profile_id: Q, policy_version_id: 'v', agreed_at: 'x' })
    expect((await (await go('policies', P, Q)).json()).data).toMatchObject({ asked: 1, already: 1 })
    expect(setups().find((s) => s.profile_id === Q).policies_agreed_at).toBeTruthy()
    expect(setups().find((s) => s.profile_id === P).policies_agreed_at).toBeNull()
  })
  it('only a step there is', async () => {
    expect((await go('contract', P)).status).toBe(400)
    expect((await go(undefined, P)).status).toBe(400)
    expect(setups()).toHaveLength(0)
  })
  it('never somebody at a studio that is not theirs, or being set up as new', async () => {
    setups().push({ profile_id: Q, here_before: false })
    expect((await go('photo', FAR, Q)).status).toBe(409)
    expect(setups()).toHaveLength(1)
    expect(setups()[0].here_before).toBe(false)
  })
  it('only an owner, and never while viewing as somebody', async () => {
    h.user.rolesByLocation = { [A]: 'manager' }; h.user.role = 'manager'
    expect((await go('photo', P)).status).toBe(403)
    h.user = { ...h.user, isMaster: true, impersonatingFrom: 'boss' }
    expect((await go('photo', P)).status).toBe(403)
    expect(sendStaffWelcome).not.toHaveBeenCalled()
  })
})
