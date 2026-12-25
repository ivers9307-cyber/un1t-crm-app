// DOORMODE.1 — the staff door on the web: a scanned ticket goes through the
// same POST as a tap; a ticket for another event is refused before anything is
// read; a double scan is one check-in; and the list route keeps every field
// the phone app reads. Fictional names only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B, LOC_OTHER } from '../../../../../../tests/helpers/role-sweep-callers.js'
import { signCheckinToken } from '@/lib/event-checkin-tokens'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))
vi.mock('@/lib/contact-events', async (importOriginal) => ({ ...(await importOriginal()), emitEvent: vi.fn(async () => ({})) }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { emitEvent } = await import('@/lib/contact-events')
const { POST, GET } = await import('./route.js')

const SECRET = 'door-test-secret'
const EV_B = 'e0000000-0000-4000-8000-0000000000b3'
const EV_FAR = 'e0000000-0000-4000-8000-0000000000f3'
const TEAM_B = 'c1000000-0000-4000-8000-0000000000b3'
const TEAM_P = 'c1000000-0000-4000-8000-0000000000b4'
const TEAM_FAR = 'c1000000-0000-4000-8000-0000000000f3'
const REG_B = 'a0000000-0000-4000-8000-0000000000b3'
const REG_P = 'a0000000-0000-4000-8000-0000000000b4'
const REG_FAR = 'a0000000-0000-4000-8000-0000000000f3'
const MEM_B = 'c2000000-0000-4000-8000-0000000000b3'
const MEM_B2 = 'c2000000-0000-4000-8000-0000000000b5'
const MEM_P = 'c2000000-0000-4000-8000-0000000000b4'
const MEM_FAR = 'c2000000-0000-4000-8000-0000000000f3'
const props = (id) => ({ params: Promise.resolve({ id }) })
const post = (eventId, body) => POST(new Request(`http://localhost/api/events/${eventId}/checkin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), props(eventId))
const ticket = (eventId, registrationId, memberId, secret = SECRET) => signCheckinToken({ eventId, registrationId, memberId }, secret)
const racesAt = (a, b) => person({ [LOC_A]: { role: 'manager', permissions: { races: a } }, [LOC_B]: { role: 'manager', permissions: { races: b } } }, LOC_A)

let db
const savedKey = process.env.SUPABASE_SERVICE_ROLE_KEY
// The table's UNIQUE(registration, member), which the in-memory database does not hold.
function withUnique(d) {
  const from = d.from.bind(d)
  d.from = (table) => {
    const b = from(table)
    if (table !== 'race_checkins') return b
    const insert = b.insert.bind(b)
    b.insert = (row) => {
      const dup = d.tables.race_checkins.some((r) => r.race_registration_id === row.race_registration_id && r.team_member_id === row.team_member_id)
      d.errors.race_checkins = dup ? { insert: { code: '23505', message: 'duplicate key value violates unique constraint' } } : {}
      return insert(row)
    }
    return b
  }
  return d
}
beforeEach(() => {
  vi.clearAllMocks()
  process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET
  db = withUnique(createFakeDb({ tables: {
    race_events: [{ id: EV_B, name: 'Event B', location_id: LOC_B, kind: 'workshop' }, { id: EV_FAR, name: 'Event Far', location_id: LOC_OTHER }],
    race_waves: [],
    teams: [{ id: TEAM_B, name: 'Zoe', location_id: LOC_B }, { id: TEAM_P, name: 'Pat', location_id: LOC_B }, { id: TEAM_FAR, location_id: LOC_OTHER }],
    team_members: [
      { id: MEM_B, team_id: TEAM_B, name: 'Zoe Example', email: 'zoe@example.test', contact_id: null },
      { id: MEM_B2, team_id: TEAM_B, name: 'Ben Example', email: null, contact_id: null },
      { id: MEM_P, team_id: TEAM_P, name: 'Pat Example', email: null, contact_id: null },
      { id: MEM_FAR, team_id: TEAM_FAR, name: 'Runner F', email: null, contact_id: null },
    ],
    race_registrations: [
      { id: REG_B, race_event_id: EV_B, status: 'confirmed', contact_id: null, placed_into_registration_id: null, team_id: TEAM_B, wave_id: null },
      { id: REG_P, race_event_id: EV_B, status: 'pending_payment', contact_id: null, placed_into_registration_id: null, team_id: TEAM_P, wave_id: null },
      { id: REG_FAR, race_event_id: EV_FAR, status: 'confirmed', contact_id: null, placed_into_registration_id: null, team_id: TEAM_FAR, wave_id: null },
    ],
    race_payments: [{ id: 'd0000000-0000-4000-8000-0000000000b3', race_event_id: EV_B, race_registration_id: REG_B, status: 'completed', amount_cents: 5000, refunded_amount_cents: 0, currency: 'EUR', contact_email: 'zoe@example.test', contact_id: null, metadata: null }],
    race_checkins: [],
  } }))
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(racesAt(false, true))
})
afterEach(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = savedKey })

describe('POST /api/events/[id]/checkin with a scanned code', () => {
  it('checks the person in and names them', async () => {
    const res = await post(EV_B, { code: `https://crm.example.test/events/${EV_B}/checkin/scan?t=${ticket(EV_B, REG_B, MEM_B)}` })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ checked_in: true, already_checked_in: false, name: 'Zoe Example', race_registration_id: REG_B, team_member_id: MEM_B })
    expect(db.tables.race_checkins).toHaveLength(1)
    expect(db.tables.race_checkins[0]).toMatchObject({ race_registration_id: REG_B, team_member_id: MEM_B, location_id: LOC_B })
  })

  it('a ticket for another event, a forged one and junk are "not a ticket for this event": no read, no write', async () => {
    const codes = [
      ticket(EV_FAR, REG_FAR, MEM_FAR),
      `https://crm.example.test/events/${EV_FAR}/checkin/scan?t=${ticket(EV_FAR, REG_FAR, MEM_FAR)}`,
      `https://crm.example.test/events/${EV_FAR}/checkin/scan?t=${ticket(EV_B, REG_B, MEM_B)}`,
      ticket(EV_B, REG_B, MEM_B, 'forged'),
      'https://example.test/menu',
    ]
    for (const code of codes) {
      db.calls.length = 0
      const res = await post(EV_B, { code })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, code: 'not_a_ticket', error: 'That is not a ticket for this event.' })
      expect(db.calls).toEqual([])
    }
    expect(db.tables.race_checkins).toEqual([])
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('a real ticket for an event at a studio the caller cannot reach is 404, nothing written', async () => {
    const res = await post(EV_FAR, { code: ticket(EV_FAR, REG_FAR, MEM_FAR) })
    expect(res.status).toBe(404)
    expect(db.tables.race_checkins).toEqual([])
  })

  it('an unpaid ticket is refused with its status, nothing written', async () => {
    const res = await post(EV_B, { code: ticket(EV_B, REG_P, MEM_P) })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'not_checkable', status: 'pending_payment' })
    expect(db.tables.race_checkins).toEqual([])
  })

  it('a double scan, and a tap after it, are one check-in and one event', async () => {
    const code = ticket(EV_B, REG_B, MEM_B)
    const first = await (await post(EV_B, { code })).json()
    const second = await post(EV_B, { code })
    const tapped = await post(EV_B, { team_member_id: MEM_B, race_registration_id: REG_B })
    expect(first.data.already_checked_in).toBe(false)
    expect(second.status).toBe(200)
    expect((await second.json()).data.already_checked_in).toBe(true)
    expect((await tapped.json()).data).toMatchObject({ checked_in: true, already_checked_in: true })
    expect(db.tables.race_checkins).toHaveLength(1)
    expect(emitEvent).toHaveBeenCalledTimes(1)
  })

  it('the tap body the phone app sends still works and still answers checked_in', async () => {
    const res = await post(EV_B, { team_member_id: MEM_B, race_registration_id: REG_B })
    expect(res.status).toBe(200)
    expect((await res.json()).data.checked_in).toBe(true)
    expect((await post(EV_B, { team_member_id: MEM_B })).status).toBe(400)
    expect((await post(EV_B, {})).status).toBe(400)
  })

  it('a failed write is a 500 without the database text', async () => {
    createServerClient.mockReturnValue(createFakeDb({ tables: db.tables, errors: { race_checkins: { insert: { message: 'secret db text' } } } }))
    const res = await post(EV_B, { team_member_id: MEM_B, race_registration_id: REG_B })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret db text')
  })
})

describe('GET /api/events/[id]/checkin', () => {
  const get = (eventId) => GET(new Request(`http://localhost/api/events/${eventId}/checkin`), props(eventId))

  it('keeps every field the phone app reads, and adds the door\'s', async () => {
    db.tables.race_checkins.push({ race_registration_id: REG_B, team_member_id: MEM_B, location_id: LOC_B, checked_in_at: '2026-12-22T14:32:00Z' })
    const res = await get(EV_B)
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.event).toMatchObject({ id: EV_B, name: 'Event B', kind: 'workshop', isRace: false })
    expect(data.counts).toEqual({ present: 1, expected: 2 })
    expect(data.registrations).toHaveLength(1)
    const row = data.registrations[0]
    expect(row).toMatchObject({ id: REG_B, wave_label: null, _order: 999, team: { name: 'Zoe' } })
    const zoe = row.team.team_members.find((m) => m.id === MEM_B)
    expect(zoe).toMatchObject({ id: MEM_B, name: 'Zoe Example', email: 'zoe@example.test', checked_in: true, checked_in_at: '2026-12-22T14:32:00Z', pay: 'paid', paid_cents: 5000 })
    expect(data.others.map((o) => [o.id, o.status])).toEqual([[REG_P, 'pending_payment']])
  })

  it('404 for an event at a studio the caller cannot reach; 403 without races there', async () => {
    expect((await get(EV_FAR)).status).toBe(404)
    getCurrentUser.mockResolvedValue(racesAt(true, false))
    expect((await get(EV_B)).status).toBe(403)
  })
})
