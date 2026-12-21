// PUBLISHCHECK.1 — a staff-made event is born published, so one saved Active
// is on sale from the insert: POST /api/events judges it first.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'

const LOC = 'a0000000-0000-4000-8000-0000000000a1'
const ORG = 'c0000000-0000-4000-8000-0000000000c1'
const H1 = 'b0000000-0000-4000-8000-0000000000b1'
let db

vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(async () => ({ id: 'u1', role: 'owner', activeLocation: { id: LOC, organization_id: ORG } })),
  assertLocationAccess: vi.fn(() => null),
  hasRoleAtLocation: vi.fn(() => true),
}))
vi.mock('@/lib/permissions', () => ({
  hasPermissionAtAnyLocation: vi.fn(() => true),
  hasPermissionForLocation: vi.fn(() => true),
}))

const { POST } = await import('./route.js')
const { resetLocationZoneCache } = await import('@/lib/location-time')

const BODY = {
  location_id: LOC, kind: 'workshop', name: 'Mobility', race_date: '2099-06-05',
  non_member_fee_cents: 2500, waves: [{ start_time: '10:00', capacity: 20 }],
}
const create = (body) => POST(new Request('https://crm.test/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...BODY, ...body }) }))
const inserted = () => db.calls.some((c) => c.op === 'insert')

function seed(host = {}, errors) {
  resetLocationZoneCache(LOC)
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC, name: 'Studio One', organization_id: ORG, timezone: 'Europe/Dublin', is_host_anchor: false }],
      event_hosts: [{ id: H1, name: 'Run Club', organization_id: ORG, payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false, ...host }],
      race_events: [],
      race_waves: [],
      race_event_slug_aliases: [],
    },
    ...(errors ? { errors } : {}),
  })
}

beforeEach(() => seed())

describe('POST /api/events: publish checks', () => {
  it('a studio\'s own paid event with a date to come is created, with no Stripe asked for', async () => {
    const res = await create({})
    expect(res.status).toBe(201)
    expect(db.tables.race_events).toHaveLength(1)
    expect(db.calls.some((c) => c.table === 'event_hosts')).toBe(false)
  })

  it('an event dated in the past is created (staff are never stopped by the clock), with a warning', async () => {
    const res = await create({ race_date: '2020-01-05' })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.warnings.map((w) => w.code)).toEqual(['date_passed'])
    expect(db.tables.race_events[0]).toMatchObject({ active: true, race_date: '2020-01-05' })
  })

  it('a race made late on race day, and one whose booking has closed, are created with a warning', async () => {
    const res = await create({ registration_closes_at: '2020-01-01T10:00:00.000Z' })
    expect(res.status).toBe(201)
    expect((await res.json()).warnings.map((w) => w.code)).toEqual(['booking_closed'])
  })

  it('booking that opens after it closes is refused: 409 with the reason in the error, nothing inserted', async () => {
    const res = await create({ registration_opens_at: '2099-06-04T10:00:00.000Z', registration_closes_at: '2099-06-03T10:00:00.000Z' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ success: false, code: 'publish_blocked' })
    expect(body.issues.map((i) => i.code)).toEqual(['booking_never_opens'])
    expect(body.error).toBe(`This event cannot go on sale yet: ${body.issues[0].message}`)
    expect(inserted()).toBe(false)
  })

  it('an event saved with Active off is not on sale and is not judged', async () => {
    const res = await create({ registration_opens_at: '2099-06-04T10:00:00.000Z', registration_closes_at: '2099-06-03T10:00:00.000Z', active: false })
    expect(res.status).toBe(201)
    expect((await res.json()).warnings).toBeUndefined()
  })

  it('a paid event for a host who cannot take card payments is refused', async () => {
    const res = await create({ host_id: H1 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.issues).toEqual([expect.objectContaining({ code: 'stripe_not_connected' })])
    expect(body.issues[0].message).toMatch(/The host/)
    expect(inserted()).toBe(false)
  })

  it('the same event is created once the host can take charges, and a free one regardless', async () => {
    seed({ stripe_connected_account_id: 'acct_test', charges_enabled: true })
    expect((await create({ host_id: H1 })).status).toBe(201)
    seed()
    expect((await create({ host_id: H1, non_member_fee_cents: 0 })).status).toBe(201)
  })

  it('a lead-gen form (no date, no sessions) is created as before', async () => {
    const res = await create({ kind: 'lead_gen', race_date: undefined, waves: undefined, non_member_fee_cents: null })
    expect(res.status).toBe(201)
  })
})
