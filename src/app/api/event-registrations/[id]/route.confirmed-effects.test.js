// EVENTSEQ.1 — the staff edit of one registration:
//   • PUT that confirms a pending entry by hand starts the race_registered
//     follow-up (its payment never will);
//   • PUT that cancels an UNPAID discounted entry, and DELETE of one, give the
//     promo use back; a paid entry keeps it.
// The real promo lib runs over the schema-checked fake database.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
const { getCurrentUser } = await import('@/lib/auth')
const { triggerSequencesForRaceRegistered } = await import('@/lib/sequences')
const { PUT, DELETE } = await import('./route.js')

const L1 = 'a0000000-0000-0000-0000-000000000001'
const W2 = 'f0000000-0000-4000-8000-0000000000f2'
const manager = {
  id: 'u1', full_name: 'Staff Example', email: 'staff@example.test', role: 'manager', profileRole: 'manager',
  activeLocation: { id: L1 }, rolesByLocation: { [L1]: 'manager' },
  assignmentsByLocation: { [L1]: { role: 'manager', permissions: { races: true } } },
  locations: [{ id: L1, role: 'manager', features: { races: true } }],
}
const props = { params: Promise.resolve({ id: 'r1' }) }
const put = (body) => PUT(new Request('http://localhost/api/x', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), props)
const del = () => DELETE(new Request('http://localhost/api/x', { method: 'DELETE' }), props)

const seed = ({ status = 'pending_payment', payments = [], errors } = {}) => createFakeDb({
  ...(errors ? { errors } : {}),
  tables: {
    race_events: [{ id: 'e1', location_id: L1, name: 'Relay', slug: 'relay' }],
    race_waves: [{ id: W2, race_event_id: 'e1' }],
    promo_codes: [{ id: 'pc1', location_id: L1, code: 'TEN', discount_type: 'fixed', discount_value: 1000, max_redemptions: 5, redeemed_count: 3, active: true }],
    race_registrations: [{ id: 'r1', race_event_id: 'e1', team_id: 't1', status, promo_code_id: 'pc1', promo_discount_cents: 1000 }],
    race_payments: payments,
  },
})
const paid = [{ id: 'p1', race_event_id: 'e1', race_registration_id: 'r1', amount_cents: 1500, status: 'completed', completed_at: '2026-12-01T10:00:00Z' }]
const uses = () => db.tables.promo_codes[0].redeemed_count

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(manager)
})

describe('PUT /api/event-registrations/[id]: confirming a pending entry by hand', () => {
  it('starts the race_registered follow-up once, and keeps the promo use', async () => {
    db = seed()
    const res = await put({ status: 'confirmed' })
    expect(res.status).toBe(200)
    expect(db.tables.race_registrations[0].status).toBe('confirmed')
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledWith('r1')
    expect(uses()).toBe(3)
  })
  it('an entry that was already confirmed starts nothing again (a wave move, a repeat save)', async () => {
    db = seed({ status: 'confirmed', payments: paid })
    await put({ status: 'confirmed', wave_id: W2 })
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })
  it('a wave move alone on a pending entry starts nothing', async () => {
    db = seed()
    await put({ wave_id: W2 })
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })
  it('a general update that then fails has already started it: a retry would see confirmed and start nothing', async () => {
    db = seed()
    // The conditional confirm lands; the general update (here a wave that is not a uuid) fails.
    let n = 0
    const from = db.from.bind(db)
    db.from = (table) => {
      const q = from(table)
      if (table !== 'race_registrations') return q
      const update = q.update.bind(q)
      q.update = (patch) => (++n === 2 ? { eq: () => Promise.resolve({ data: null, error: { message: 'boom' } }) } : update(patch))
      return q
    }
    const res = await put({ status: 'confirmed' })
    expect(res.status).toBe(400)
    expect(db.tables.race_registrations[0].status).toBe('confirmed')
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledTimes(1)
  })
  it('a follow-up that throws never fails the save', async () => {
    db = seed()
    triggerSequencesForRaceRegistered.mockRejectedValueOnce(new Error('boom'))
    expect((await put({ status: 'confirmed' })).status).toBe(200)
  })
})

describe('PUT /api/event-registrations/[id]: cancelling', () => {
  it('an unpaid discounted entry gives its use back', async () => {
    db = seed()
    expect((await put({ status: 'cancelled' })).status).toBe(200)
    expect(db.tables.race_registrations[0]).toMatchObject({ status: 'cancelled', promo_code_id: null })
    expect(uses()).toBe(2)
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })
  it('a paid entry keeps its use', async () => {
    db = seed({ status: 'confirmed', payments: paid })
    await put({ status: 'cancelled' })
    expect(db.tables.race_registrations[0]).toMatchObject({ status: 'cancelled', promo_code_id: 'pc1' })
    expect(uses()).toBe(3)
  })
})

describe('DELETE /api/event-registrations/[id]', () => {
  it('an unpaid discounted entry gives its use back, then goes', async () => {
    db = seed()
    expect((await del()).status).toBe(200)
    expect(db.tables.race_registrations).toHaveLength(0)
    expect(uses()).toBe(2)
  })
  it('a delete that fails leaves the entry and its use untouched', async () => {
    db = seed({ errors: { race_registrations: { delete: { message: 'boom' } } } })
    expect((await del()).status).toBe(400)
    expect(db.tables.race_registrations[0]).toMatchObject({ status: 'pending_payment', promo_code_id: 'pc1' })
    expect(uses()).toBe(3)
  })
  it('a paid entry deleted keeps its use', async () => {
    db = seed({ status: 'confirmed', payments: paid })
    expect((await del()).status).toBe(200)
    expect(uses()).toBe(3)
  })
})
