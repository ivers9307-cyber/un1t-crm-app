// HOSTAPP.1 — "My events" in the staff app: the host's own, and no names.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb, eqOf } from '@/lib/event-waitlist.test-helpers'

let db, session, rows, one, lock
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://events.example.test') }))
vi.mock('@/lib/event-venue-studio', () => ({ listVenueStudios: vi.fn(async (_db, org) => [{ id: 's1', name: `Studio of ${org}`, address: 'Main Street' }]) }))
vi.mock('@/lib/host-hire-fee-lock', () => ({ readStudioLock: vi.fn(async () => lock) }))
const { GET: LIST } = await import('./route.js')
const { GET: ONE } = await import('./[id]/route.js')

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const get = (id = E1) => ONE(new Request('https://crm.test/x'), { params: Promise.resolve({ id }) })
const event = (over) => ({
  id: E1, host_id: 'h1', location_id: 'L1', name: 'Run clinic', slug: 'run-clinic', kind: 'workshop', status: 'published', active: true, race_date: '2099-01-09', start_time: '10:00:00',
  allowed_team_sizes: [1], capacity_mode: 'people', locations: { id: 'L1', timezone: 'Europe/Dublin' }, host: { id: 'h1', name: 'Run Club' },
  waves: [{ id: 'w1', capacity: 10, start_time: '10:00:00' }], registrations: [{ id: 'r1', status: 'confirmed', wave_id: 'w1' }], ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: { id: 'h1', organization_id: 'o1' } }
  rows = [event(), event({ id: 'past', race_date: '2020-01-09' })]
  one = event()
  lock = { ok: true, locked: false }
  db = fakeDb((q) => {
    if (q.table !== 'race_events') return { data: [], error: null }
    return eqOf(q, 'id') ? { data: one, error: null } : { data: rows, error: null }
  })
})

describe('GET /api/mobile/host-events', () => {
  it('reads by the session\'s host alone, in the studio list\'s shape', async () => {
    const j = await (await LIST(new Request('https://crm.test/x?host_id=h2'))).json()
    expect(eqOf(db.queries.find((q) => q.table === 'race_events'), 'host_id')).toBe('h1')
    expect(j.data.map((e) => [e.id, e.is_upcoming, e.hosted_by])).toEqual([[E1, true, null], ['past', false, null]])
    expect(j.data[0].sale).toMatchObject({ label: 'On sale' })
    expect(j.studios).toEqual([{ id: 's1', name: 'Studio of o1', address: 'Main Street' }])
  })
  it('401 with no host; a failed read is a 500, never an empty list', async () => {
    db = fakeDb(() => ({ data: null, error: { message: 'boom' } }))
    const res = await LIST(new Request('https://crm.test/x'))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
    session = null
    expect((await LIST(new Request('https://crm.test/x'))).status).toBe(401)
  })
})

describe('GET /api/mobile/host-events/[id]', () => {
  it('answers the event with the server\'s own facts and no one\'s name', async () => {
    const { data } = await (await get()).json()
    expect(data).toMatchObject({ id: E1, booking_state: 'open', public_url: 'https://events.example.test/event/run-clinic', studio_locked: false, registrations: [{ id: 'r1', status: 'confirmed', wave_id: 'w1' }] })
    expect(data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const columns = db.queries[0].ops.find((o) => o[0] === 'select')[1]
    expect(columns).not.toMatch(/teams|contact_|phone/)
  })
  it('404 for another host\'s event and for a bad id', async () => {
    one = event({ host_id: 'h2' })
    expect((await get()).status).toBe(404)
    expect((await get('nope')).status).toBe(404)
  })
  it('a studio lock that could not be read counts as locked', async () => {
    lock = { ok: false }
    expect((await (await get()).json()).data.studio_locked).toBe(true)
  })
})
