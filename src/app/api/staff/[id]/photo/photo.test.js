// ONBOARD.5 — an owner looks at a new person's photo. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/staff-welcome', () => ({ sendPhotoAgain: vi.fn(async () => ({ sent: true })) }))
import { POST } from './route.js'
import { sendPhotoAgain } from '@/lib/staff-welcome'

const A = 'a0000000-0000-4000-8000-000000000001'
const P = 'a0000000-0000-4000-8000-00000000000a'
const AT = '2027-03-10T10:00:00.000Z'
const go = (body) => POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ clear: true, photo_at: AT, ...body }) }), { params: Promise.resolve({ id: P }) })
const setup = () => h.db.tables.staff_setups[0]

beforeEach(() => {
  vi.clearAllMocks()
  h.user = { id: 'me', role: 'owner', isMaster: false, rolesByLocation: { [A]: 'owner' }, locations: [{ id: A }] }
  h.db = createFakeDb({ tables: {
    profiles: [{ id: P, full_name: 'Robin Vale', email: 'robin@example.test', role: 'staff', active: true, deleted_at: null, is_service_account: false }],
    profile_locations: [{ id: '1', profile_id: P, location_id: A, role: 'staff' }],
    staff_setups: [{ profile_id: P, location_id: A, photo_state: 'waiting', photo_at: AT }],
  } })
})

describe('POST …/photo', () => {
  it('accepts the photo that was looked at, once', async () => {
    expect((await go()).status).toBe(200)
    expect(setup()).toMatchObject({ photo_state: 'ok', photo_checked_by: 'me' })
    expect(sendPhotoAgain).not.toHaveBeenCalled()
    expect((await go({ clear: false })).status).toBe(409)
    expect(setup().photo_state).toBe('ok')
  })
  it('a photo swapped in meanwhile is not accepted in its place', async () => {
    expect((await go({ photo_at: '2027-03-10T09:00:00.000Z' })).status).toBe(409)
    expect(setup().photo_state).toBe('waiting')
  })
  it('asking for another emails them', async () => {
    expect((await (await go({ clear: false })).json()).data).toEqual({ emailed: true })
    expect(setup().photo_state).toBe('again')
    expect(sendPhotoAgain).toHaveBeenCalledWith(expect.objectContaining({ locationId: A }))
  })
  it('only an owner of their studio may, and never while viewing as somebody', async () => {
    h.user = { ...h.user, rolesByLocation: { [A]: 'manager' } }
    expect((await go()).status).toBe(403)
    h.user = { ...h.user, rolesByLocation: { other: 'owner' } }
    expect((await go()).status).toBe(404)
    h.user = { ...h.user, rolesByLocation: { [A]: 'owner' }, impersonatingFrom: 'boss' }
    expect((await go()).status).toBe(403)
    expect(setup().photo_state).toBe('waiting')
  })
})
