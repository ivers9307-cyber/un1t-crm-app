// ONBOARD.8 — asking people who already work here, and a contract on paper. Invented names.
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
import { POST as paper } from '../[id]/paper-contract/route.js'
import { sendStaffWelcome } from '@/lib/staff-welcome'

const id = (n) => `a0000000-0000-4000-8000-00000000000${n}`
const [A, B, P, Q, FAR] = [id(1), id(2), id(3), id(4), id(5)]
const req = (body) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })
const go = (...profile_ids) => ask(req({ profile_ids }))
const onPaper = (who, at = A) => paper(req({ location_id: at }), { params: Promise.resolve({ id: who }) })
const setups = () => h.db.tables.staff_setups

beforeEach(() => {
  vi.clearAllMocks()
  h.user = { id: 'me', role: 'owner', isMaster: false, rolesByLocation: { [A]: 'owner' }, locations: [{ id: A }] }
  const person = (pid) => ({ id: pid, full_name: `Person ${pid.at(-1)}`, email: `${pid.at(-1)}@example.test`, role: 'staff', employment_type: 'fte', active: true, deleted_at: null, is_service_account: false })
  h.db = createFakeDb({ tables: {
    locations: [{ id: A, name: 'North', organization_id: 'o1' }, { id: B, name: 'South', organization_id: 'o2' }],
    profiles: [P, Q, FAR].map(person),
    profile_locations: [[P, A], [Q, A], [FAR, B]].map(([profile_id, location_id], i) => ({ id: String(i), profile_id, location_id, role: 'staff', is_default: true })),
    staff_setups: [],
  } })
})

describe('asking the team', () => {
  it('puts them on the list as already here, and emails each once', async () => {
    expect((await (await go(P, Q)).json()).data).toEqual({ asked: 2, emailed: 2 })
    expect(setups()).toHaveLength(2)
    expect(setups()[0]).toMatchObject({ here_before: true, location_id: A })
    expect(sendStaffWelcome).toHaveBeenCalledWith(expect.objectContaining({ askedAt: setups()[0].started_at }))
    expect((await go(P, Q)).status).toBe(409)
    expect(sendStaffWelcome).toHaveBeenCalledTimes(2)
  })
  it('never somebody at a studio that is not theirs, or being set up as new', async () => {
    setups().push({ profile_id: Q, here_before: false })
    expect((await go(FAR, Q)).status).toBe(409)
    expect(setups()).toHaveLength(1)
    expect(setups()[0].here_before).toBe(false)
  })
  it('only an owner, and never while viewing as somebody', async () => {
    h.user.rolesByLocation = { [A]: 'manager' }; h.user.role = 'manager'
    expect((await go(P)).status).toBe(403)
    h.user = { ...h.user, isMaster: true, impersonatingFrom: 'boss' }
    expect((await go(P)).status).toBe(403)
    expect(sendStaffWelcome).not.toHaveBeenCalled()
  })
})

describe('a contract on paper', () => {
  beforeEach(() => { setups().push({ profile_id: P, here_before: true, paper_contract_org_ids: [] }, { profile_id: Q, here_before: false, paper_contract_org_ids: [] }) })
  it('is an organisation admin’s to say, about somebody who was already here', async () => {
    expect((await onPaper(P)).status).toBe(404)
    h.user = { id: 'boss', isMaster: true, role: 'master' }
    expect((await onPaper(P)).status).toBe(200)
    expect((await onPaper(Q)).status).toBe(404)
    expect((await onPaper(P, B)).status).toBe(404) // not a studio of theirs
    expect(setups().map((s) => s.paper_contract_org_ids)).toEqual([['o1'], []])
  })
})
