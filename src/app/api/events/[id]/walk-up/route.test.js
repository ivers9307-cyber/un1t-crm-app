// W19b — /api/events/[id]/walk-up: the fences and the answers. The rules of a
// walk-up itself are src/lib/walk-up-entry.test.js; here the lib is a stand-in
// and the route is judged on who gets through and what it passes on.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/rate-limit', async (importOriginal) => ({ ...(await importOriginal()), checkRateLimit: vi.fn() }))
vi.mock('@/lib/walk-up-entry', async (importOriginal) => ({ ...(await importOriginal()), addWalkUpEntry: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { checkRateLimit } = await import('@/lib/rate-limit')
const { addWalkUpEntry, WALK_UP_STAFF_LIMIT } = await import('@/lib/walk-up-entry')
const { GET, POST } = await import('./route.js')

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const L1 = 'a0000000-0000-4000-8000-0000000000a1'
const L2 = 'a0000000-0000-4000-8000-0000000000a2'
const W1 = 'b0000000-0000-4000-8000-0000000000b1'
const user = (locs, role = 'manager') => ({
  id: 'u1', full_name: 'Sam Example', email: 'sam@example.test', role, profileRole: role,
  activeLocation: { id: locs[0] },
  rolesByLocation: Object.fromEntries(locs.map((l) => [l, role])),
  assignmentsByLocation: Object.fromEntries(locs.map((l) => [l, { role, permissions: { races: true } }])),
  locations: locs.map((id) => ({ id, role, features: { races: true } })),
})
const BODY = { name: 'Alex Example', email: 'alex@example.test', party_size: 2, wave_id: W1 }
const ctx = (id) => ({ params: Promise.resolve({ id }) })
const get = (id = E1) => GET(new Request(`https://crm.test/api/events/${id}/walk-up`), ctx(id))
const post = (body = BODY, id = E1) => POST(new Request(`https://crm.test/api/events/${id}/walk-up`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), ctx(id))
const OK = { registration_id: 'r1', payment_id: 'p1', pay_url: 'https://gym-a.example.test/event-pay/p1', qr_data_url: 'data:image/png;base64,AAAA', amount_label: '€40', hold_note: 'Their place is held for 48 hours. If it is not paid by then, the place is released.', over_capacity: false, duplicate: false }

let race
beforeEach(() => {
  vi.clearAllMocks()
  race = { id: E1, location_id: L1, name: 'Winter Relay', active: true, status: 'published', kind: 'race', race_date: null, non_member_fee_cents: 2000, allowed_team_sizes: [1, 2], waves: [{ id: W1, start_time: '09:00:00', capacity: 10, label: null }] }
  db = fakeDb((q) => (q.table === 'race_events' ? { data: race, error: null } : { data: null, error: null }))
  checkRateLimit.mockResolvedValue({ allowed: true })
  addWalkUpEntry.mockResolvedValue({ ok: true, data: OK })
  getCurrentUser.mockResolvedValue(user([L1]))
})

describe('/api/events/[id]/walk-up — who gets through', () => {
  it('401 without a user', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await post()).status).toBe(401)
    expect((await get()).status).toBe(401)
    expect(addWalkUpEntry).not.toHaveBeenCalled()
  })

  it('404 for an id that is not uuid-shaped, without a read', async () => {
    expect((await post(BODY, 'nope')).status).toBe(404)
    expect((await get('nope')).status).toBe(404)
    expect(db.queries).toHaveLength(0)
  })

  it('404 for an event outside the caller\'s studios, and nothing is made', async () => {
    getCurrentUser.mockResolvedValue(user([L2]))
    const res = await post()
    expect(res.status).toBe(404)
    expect((await res.json())).toEqual({ success: false, error: 'Not found' })
    expect((await get()).status).toBe(404)
    expect(addWalkUpEntry).not.toHaveBeenCalled()
    expect(checkRateLimit).not.toHaveBeenCalled()
  })

  it('404 when the event does not exist', async () => {
    race = null
    expect((await post()).status).toBe(404)
  })

  it('403 for a plain staff member at the studio', async () => {
    getCurrentUser.mockResolvedValue(user([L1], 'staff'))
    expect((await post()).status).toBe(403)
    expect((await get()).status).toBe(403)
    expect(addWalkUpEntry).not.toHaveBeenCalled()
  })

  it('403 for a manager who does not hold Events at the event\'s studio', async () => {
    const u = user([L1, L2])
    u.assignmentsByLocation[L1].permissions.races = false
    u.locations[0].features.races = false
    getCurrentUser.mockResolvedValue(u)
    expect((await post()).status).toBe(403)
    expect(addWalkUpEntry).not.toHaveBeenCalled()
  })

  it('the manager roles get through (MANAGER_ROLES, as the staff "Add team")', async () => {
    for (const role of ['manager', 'owner', 'head_coach']) {
      getCurrentUser.mockResolvedValue(user([L1], role))
      expect((await post()).status).toBe(200)
    }
  })

  it('503 with fixed words when the event cannot be read', async () => {
    db = fakeDb(() => ({ data: null, error: { message: 'relation exploded' } }))
    const res = await post()
    expect(res.status).toBe(503)
    expect(JSON.stringify(await res.json())).not.toContain('exploded')
  })
})

describe('GET — the door form', () => {
  it('answers the times and party sizes only', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { event: { id: E1, name: 'Winter Relay' }, times: [{ id: W1, label: null, start_time: '09:00:00' }], party_sizes: [1, 2] } })
  })
})

describe('GET — an event that cannot take a walk-up says why', () => {
  it('a free, unpublished, finished or entry-less event answers the POST\'s own refusal, not a form', async () => {
    for (const [patch, code, words] of [
      [{ non_member_fee_cents: 0 }, 'free_event', 'This event is free. Add them from Teams on the web.'],
      [{ status: 'draft' }, 'event_not_live', 'This event is not on sale, so a walk-up cannot be added.'],
      [{ race_date: '2020-01-01' }, 'event_over', 'This event is over, so a walk-up cannot be added.'],
      [{ charity_enabled: true, charity: { signup_off: true } }, 'signup_off', 'This event takes donations and raffle sales only. It has no entries to add.'],
    ]) {
      race = { ...race, ...patch }
      const res = await get()
      expect(res.status, code).toBe(409)
      expect(await res.json()).toEqual({ success: false, code, error: words, message: words })
      race = { id: E1, location_id: L1, name: 'Winter Relay', active: true, status: 'published', kind: 'race', race_date: null, non_member_fee_cents: 2000, allowed_team_sizes: [1, 2], waves: [] }
    }
  })
})

describe('POST — the walk-up', () => {
  it('hands the lib the signed-in person, the event and the typed fields, and answers its data', async () => {
    const res = await post({ ...BODY, phone: '+353 85 000 0000', confirm_over_capacity: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: OK })
    expect(addWalkUpEntry).toHaveBeenCalledWith(db, {
      staffId: 'u1', race,
      input: { name: 'Alex Example', email: 'alex@example.test', party_size: 2, wave_id: W1, phone: '+353 85 000 0000', confirm_over_capacity: true },
    })
    expect(checkRateLimit).toHaveBeenCalledWith(db, 'walk-up:u1', WALK_UP_STAFF_LIMIT)
  })

  it('400 with issues for a bad body; confirm_over_capacity must be a real boolean', async () => {
    for (const bad of [{ ...BODY, name: ' ' }, { ...BODY, email: 'nope' }, { ...BODY, party_size: 0 }, { ...BODY, wave_id: 'nope' }, { ...BODY, confirm_over_capacity: 'true' }, { ...BODY, confirm_over_capacity: 1 }]) {
      const res = await post(bad)
      expect(res.status, JSON.stringify(bad)).toBe(400)
      const json = await res.json()
      expect(json.success).toBe(false)
      expect(Array.isArray(json.issues)).toBe(true)
    }
    expect(addWalkUpEntry).not.toHaveBeenCalled()
  })

  it('passes a refusal on with its code, sentence and places left', async () => {
    addWalkUpEntry.mockResolvedValue({ ok: false, status: 409, code: 'over_capacity', message: '09:00 is full. Adding this person puts it over its limit.', spots_left: 0 })
    let res = await post()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, code: 'over_capacity', error: '09:00 is full. Adding this person puts it over its limit.', message: '09:00 is full. Adding this person puts it over its limit.', spots_left: 0 })

    addWalkUpEntry.mockResolvedValue({ ok: false, status: 409, code: 'free_event', message: 'This event is free. Add them from Teams on the web.' })
    res = await post()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, code: 'free_event', error: 'This event is free. Add them from Teams on the web.', message: 'This event is free. Add them from Teams on the web.' })

    addWalkUpEntry.mockResolvedValue({ ok: false, status: 503, code: 'capacity_unknown', message: 'The places left could not be checked. Try again.' })
    expect((await post()).status).toBe(503)
  })

  it('429 past the per-person budget, and nothing is made', async () => {
    checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSec: 60, resetAt: new Date('2026-10-24T12:10:00Z') })
    const res = await post()
    expect(res.status).toBe(429)
    expect(addWalkUpEntry).not.toHaveBeenCalled()
  })

  it('a throw is a fixed 500, never the error\'s own text', async () => {
    addWalkUpEntry.mockRejectedValue(new Error('duplicate key value violates unique constraint "x"'))
    const res = await post()
    expect(res.status).toBe(500)
    const json = await res.json()
    // No `message`: the phone reads this as "no answer", which is the truth.
    expect(json).toEqual({ success: false, code: 'not_added', error: 'The entry could not be made. Check Entries before trying again.' })
  })
})
