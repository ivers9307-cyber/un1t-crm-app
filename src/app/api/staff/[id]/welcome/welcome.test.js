// ONBOARD.3 — send the welcome email again, or to a corrected address. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/staff-welcome', () => ({ sendStaffWelcome: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/rate-limit', async (orig) => ({ ...(await orig()), checkRateLimit: vi.fn(async () => ({ allowed: true })) }))
import { POST } from './route.js'
import { sendStaffWelcome } from '@/lib/staff-welcome'
import { checkRateLimit } from '@/lib/rate-limit'

const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'a0000000-0000-4000-8000-000000000002'
const [NEW, OLD, AWAY, PEER, SHUT] = [1, 2, 3, 4, 5].map((n) => `b0000000-0000-4000-8000-00000000000${n}`)
const go = (id, body = {}) => POST(new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
const emailOf = (id) => h.db.tables.profiles.find((p) => p.id === id).email
let login

beforeEach(() => {
  vi.clearAllMocks()
  login = { last_sign_in_at: null }
  h.user = { id: 'me', full_name: 'Olive Owner', email: 'olive@example.test', role: 'manager', isMaster: false, rolesByLocation: { [A]: 'owner', [B]: 'manager' }, locations: [{ id: A }, { id: B }], activeLocation: { id: B } }
  const p = (id, over = {}) => ({ id, full_name: 'Robin Vale', email: 'robin@example.test', role: 'staff', employment_type: 'fte', active: true, deleted_at: null, is_service_account: false, ...over })
  const l = (profile_id, location_id, role = 'staff') => ({ id: `l-${profile_id}`, profile_id, location_id, role, position: 'coach' })
  h.db = createFakeDb({ tables: {
    profiles: [p(NEW), p(OLD), p(AWAY), p(PEER, { role: 'owner' }), p(SHUT, { active: false })],
    profile_locations: [l(NEW, A), l(OLD, A), l(AWAY, B), l(PEER, A, 'owner'), l(SHUT, A)],
    staff_setups: [NEW, AWAY, PEER, SHUT].map((profile_id) => ({ profile_id, location_id: A })),
    profile_organizations: [],
    profile_compensation: [{ profile_id: NEW, employment_start_date: '2027-03-08' }],
  } })
  h.db.auth = { admin: {
    getUserById: vi.fn(async (id) => ({ data: { user: { id, ...login } }, error: null })),
    updateUserById: vi.fn(async () => ({ error: null })),
  } }
})

describe('POST /api/staff/[id]/welcome', () => {
  it('sends it again to the same address, and touches no login', async () => {
    expect((await go(NEW)).status).toBe(200)
    expect(sendStaffWelcome).toHaveBeenCalledWith(expect.objectContaining({
      person: expect.objectContaining({ email: 'robin@example.test' }), link: expect.objectContaining({ location_id: A }), start: '2027-03-08', replyTo: 'olive@example.test',
    }))
    expect(h.db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })
  it.each([['never on the list', OLD], ['at a studio they only manage', AWAY], ['another owner', PEER], ['deactivated', SHUT], ['not an id', 'nope']])('404: %s', async (_n, id) => {
    expect((await go(id)).status).toBe(404)
    expect(sendStaffWelcome).not.toHaveBeenCalled()
  })
  it('403 for somebody who owns no studio', async () => {
    h.user.rolesByLocation = { [A]: 'manager' }
    expect((await go(NEW)).status).toBe(403)
  })
  it('corrects the address on the login and the profile, then sends to the new one', async () => {
    expect((await go(NEW, { email: ' Robin.Vale@Example.test ' })).status).toBe(200)
    expect(h.db.auth.admin.updateUserById).toHaveBeenCalledWith(NEW, { email: 'robin.vale@example.test', email_confirm: true })
    expect(emailOf(NEW)).toBe('robin.vale@example.test')
    expect(sendStaffWelcome.mock.calls[0][0].person.email).toBe('robin.vale@example.test')
  })
  it('never changes the address of somebody who has signed in, or when that could not be read', async () => {
    login.last_sign_in_at = '2027-03-01T10:00:00Z'
    expect((await go(NEW, { email: 'taken@example.test' })).status).toBe(409)
    h.db.auth.admin.getUserById.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
    expect((await go(NEW, { email: 'taken@example.test' })).status).toBe(502)
    expect(h.db.auth.admin.updateUserById).not.toHaveBeenCalled()
    expect(sendStaffWelcome).not.toHaveBeenCalled()
  })
  it.each([
    ['they administer an organisation', () => h.db.tables.profile_organizations.push({ id: 'g1', profile_id: NEW, organization_id: 'o1', role: 'org_admin' })],
    ['they also work at a studio the caller does not own', () => h.db.tables.profile_locations.push({ id: 'l-2', profile_id: NEW, location_id: B, role: 'staff', position: 'coach' })],
  ])('never hands over a login that reaches further than the caller: %s', async (_n, widen) => {
    widen()
    expect((await go(NEW, { email: 'olive@example.test' })).status).toBe(403)
    expect(h.db.auth.admin.updateUserById).not.toHaveBeenCalled()
    expect(emailOf(NEW)).toBe('robin@example.test')
    // Sending again to the address they already have is still fine.
    expect((await go(NEW)).status).toBe(200)
  })
  it('an address somebody else uses changes nothing', async () => {
    h.db.auth.admin.updateUserById.mockResolvedValueOnce({ error: { message: 'A user with this email address has already been registered' } })
    expect((await go(NEW, { email: 'taken@example.test' })).status).toBe(409)
    expect(emailOf(NEW)).toBe('robin@example.test')
  })
  it('says so when the email could not be sent, and when it is asked for too often', async () => {
    sendStaffWelcome.mockResolvedValueOnce({ sent: false })
    expect((await go(NEW)).status).toBe(502)
    checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSec: 60, resetAt: new Date() })
    expect((await go(NEW)).status).toBe(429)
    expect(sendStaffWelcome).toHaveBeenCalledTimes(1)
  })
})
