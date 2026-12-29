// STAFFDELETE.1 — /api/admin/assignments writes profile_locations by profile
// id. A permanently deleted staff member keeps a profiles row (a tombstone);
// it must never be given a studio role again. (mig 622 makes the database
// refuse it too; this pins the route's own answer: 404, nothing written.)
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { fakeDb, queriesOf } = await import('@/lib/time-off.test-helpers')
const { POST } = await import('./route.js')

const LIVING = '10000000-0000-0000-0000-000000000002'
const GONE = '10000000-0000-0000-0000-000000000001'
const LOC = 'a0000000-0000-0000-0000-00000000000a'
const MASTER = { id: 'master-1', profileRole: 'master' }

const req = (body) => new Request('http://test/api/admin/assignments', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

function makeDb({ profile, existing = null }) {
  return fakeDb((q) => {
    if (q.table === 'profiles') return { data: profile, error: null }
    if (q.table === 'profile_locations' && q.action === 'select') return { data: existing, error: null }
    if (q.table === 'profile_locations') return { data: { profile_id: q.payload?.profile_id ?? LIVING, location_id: LOC, role: q.payload?.role }, error: null }
    if (q.table === 'staff_studio_archive') return { data: null, error: null }
    if (q.table === 'assignment_change_log') return { data: null, error: null }
    throw new Error(`unexpected ${q.action} on ${q.table}`)
  })
}

beforeEach(() => { vi.clearAllMocks(); getCurrentUser.mockResolvedValue(MASTER) })

describe('POST /api/admin/assignments — a tombstone cannot be assigned', () => {
  it('create → 404, nothing inserted', async () => {
    const db = makeDb({ profile: { id: GONE, deleted_at: '2026-09-19T10:00:00Z' } }); createServerClient.mockReturnValue(db)
    const res = await POST(req({ action: 'create', profile_id: GONE, location_id: LOC, role: 'owner' }))
    expect(res.status).toBe(404)
    expect(queriesOf(db, 'profile_locations', 'insert')).toEqual([])
  })
  it('update → 404, nothing updated', async () => {
    const db = makeDb({ profile: { id: GONE, deleted_at: '2026-09-19T10:00:00Z' }, existing: { profile_id: GONE, location_id: LOC, role: 'staff' } }); createServerClient.mockReturnValue(db)
    const res = await POST(req({ action: 'update', profile_id: GONE, location_id: LOC, role: 'owner' }))
    expect(res.status).toBe(404)
    expect(queriesOf(db, 'profile_locations', 'update')).toEqual([])
  })
  it('control: a living profile is still created', async () => {
    const db = makeDb({ profile: { id: LIVING, deleted_at: null } }); createServerClient.mockReturnValue(db)
    const res = await POST(req({ action: 'create', profile_id: LIVING, location_id: LOC, role: 'staff' }))
    expect(res.status).toBe(200)
    expect(queriesOf(db, 'profile_locations', 'insert')).toHaveLength(1)
  })
  it('an unreadable profile fails closed — nothing written', async () => {
    const db = fakeDb((q) => (q.table === 'profiles' ? { data: null, error: { message: 'down' } } : { data: null, error: null })); createServerClient.mockReturnValue(db)
    const res = await POST(req({ action: 'create', profile_id: LIVING, location_id: LOC, role: 'staff' }))
    expect(res.status).toBe(500)
    expect(queriesOf(db, 'profile_locations', 'insert')).toEqual([])
  })
})

// STAFFARCH.1 — invented ids. An open door is recorded or the person stays.
describe('doors when someone is removed or added back', () => {
  const LINK = { profile_id: LIVING, location_id: LOC, role: 'staff', unifi_door_access: true, unifi_user_id: 'u1' }
  const doorDb = ({ saved = true, readable = true, existing = LINK } = {}) => fakeDb((q) => {
    if (q.table === 'profiles') return { data: { id: LIVING, deleted_at: null }, error: null }
    if (q.table === 'profile_locations' && q.action === 'select') return { data: existing, error: null }
    // No door system set up at the studio, so the doors cannot be turned off.
    if (q.table === 'staff_studio_archive' && q.action === 'select') return readable ? { data: { link: LINK, locations: { name: 'North', settings: {} } }, error: null } : { data: null, error: { message: 'down' } }
    if (q.table === 'staff_studio_archive') return { data: null, error: saved ? null : { message: 'down' } }
    return { data: null, error: null }
  })
  it('removed, and told that the doors may still be on', async () => {
    const db = doorDb(); createServerClient.mockReturnValue(db)
    const body = await (await POST(req({ action: 'delete', profile_id: LIVING, location_id: LOC }))).json()
    expect(body).toMatchObject({ success: true, doors_open: true, warning: expect.stringContaining('may still be on') })
    expect(queriesOf(db, 'profile_locations', 'delete')).toHaveLength(1)
  })
  it('an open door that cannot be recorded is not forgotten: they are not removed', async () => {
    const db = doorDb({ saved: false }); createServerClient.mockReturnValue(db)
    expect((await POST(req({ action: 'delete', profile_id: LIVING, location_id: LOC }))).status).toBe(503)
    expect(queriesOf(db, 'profile_locations', 'delete')).toEqual([])
  })
  it('added back only when their old doors could be checked, and shown as on', async () => {
    const bad = doorDb({ readable: false, existing: null }); createServerClient.mockReturnValue(bad)
    expect((await POST(req({ action: 'create', profile_id: LIVING, location_id: LOC, role: 'staff' }))).status).toBe(503)
    expect(queriesOf(bad, 'profile_locations', 'insert')).toEqual([])
    const db = doorDb({ existing: null }); createServerClient.mockReturnValue(db)
    await POST(req({ action: 'create', profile_id: LIVING, location_id: LOC, role: 'staff' }))
    expect(queriesOf(db, 'profile_locations', 'insert')[0].payload).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u1' })
  })
})
