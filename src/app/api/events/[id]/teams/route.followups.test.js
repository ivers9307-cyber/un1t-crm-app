// /api/events/[id]/teams against the schema-checked fake database (which, like
// the real one, hands back at most 1,000 rows a read):
//   GET  reads every entry and every payment past 1,000, and a failed page
//        fails the read with fixed words;
//   POST "Add team" is manager+ at the event's studio and respects the time's
//        capacity (the count the host's "Add attendee" uses).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B, LOC_OTHER } from '../../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => null) }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn(async () => {}) }))
vi.mock('@/lib/host-contact-list', () => ({ addEventAttendeesToHostList: vi.fn(async () => 0) }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { logError } = await import('@/lib/log')
const { findOrCreateRaceContact } = await import('@/lib/race-contact-linking')
const { GET, POST } = await import('./route.js')

const EV = 'e0000000-0000-4000-8000-0000000000b1'
const EV_FAR = 'e0000000-0000-4000-8000-0000000000f1'
const W1 = 'f0000000-0000-4000-8000-0000000000f1'
const W_FAR = 'f0000000-0000-4000-8000-0000000000f9'
const hex = (n) => n.toString(16).padStart(12, '0')
const regId = (n) => `a0000000-0000-4000-8000-${hex(n)}`
const payId = (n) => `d0000000-0000-4000-8000-${hex(n)}`

const at = (roleB, races = true) => person({ [LOC_A]: { role: 'manager', permissions: { races: true } }, [LOC_B]: { role: roleB, permissions: { races } } }, LOC_A)
const props = (id) => ({ params: Promise.resolve({ id }) })
const get = (id = EV) => GET(new Request(`http://localhost/api/events/${id}/teams`), props(id))

let db
function seed({ registrations = [], payments = [], capacity = 2, capacityMode = 'teams', teams = [] } = {}) {
  db = createFakeDb({ tables: {
    race_events: [
      { id: EV, location_id: LOC_B, name: 'Open Day', allowed_team_sizes: [1, 2], capacity_mode: capacityMode, entry_policy: null, registration_questions: null },
      { id: EV_FAR, location_id: LOC_OTHER, name: 'Elsewhere', allowed_team_sizes: [1, 2], capacity_mode: 'teams', entry_policy: null, registration_questions: null },
    ],
    race_waves: [
      { id: W1, race_event_id: EV, start_time: '10:00:00', capacity, display_order: 0 },
      { id: W_FAR, race_event_id: EV_FAR, start_time: '10:00:00', capacity: 5, display_order: 0 },
    ],
    teams,
    team_members: [],
    contacts: [],
    race_registrations: registrations,
    race_payments: payments,
    registration_moves: [],
  } })
  createServerClient.mockReturnValue(db)
}

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(at('manager'))
  seed()
})

describe('GET /api/events/[id]/teams: past 1,000', () => {
  const MANY = 2300
  // Every entry at the same moment: only the id can order them.
  const manyRegs = () => Array.from({ length: MANY }, (_, i) => ({
    id: regId(i + 1), race_event_id: EV, wave_id: W1, status: 'confirmed', registered_at: '2026-11-01T10:00:00+00:00', looking_for_team: false,
  }))
  // The first 200 entries (one payments chunk) hold six payments each, 1,200 in
  // the chunk: five old entry payments, then the newest, and one entry has a
  // still newer price-difference payment that is not its entry payment.
  const manyPayments = () => {
    const rows = []
    let n = 0
    for (let r = 1; r <= 200; r += 1) {
      for (let k = 1; k <= 6; k += 1) {
        n += 1
        rows.push({
          id: payId(n), race_event_id: EV, race_registration_id: regId(r), kind: 'entry', status: k === 6 ? 'completed' : 'failed',
          payment_checkout_url: null, contact_email: `lead${r}@example.test`, created_at: `2026-11-0${k}T09:00:00+00:00`,
        })
      }
    }
    rows.push({ id: payId(9000), race_event_id: EV, race_registration_id: regId(7), kind: 'move_gap', status: 'pending', payment_checkout_url: null, contact_email: 'lead7@example.test', created_at: '2026-11-20T09:00:00+00:00' })
    rows.push({ id: payId(9001), race_event_id: EV, race_registration_id: regId(MANY), kind: 'entry', status: 'pending', payment_checkout_url: 'https://pay.example.test/x', contact_email: 'last@example.test', created_at: '2026-11-02T09:00:00+00:00' })
    return rows
  }

  it('lists every entry once, in order, each with its newest entry payment', async () => {
    seed({ registrations: manyRegs(), payments: manyPayments() })
    const res = await get()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toHaveLength(MANY)
    expect(json.data.map((r) => r.id)).toEqual(Array.from({ length: MANY }, (_, i) => regId(i + 1)))
    for (let r = 1; r <= 200; r += 1) {
      expect(json.data[r - 1].payment).toMatchObject({ id: payId(r * 6), status: 'completed', contact_email: `lead${r}@example.test` })
    }
    expect(json.data[200].payment).toBeNull()
    expect(json.data[MANY - 1].payment).toMatchObject({ id: payId(9001), status: 'pending', checkout_url: 'https://pay.example.test/x' })
  })

  it('pages both reads on a unique order', async () => {
    seed({ registrations: manyRegs(), payments: manyPayments() })
    await get()
    const regReads = db.calls.filter((c) => c.table === 'race_registrations' && c.op === 'select')
    expect(regReads).toHaveLength(3)
    // 12 chunks of 200 entry ids; the first holds 1,200 payments and takes two pages.
    expect(db.calls.filter((c) => c.table === 'race_payments' && c.op === 'select')).toHaveLength(13)
  })

  it('an event under 1,000 answers the same shape as before', async () => {
    seed({
      registrations: [
        { id: regId(2), race_event_id: EV, wave_id: W1, status: 'pending_payment', registered_at: '2026-11-02T10:00:00+00:00', looking_for_team: false, answers: null },
        { id: regId(1), race_event_id: EV, wave_id: W1, status: 'confirmed', registered_at: '2026-11-01T10:00:00+00:00', looking_for_team: false, answers: null },
      ],
      payments: [{ id: payId(1), race_event_id: EV, race_registration_id: regId(2), kind: 'entry', status: 'pending', payment_checkout_url: 'https://pay.example.test/a', contact_email: 'a@example.test', contact_phone: null, contact_name: 'A Example', created_at: '2026-11-02T10:00:00+00:00' }],
    })
    const json = await (await get()).json()
    expect(Object.keys(json).sort()).toEqual(['data', 'moved_out', 'success'])
    expect(json.moved_out).toEqual([])
    expect(json.data.map((r) => r.id)).toEqual([regId(1), regId(2)])
    expect(Object.keys(json.data[1]).sort()).toEqual([
      'answers', 'answers_display', 'contact', 'id', 'lapsed', 'last_move', 'lead_name', 'looking_for_team', 'payment',
      'placed_at', 'placed_into_registration_id', 'race_finished_at', 'race_started_at', 'registered_at', 'status',
      'team_composition', 'teams', 'wave', 'wave_id',
    ])
    expect(json.data[1].payment).toEqual({ id: payId(1), status: 'pending', checkout_url: 'https://pay.example.test/a', contact_phone: null, contact_name: 'A Example', contact_email: 'a@example.test' })
    expect(json.data[0].payment).toBeNull()
  })

  it.each(['race_registrations', 'race_payments'])('a failed %s read fails the whole read with fixed words, never the database text', async (table) => {
    seed({ registrations: manyRegs(), payments: manyPayments() })
    db.errors[table] = { select: { message: 'secret db text' } }
    const res = await get()
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ success: false, error: 'Could not load the entries. Try again.' })
    expect(logError).toHaveBeenCalled()
  })

  it('a SECOND page that fails fails the read: never the first 1,000', async () => {
    seed({ registrations: manyRegs(), payments: [] })
    const from = db.from.bind(db)
    let regReads = 0
    db.from = (table) => {
      const q = from(table)
      if (table !== 'race_registrations') return q
      regReads += 1
      if (regReads !== 2) return q
      // The second page's builder resolves with an error, as a failed query does.
      const failing = new Proxy(q, { get: (t, prop) => {
        if (prop === 'then') return (res, rej) => Promise.resolve({ data: null, error: { message: 'page two down' } }).then(res, rej)
        const v = t[prop]
        return typeof v === 'function' ? (...args) => { const out = v.apply(t, args); return out === t ? failing : out } : v
      } })
      return failing
    }
    const res = await get()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Could not load the entries. Try again.' })
    expect(regReads).toBe(2)
    expect(logError.mock.calls[0][2].err.message).toBe('page two down')
  })
})

describe('POST /api/events/[id]/teams: who may add a team', () => {
  const BODY = { team_name: 'Rockets', team_size: 1, wave_id: W1, members: [{ name: 'Ann Example', email: null, role: 'captain' }] }
  const add = (body = {}, id = EV) => POST(new Request(`http://localhost/api/events/${id}/teams`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...BODY, ...body }),
  }), props(id))
  const writes = () => db.calls.filter((c) => ['insert', 'update', 'delete', 'upsert'].includes(c.op))

  it.each(['owner', 'manager', 'head_coach'])('%s at the event\'s studio adds a team', async (role) => {
    getCurrentUser.mockResolvedValue(at(role))
    const res = await add()
    expect(res.status).toBe(200)
    expect(db.tables.race_registrations).toHaveLength(1)
    expect(db.tables.race_registrations[0]).toMatchObject({ race_event_id: EV, wave_id: W1, status: 'confirmed' })
  })

  it('staff at the event\'s studio (a manager elsewhere) is refused 403 and nothing is written', async () => {
    getCurrentUser.mockResolvedValue(at('staff'))
    const res = await add()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
    expect(writes()).toHaveLength(0)
    expect(findOrCreateRaceContact).not.toHaveBeenCalled()
  })

  it('an event outside the caller\'s studios is 404, never 403', async () => {
    const res = await add({ wave_id: W_FAR }, EV_FAR)
    expect(res.status).toBe(404)
    expect(writes()).toHaveLength(0)
  })

  it('a manager without `races` at the event\'s studio keeps the old 403', async () => {
    getCurrentUser.mockResolvedValue(at('manager', false))
    const res = await add()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Races feature is disabled at this location')
  })

  it('staff can still READ the list (the phone app\'s read is not narrowed)', async () => {
    getCurrentUser.mockResolvedValue(at('staff'))
    expect((await get()).status).toBe(200)
  })

  describe('capacity', () => {
    const booked = (n, status = 'confirmed', registeredAt = '2026-11-01T10:00:00+00:00') => ({
      teams: Array.from({ length: n }, (_, i) => ({ id: `c1000000-0000-4000-8000-${hex(i + 1)}`, location_id: LOC_B, race_event_id: EV, name: `Booked ${i + 1}`, size: 2 })),
      registrations: Array.from({ length: n }, (_, i) => ({
        id: regId(i + 1), race_event_id: EV, team_id: `c1000000-0000-4000-8000-${hex(i + 1)}`, wave_id: W1, status, looking_for_team: false, registered_at: registeredAt,
      })),
    })

    it('a time with room takes the team without asking', async () => {
      seed({ ...booked(1) })
      const res = await add()
      expect(res.status).toBe(200)
      expect(db.tables.race_registrations).toHaveLength(2)
    })

    it('a full time answers 409 over_capacity with the places left, and writes nothing', async () => {
      seed({ ...booked(2) })
      const res = await add()
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        success: false, code: 'over_capacity', spots_left: 0,
        error: 'That time is full. If you add them anyway, the event will be over its limit.',
      })
      expect(writes()).toHaveLength(0)
      expect(findOrCreateRaceContact).not.toHaveBeenCalled()
    })

    it('counted by people where the event counts people: a pair does not fit one place', async () => {
      seed({ ...booked(1), capacity: 3, capacityMode: 'people' })
      const res = await add({ team_size: 2, members: [{ name: 'Ann Example' }, { name: 'Bo Example' }] })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        success: false, code: 'over_capacity', spots_left: 1,
        error: 'That time has 1 place left. Adding these 2 puts it over its limit.',
      })
      expect((await add()).status).toBe(200)
    })

    it('says "places" when more than one is left', async () => {
      seed({ ...booked(1), capacity: 4, capacityMode: 'people', })
      db.tables.race_events[0].allowed_team_sizes = [1, 2, 4]
      const four = [{ name: 'Ann Example' }, { name: 'Bo Example' }, { name: 'Cy Example' }, { name: 'Di Example' }]
      const res = await add({ team_size: 4, members: four })
      expect(res.status).toBe(409)
      expect((await res.json()).error).toBe('That time has 2 places left. Adding these 4 puts it over its limit.')
    })

    it.each([['the string "true"', 'true'], ['the number 1', 1]])('`confirm_over_capacity` as %s is a 400 and writes nothing', async (_label, value) => {
      seed({ ...booked(2) })
      const res = await add({ confirm_over_capacity: value })
      expect(res.status).toBe(400)
      expect((await res.json()).success).toBe(false)
      expect(writes()).toHaveLength(0)
      expect(findOrCreateRaceContact).not.toHaveBeenCalled()
      expect(db.tables.race_registrations).toHaveLength(2)
    })

    it('only `confirm_over_capacity: true` adds anyway', async () => {
      seed({ ...booked(2) })
      expect((await add({ confirm_over_capacity: false })).status).toBe(409)
      const res = await add({ confirm_over_capacity: true })
      expect(res.status).toBe(200)
      expect(db.tables.race_registrations).toHaveLength(3)
      // Nothing new on the staff path: no payment row, as before.
      expect(db.tables.race_payments).toHaveLength(0)
    })

    it('an unpaid entry past the event\'s hold does not hold a place; one inside it does', async () => {
      seed({ ...booked(2, 'pending_payment', '2020-01-01T10:00:00+00:00') })
      expect((await add()).status).toBe(200)
      seed({ ...booked(2, 'pending_payment', new Date().toISOString()) })
      expect((await add()).status).toBe(409)
    })

    it('a count that cannot be read is 503 capacity_unknown, unless already confirmed', async () => {
      seed({ ...booked(1) })
      db.errors.race_registrations = { select: { message: 'secret db text' } }
      const res = await add()
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ success: false, code: 'capacity_unknown', error: 'The places left could not be checked. Try again.' })
      expect(writes()).toHaveLength(0)
    })

    it('a time with no limit takes anyone and never reads the count', async () => {
      seed({ capacity: null })
      expect((await add()).status).toBe(200)
      expect(db.calls.filter((c) => c.table === 'race_registrations' && c.op === 'select' && c.filters.some((f) => f.column === 'wave_id'))).toHaveLength(0)
    })

    it('a time of another event is still the old 400, not a capacity answer', async () => {
      const res = await add({ wave_id: W_FAR })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Selected wave does not belong to this race.')
    })
  })
})
