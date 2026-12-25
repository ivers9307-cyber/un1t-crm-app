// W19 — GET /api/events/[id]/sales: the staff phone app's live sales. Manager+
// holding races at the event's studio; another studio's event is 404; counts
// only, whoever asks; a failed stats read is 503, never zeros.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/event-stats', async (importOriginal) => ({ ...(await importOriginal()), loadEventStats: vi.fn() }))
vi.mock('@/lib/event-sales-series', async (importOriginal) => ({ ...(await importOriginal()), loadEventSalesSeries: vi.fn() }))
vi.mock('@/lib/registration-move', async (importOriginal) => ({ ...(await importOriginal()), loadWaveRegistrations: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { loadEventStats } = await import('@/lib/event-stats')
const { loadEventSalesSeries } = await import('@/lib/event-sales-series')
const { loadWaveRegistrations } = await import('@/lib/registration-move')
const { GET } = await import('./route.js')

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const L1 = 'a0000000-0000-4000-8000-0000000000a1'
const L2 = 'a0000000-0000-4000-8000-0000000000a2'
const W1 = 'b0000000-0000-4000-8000-0000000000b1'
const W2 = 'b0000000-0000-4000-8000-0000000000b2'
const STATS = { views: 30, unique_visitors: 20, registrations: 5, bookings: 4, people: 9, visitors_booked: 3, conversion_pct: 15, conversion_since: '2026-11-01T10:00:00Z', funnel: null, by_source: [{ source: 'instagram', label: 'Instagram', views: 9, bookings: 2, people: 5 }], waitlist: { waiting: 1, offered: 0, claimed: 0 }, capped: false }
const SERIES = { total_bookings: 4, total_people: 9, first_day: '2026-11-02', last_day: '2026-11-03', event_day: '2026-12-01', busiest: { day: '2026-11-02', people: 6, bookings: 2 }, clipped: false, days: [{ day: '2026-11-02', bookings: 2, people: 6, total_bookings: 2, total_people: 6 }, { day: '2026-11-03', bookings: 2, people: 3, total_bookings: 4, total_people: 9 }] }
const user = (locs, role = 'manager') => ({
  id: 'u1', full_name: 'Sam Example', email: 'sam@example.test', role, profileRole: role,
  activeLocation: { id: locs[0] },
  rolesByLocation: Object.fromEntries(locs.map((l) => [l, role])),
  assignmentsByLocation: Object.fromEntries(locs.map((l) => [l, { role, permissions: { races: true } }])),
  locations: locs.map((id) => ({ id, role, features: { races: true } })),
})
const get = (id = E1) => GET(new Request(`https://crm.test/api/events/${id}/sales`), { params: Promise.resolve({ id }) })
const confirmed = (wave_id, size) => ({ id: `${wave_id}-${size}-${Math.random()}`, status: 'confirmed', wave_id, registered_at: '2026-11-02T10:00:00Z', looking_for_team: false, team: { size } })

let race
let soloRows
beforeEach(() => {
  soloRows = { data: [], error: null }
  vi.clearAllMocks()
  race = { id: E1, location_id: L1, capacity_mode: 'people', entry_policy: null, waves: [{ id: W1, capacity: 10 }, { id: W2, capacity: 10 }] }
  db = fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'race_registrations') return soloRows
    return { data: null, error: null }
  })
  loadEventStats.mockResolvedValue({ ok: true, stats: STATS })
  loadEventSalesSeries.mockResolvedValue({ ok: true, series: SERIES })
  loadWaveRegistrations.mockResolvedValue({ rows: [confirmed(W1, 4), confirmed(W1, 2), confirmed(W2, 3)], error: null })
})

describe('GET /api/events/[id]/sales', () => {
  it('401 without a user', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
  })

  it('404 for an id that is not uuid-shaped, without a read', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    expect((await get('nope')).status).toBe(404)
    expect(db.queries).toHaveLength(0)
  })

  it('404 when the event sits outside the caller\'s studios, and nothing is read', async () => {
    getCurrentUser.mockResolvedValue(user([L2]))
    const res = await get()
    expect(res.status).toBe(404)
    expect((await res.json()).success).toBe(false)
    expect(loadEventStats).not.toHaveBeenCalled()
    expect(loadEventSalesSeries).not.toHaveBeenCalled()
    expect(loadWaveRegistrations).not.toHaveBeenCalled()
  })

  it('404 when the event does not exist', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    race = null
    expect((await get()).status).toBe(404)
  })

  it('403 for a plain staff member at the studio', async () => {
    getCurrentUser.mockResolvedValue(user([L1], 'staff'))
    expect((await get()).status).toBe(403)
    expect(loadEventStats).not.toHaveBeenCalled()
  })

  it('403 for someone who holds races nowhere', async () => {
    const u = user([L1])
    u.assignmentsByLocation[L1].permissions.races = false
    u.locations[0].features.races = false
    getCurrentUser.mockResolvedValue(u)
    expect((await get()).status).toBe(403)
    expect(loadEventStats).not.toHaveBeenCalled()
  })

  it('a manager at the studio reads the counts, the series and the places left', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: {
        people: 9,
        bookings: 4,
        capped: false,
        places: { state: 'known', capacity: 20, unit: 'people', left: 11 },
        series: SERIES,
        solos_waiting: 0,
      },
    })
    // Bookings only: the page views, waitlist and funnel are not read for this.
    expect(loadEventStats).toHaveBeenCalledWith(db, E1, { bookingsOnly: true })
    expect(loadEventSalesSeries).toHaveBeenCalledWith(db, E1)
    expect(loadWaveRegistrations).toHaveBeenCalledWith(db, [W1, W2])
  })

  it('counts only, for an owner too: no money, no sources, no visitors', async () => {
    getCurrentUser.mockResolvedValue(user([L1], 'owner'))
    const body = await (await get()).json()
    expect(Object.keys(body.data).sort()).toEqual(['bookings', 'capped', 'people', 'places', 'series', 'solos_waiting'])
    expect(JSON.stringify(body)).not.toMatch(/cents|amount|revenue|email|by_source|instagram/i)
  })

  it('teams mode counts entries, and a full session does not go below zero', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    race = { ...race, capacity_mode: 'teams', waves: [{ id: W1, capacity: 1 }, { id: W2, capacity: 5 }] }
    const body = await (await get()).json()
    // W1 holds two entries against one place (a forced move): 0 left there, 4 in W2.
    expect(body.data.places).toEqual({ state: 'known', capacity: 6, unit: 'teams', left: 4 })
  })

  it('an event with no limit says so, and counts nothing', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    race = { ...race, waves: [{ id: W1, capacity: 10 }, { id: W2, capacity: null }] }
    const body = await (await get()).json()
    expect(body.data.places).toEqual({ state: 'none' })
    expect(loadWaveRegistrations).not.toHaveBeenCalled()
  })

  it('places that could not be counted are unknown, never a number', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    loadWaveRegistrations.mockResolvedValue({ rows: null, error: { message: 'boom' } })
    const res = await get()
    expect(res.status).toBe(200)
    expect((await res.json()).data.places).toEqual({ state: 'unknown', capacity: 20, unit: 'people' })
  })

  it('bookings over time that could not be read are null; the counts still answer', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    loadEventSalesSeries.mockResolvedValue({ ok: false, reason: 'capped' })
    const body = await (await get()).json()
    expect(body.success).toBe(true)
    expect(body.data.series).toBeNull()
    expect(body.data.people).toBe(9)
  })

  it('counts the solo entrants still waiting, by the Teams page\'s own rule, from a narrow read', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    soloRows = { data: [
      { id: 'r1', status: 'confirmed', looking_for_team: true },
      { id: 'r2', status: 'confirmed', looking_for_team: true },
      { id: 'r3', status: 'pending_payment', looking_for_team: true },
      { id: 'r4', status: 'cancelled', looking_for_team: true },
    ], error: null }
    const body = await (await get()).json()
    expect(body.data.solos_waiting).toBe(2)
    const q = db.queries.find((x) => x.table === 'race_registrations')
    expect(q.ops.find((o) => o[0] === 'select')[1]).toBe('id, status, looking_for_team')
    expect(q.ops).toContainEqual(['eq', 'race_event_id', E1])
    expect(q.ops.some((o) => o[0] === 'range')).toBe(true)
  })

  it('a solo count that could not be read is null, never zero; the counts still answer', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    soloRows = { data: null, error: { message: 'boom' } }
    const body = await (await get()).json()
    expect(body.success).toBe(true)
    expect(body.data.solos_waiting).toBeNull()
    expect(body.data.people).toBe(9)
  })

  it('503 when the stats cannot be read', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    loadEventStats.mockResolvedValue({ ok: false, error: { message: 'boom' } })
    const res = await get()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, error: 'Unavailable' })
  })

  it('503 when the event itself cannot be read (not a 404)', async () => {
    getCurrentUser.mockResolvedValue(user([L1]))
    db = fakeDb(() => ({ data: null, error: { message: 'boom' } }))
    expect((await get()).status).toBe(503)
  })
})
