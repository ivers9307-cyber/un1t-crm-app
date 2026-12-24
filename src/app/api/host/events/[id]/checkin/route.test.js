// HOSTCHECKIN.1 — the host check-in routes: own events only (404 otherwise),
// a host session required (401), cancelled/unpaid refused, and the same
// race_checkins rows as staff write (checked_in_by empty). Fictional ids.
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest'
import { fakeDb as baseFakeDb } from '@/lib/event-waitlist.test-helpers'
import { signCheckinToken } from '@/lib/event-checkin-tokens'

// The waitlist fake plus .upsert (recorded like insert).
function fakeDb(respond) {
  const db = baseFakeDb(respond)
  const from = db.from.bind(db)
  db.from = (table) => {
    const b = from(table)
    const q = db.queries[db.queries.length - 1]
    b.upsert = (payload, opts) => { q.action = 'upsert'; q.payload = payload; q.opts = opts; return b }
    return b
  }
  return db
}

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const R1 = 'a0000000-0000-4000-8000-0000000000a1'
const M1 = 'b0000000-0000-4000-8000-0000000000b1'
let session
let db
let reg
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/contact-events', () => ({ emitEvent: vi.fn(async () => {}), EVENT_TYPES: { RACE_CHECKED_IN: 'race.checked_in' } }))

const { emitEvent } = await import('@/lib/contact-events')
const { POST, DELETE, GET } = await import('./route.js')
const { POST: ALL } = await import('./all/route.js')

const props = (id = E1) => ({ params: Promise.resolve({ id }) })
const post = (body) => new Request('https://crm.test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: { id: 'h1' } }
  reg = {
    id: R1, race_event_id: E1, status: 'confirmed', contact_id: 'c1', placed_into_registration_id: null,
    race_events: { id: E1, location_id: 'L-anchor', host_id: 'h1' },
    teams: { id: 't1', team_members: [{ id: M1, email: 'ann@example.test', contact_id: 'c1' }, { id: 'm2', email: null, contact_id: null }] },
  }
  db = fakeDb((q) => {
    if (q.table === 'race_registrations') return { data: reg, error: null }
    return { data: null, error: null }
  })
})

describe('POST /api/host/events/[id]/checkin', () => {
  it('checks one person in on the host\'s own event, with the same row staff write', async () => {
    const res = await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())
    expect(res.status).toBe(200)
    const ins = db.queries.find((q) => q.table === 'race_checkins' && q.action === 'insert')
    expect(ins.payload).toEqual({ race_registration_id: R1, team_member_id: M1, contact_id: 'c1', location_id: 'L-anchor', checked_in_by: null })
    expect(emitEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'race.checked_in', contactEmail: 'ann@example.test' }))
  })

  it('401 without a host session; 404 for another host\'s event or another event\'s entry', async () => {
    session = null
    expect((await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())).status).toBe(401)
    session = { host: { id: 'h2' } }
    expect((await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())).status).toBe(404)
    session = { host: { id: 'h1' } }
    reg.race_event_id = 'e-other'
    expect((await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())).status).toBe(404)
    expect(db.queries.some((q) => q.table === 'race_checkins')).toBe(false)
  })

  it('refuses a cancelled or unpaid entry with 409', async () => {
    reg.status = 'pending_payment'
    const res = await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('not_checkable')
  })

  it('a re-tap (unique violation) is a clean no-op', async () => {
    db = fakeDb((q) => {
      if (q.table === 'race_registrations') return { data: reg, error: null }
      if (q.table === 'race_checkins') return { data: null, error: { message: 'duplicate key value violates unique constraint' } }
      return { data: null, error: null }
    })
    expect((await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())).status).toBe(200)
  })
})

describe('DELETE /api/host/events/[id]/checkin', () => {
  it('undoes on the host\'s own event, and 404s another host\'s', async () => {
    const url = `https://crm.test/x?team_member_id=${M1}&race_registration_id=${R1}`
    expect((await DELETE(new Request(url, { method: 'DELETE' }), props())).status).toBe(200)
    const del = db.queries.find((q) => q.table === 'race_checkins' && q.action === 'delete')
    expect(del.ops).toContainEqual(['eq', 'race_registration_id', R1])
    expect(del.ops).toContainEqual(['eq', 'team_member_id', M1])
    session = { host: { id: 'h2' } }
    expect((await DELETE(new Request(url, { method: 'DELETE' }), props())).status).toBe(404)
    expect((await DELETE(new Request('https://crm.test/x', { method: 'DELETE' }), props())).status).toBe(400)
  })
})

describe('POST /api/host/events/[id]/checkin/all', () => {
  it('checks in everyone on the entry, own events only', async () => {
    const res = await ALL(post({ race_registration_id: R1 }), props())
    expect(res.status).toBe(200)
    expect((await res.json()).data.checked_in).toBe(2)
    const up = db.queries.find((q) => q.table === 'race_checkins' && q.action === 'upsert')
    expect(up.payload.map((r) => [r.team_member_id, r.checked_in_by, r.location_id])).toEqual([[M1, null, 'L-anchor'], ['m2', null, 'L-anchor']])
    expect(up.opts).toEqual({ onConflict: 'race_registration_id,team_member_id', ignoreDuplicates: true })
    session = { host: { id: 'h2' } }
    expect((await ALL(post({ race_registration_id: R1 }), props())).status).toBe(404)
  })

  it('refuses a cancelled entry', async () => {
    reg.status = 'cancelled'
    expect((await ALL(post({ race_registration_id: R1 }), props())).status).toBe(409)
  })
})

// DOORMODE.1 ---------------------------------------------------------------

const SECRET = 'door-test-secret'
const E2 = 'e0000000-0000-4000-8000-0000000000e2'
let savedKey
beforeAll(() => { savedKey = process.env.SUPABASE_SERVICE_ROLE_KEY; process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET })
afterAll(() => { if (savedKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = savedKey })
const ticket = (eventId = E1, secret = SECRET) => signCheckinToken({ eventId, registrationId: R1, memberId: M1 }, secret)
const link = (token, eventId = E1) => `https://crm.example.test/events/${eventId}/checkin/scan?t=${token}`
const writes = () => db.queries.filter((q) => q.table === 'race_checkins' && q.action !== 'select')

describe('a scanned ticket on the host door (DOORMODE.1)', () => {
  it('checks the person in through the same POST, by the link the QR holds or the bare token', async () => {
    reg.teams.team_members[0].name = 'Ann Example'
    const res = await POST(post({ code: link(ticket()) }), props())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ checked_in: true, already_checked_in: false, name: 'Ann Example', race_registration_id: R1, team_member_id: M1 })
    expect(writes()).toHaveLength(1)
    expect(writes()[0].payload).toEqual({ race_registration_id: R1, team_member_id: M1, contact_id: 'c1', location_id: 'L-anchor', checked_in_by: null })
    expect((await POST(post({ code: ticket() }), props())).status).toBe(200)
  })

  it('a ticket for another event is "not a ticket for this event": nothing read, nothing written', async () => {
    for (const code of [ticket(E2), link(ticket(E2), E2), link(ticket(), E2), ticket(E1, 'forged'), 'https://example.test/menu', 'hello', 'x'.repeat(1999)]) {
      db.queries.length = 0
      const res = await POST(post({ code }), props())
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, code: 'not_a_ticket', error: 'That is not a ticket for this event.' })
      expect(db.queries).toEqual([])
    }
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('a real ticket for another host\'s event is 404 and writes nothing', async () => {
    session = { host: { id: 'h2' } }
    const res = await POST(post({ code: ticket() }), props())
    expect(res.status).toBe(404)
    expect(writes()).toEqual([])
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('an unpaid or cancelled ticket is refused with its status, nothing written', async () => {
    reg.status = 'cancelled'
    const res = await POST(post({ code: ticket() }), props())
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'not_checkable', status: 'cancelled' })
    expect(writes()).toEqual([])
  })

  it('a double scan is one check-in: the second says already, with when, and emits nothing more', async () => {
    const held = []
    db = fakeDb((q) => {
      if (q.table === 'race_registrations') return { data: reg, error: null }
      if (q.table === 'race_checkins' && q.action === 'insert') {
        if (held.length) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
        held.push({ ...q.payload, checked_in_at: '2026-12-22T14:32:00Z' })
        return { data: null, error: null }
      }
      if (q.table === 'race_checkins') return { data: held[0] || null, error: null }
      return { data: null, error: null }
    })
    const first = await (await POST(post({ code: ticket() }), props())).json()
    const second = await POST(post({ code: ticket() }), props())
    const tapped = await (await POST(post({ team_member_id: M1, race_registration_id: R1 }), props())).json()
    expect(first.data.already_checked_in).toBe(false)
    expect(second.status).toBe(200)
    expect((await second.json()).data).toMatchObject({ checked_in: true, already_checked_in: true, checked_in_at: '2026-12-22T14:32:00Z' })
    expect(tapped.data.already_checked_in).toBe(true)
    expect(held).toHaveLength(1)
    expect(emitEvent).toHaveBeenCalledTimes(1)
  })
})

describe('an admin viewing as the host (DOORMODE.1)', () => {
  beforeEach(() => { session = { host: { id: 'h1' }, impersonatedBy: { id: 'u-admin' } } })

  it('is refused every check-in write, before anything is read', async () => {
    const url = `https://crm.test/x?team_member_id=${M1}&race_registration_id=${R1}`
    const answers = [
      await POST(post({ team_member_id: M1, race_registration_id: R1 }), props()),
      await POST(post({ code: ticket() }), props()),
      await DELETE(new Request(url, { method: 'DELETE' }), props()),
      await ALL(post({ race_registration_id: R1 }), props()),
    ]
    for (const res of answers) {
      expect(res.status).toBe(403)
      expect((await res.json()).code).toBe('view_as')
    }
    expect(db.queries).toEqual([])
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('may look at the door list', async () => {
    db = fakeDb((q) => (q.table === 'race_events' ? { data: { id: E1, host_id: 'h1', kind: 'workshop', waves: [], registrations: [] }, error: null } : { data: [], error: null }))
    expect((await GET(new Request('https://crm.test/x'), props())).status).toBe(200)
  })
})

describe('GET /api/host/events/[id]/checkin (DOORMODE.1)', () => {
  const event = () => ({
    id: E1, host_id: 'h1', kind: 'workshop',
    waves: [{ id: 'w1', start_time: '12:30:00', label: null, display_order: 0 }],
    registrations: [
      { id: R1, status: 'confirmed', wave_id: 'w1', contact_id: 'c1', placed_into_registration_id: null, teams: { id: 't1', name: 'Ann', team_members: [{ id: M1, name: 'Ann Example', email: 'ann@example.test', contact_id: 'c1' }, { id: 'm2', name: 'Bo Example', email: null, contact_id: null }] } },
      { id: 'r-pending', status: 'pending_payment', wave_id: 'w1', contact_id: null, placed_into_registration_id: null, teams: { id: 't2', name: 'Cy', team_members: [{ id: 'm3', name: 'Cy Example', email: null, contact_id: null }] } },
    ],
  })
  const listDb = (race) => fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'race_payments') return { data: [{ id: 'p1', race_registration_id: R1, status: 'completed', amount_cents: 4200, refunded_amount_cents: 0, currency: 'EUR', contact_id: 'c1', contact_email: 'ann@example.test', metadata: null }], error: null }
    if (q.table === 'race_checkins') return { data: [{ race_registration_id: R1, team_member_id: M1, checked_in_at: '2026-12-22T14:32:00Z' }], error: null }
    return { data: null, error: null }
  })

  it('answers the host\'s own door list: names, a payment label, who is in and the count; no amounts, no contact ids', async () => {
    db = listDb(event())
    const res = await GET(new Request('https://crm.test/x'), props())
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.counts).toEqual({ present: 1, expected: 2 })
    expect(data.registrations).toHaveLength(1)
    expect(data.registrations[0].team.team_members).toEqual([
      { id: M1, name: 'Ann Example', email: 'ann@example.test', checked_in: true, checked_in_at: '2026-12-22T14:32:00Z', pay: 'paid' },
      { id: 'm2', name: 'Bo Example', email: null, checked_in: false, checked_in_at: null, pay: 'paid' },
    ])
    expect(data.others.map((o) => [o.id, o.status])).toEqual([['r-pending', 'pending_payment']])
    expect(JSON.stringify(data)).not.toMatch(/4200|cents|contact_id|phone/)
    // Paged past the 1,000-row cap, on a unique order.
    const pay = db.queries.find((q) => q.table === 'race_payments')
    expect(pay.ops).toContainEqual(['eq', 'race_event_id', E1])
    expect(pay.ops).toContainEqual(['order', 'id'])
    expect(pay.ops).toContainEqual(['range', 0, 999])
  })

  it('401 without a host session; 404 for another host\'s event or a malformed id, with nothing else read', async () => {
    db = listDb(event())
    session = null
    expect((await GET(new Request('https://crm.test/x'), props())).status).toBe(401)
    session = { host: { id: 'h2' } }
    expect((await GET(new Request('https://crm.test/x'), props())).status).toBe(404)
    expect(db.queries.map((q) => q.table)).toEqual(['race_events'])
    session = { host: { id: 'h1' } }
    expect((await GET(new Request('https://crm.test/x'), props('not-an-id'))).status).toBe(404)
  })
})
