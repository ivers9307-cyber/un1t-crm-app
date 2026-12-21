// PUBLISHCHECK.1 — switching Active back ON puts a published event on sale
// again: PUT /api/events/[id] judges the event as the save would leave it.
// Any other save is not judged (an event already on sale is left alone).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const W1 = 'f0000000-0000-4000-8000-0000000000f1'
const LOC = 'a0000000-0000-4000-8000-0000000000a1'
const ORG = 'c0000000-0000-4000-8000-0000000000c1'
const H1 = 'b0000000-0000-4000-8000-0000000000b1'
let db

vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(async () => ({ id: 'u1', role: 'owner', activeLocation: { id: LOC, organization_id: ORG } })),
  assertLocationAccessOr404: vi.fn(() => null),
  hasRoleAtLocation: vi.fn(() => true),
  hasRoleAtAnyLocation: vi.fn(() => true),
}))
vi.mock('@/lib/permissions', () => ({
  hasPermissionAtAnyLocation: vi.fn(() => true),
  hasPermissionForLocation: vi.fn(() => true),
}))

const { PUT } = await import('./route.js')

const put = (body) => PUT(
  new Request(`https://crm.test/api/events/${E1}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: E1 }) },
)
const row = () => db.tables.race_events[0]
const wrote = () => db.calls.some((c) => c.op === 'update' || c.op === 'insert' || c.op === 'delete')

function seed(event = {}, { host = {}, errors } = {}) {
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC, name: 'Studio One', organization_id: ORG, timezone: 'Europe/Dublin', is_host_anchor: false }],
      event_hosts: [{ id: H1, name: 'Run Club', organization_id: ORG, payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_test', charges_enabled: false, ...host }],
      race_events: [{
        id: E1, location_id: LOC, host_id: null, status: 'published', active: false, kind: 'workshop', name: 'Mobility', slug: 'studio-jan5-1000',
        race_date: '2020-01-05', allowed_team_sizes: [1, 2], non_member_fee_cents: 2500, ...event,
      }],
      race_waves: [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: 20, display_order: 0 }],
      race_registrations: [],
    },
    ...(errors ? { errors } : {}),
  })
}

beforeEach(() => seed())

describe('PUT /api/events/[id]: switching Active on is judged', () => {
  it('a past event CAN be switched back on (active gates far more than signup): 200 with a warning', async () => {
    const res = await put({ active: true, name: 'Renamed' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.warnings.map((w) => w.code)).toEqual(['date_passed'])
    expect(row()).toMatchObject({ active: true, name: 'Renamed' })
  })

  it('a closing time already passed is a warning too, judged as THIS save would leave the event', async () => {
    seed({ race_date: '2099-06-05' })
    const res = await put({ active: true, registration_closes_at: '2020-01-01T10:00:00.000Z' })
    expect(res.status).toBe(200)
    expect((await res.json()).warnings.map((w) => w.code)).toEqual(['booking_closed'])
  })

  it('an event with nothing to say is switched on with no warnings key', async () => {
    seed({ race_date: '2099-06-05' })
    const body = await (await put({ active: true })).json()
    expect(body.success).toBe(true)
    expect(body.warnings).toBeUndefined()
  })

  it('booking that opens after it closes still blocks: 409, the reason in the error, nothing written', async () => {
    seed({ race_date: '2099-06-05' })
    const res = await put({ active: true, name: 'Renamed', registration_opens_at: '2099-06-04T10:00:00.000Z', registration_closes_at: '2099-06-03T10:00:00.000Z' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ success: false, code: 'publish_blocked' })
    expect(body.issues.map((i) => i.code)).toEqual(['booking_never_opens'])
    expect(body.error).toBe(`This event cannot go on sale yet: ${body.issues[0].message}`)
    expect(wrote()).toBe(false)
    expect(row()).toMatchObject({ active: false, name: 'Mobility' })
  })

  it('a paid hosted event whose host cannot take charges is refused; a free one is not', async () => {
    seed({ race_date: '2099-06-05', host_id: H1 })
    const res = await put({ active: true })
    expect(res.status).toBe(409)
    expect((await res.json()).issues.map((i) => i.code)).toEqual(['stripe_not_ready'])
    expect(wrote()).toBe(false)
    seed({ race_date: '2099-06-05', host_id: H1, non_member_fee_cents: 0 })
    expect((await put({ active: true })).status).toBe(200)
  })

  it('a host row that cannot be read does not block staff: saved, with a warning', async () => {
    seed({ race_date: '2099-06-05', host_id: H1 }, { errors: { event_hosts: { select: { message: 'boom' } } } })
    const res = await put({ active: true })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.warnings.map((w) => w.code)).toEqual(['stripe_unchecked'])
    expect(row().active).toBe(true)
  })
})

// A save that leaves an event ON SALE is judged only when it makes the event
// chargeable where it was not, and then only for Stripe.
describe('PUT /api/events/[id]: a save that makes an on-sale event chargeable', () => {
  const LIVE_FREE = { active: true, race_date: '2099-06-05', host_id: H1, non_member_fee_cents: 0 }

  it('a free hosted event given a price, with a host who cannot take charges: 409, nothing written', async () => {
    seed(LIVE_FREE)
    const res = await put({ non_member_fee_cents: 2500, name: 'Renamed' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.issues.map((i) => i.code)).toEqual(['stripe_not_ready'])
    expect(body.error).toMatch(/^This event cannot go on sale yet: The host's Stripe account/)
    expect(wrote()).toBe(false)
    expect(row()).toMatchObject({ non_member_fee_cents: 0, name: 'Mobility' })
  })

  it('the same save goes through once the host can take charges', async () => {
    seed(LIVE_FREE, { host: { charges_enabled: true } })
    expect((await put({ non_member_fee_cents: 2500 })).status).toBe(200)
    expect(row().non_member_fee_cents).toBe(2500)
  })

  it('a paid studio event handed to a host who cannot take charges: 409, nothing written', async () => {
    seed({ active: true, race_date: '2099-06-05' })
    const res = await put({ host_id: H1 })
    expect(res.status).toBe(409)
    expect((await res.json()).issues.map((i) => i.code)).toEqual(['stripe_not_ready'])
    expect(wrote()).toBe(false)
    expect(row().host_id).toBeNull()
  })

  it('only Stripe is asked: a past date on that save is not even a warning', async () => {
    seed({ ...LIVE_FREE, race_date: '2020-01-05' }, { host: { charges_enabled: true } })
    const body = await (await put({ non_member_fee_cents: 2500 })).json()
    expect(body.success).toBe(true)
    expect(body.warnings).toBeUndefined()
  })

  it('NOT judged: an event already paid and on sale, saved paid with the same host that cannot take charges', async () => {
    seed({ active: true, race_date: '2099-06-05', host_id: H1 })
    const res = await put({ non_member_fee_cents: 3000, host_id: H1, name: 'Renamed' })
    expect(res.status).toBe(200)
    expect(row()).toMatchObject({ non_member_fee_cents: 3000, name: 'Renamed' })
  })

  it('NOT judged: a free event that stays free, and a priced event that is off sale', async () => {
    seed(LIVE_FREE)
    expect((await put({ non_member_fee_cents: 0, name: 'Renamed' })).status).toBe(200)
    seed({ ...LIVE_FREE, active: false })
    expect((await put({ non_member_fee_cents: 2500 })).status).toBe(200)
    expect(row()).toMatchObject({ active: false, non_member_fee_cents: 2500 })
  })
})

describe('PUT /api/events/[id]: every other save is left alone', () => {
  it('an event already on sale is not judged again, even past its date', async () => {
    seed({ active: true })
    const res = await put({ active: true, name: 'Renamed' })
    expect(res.status).toBe(200)
    expect(row()).toMatchObject({ active: true, name: 'Renamed' })
  })

  it('a save that leaves the event off sale is not judged', async () => {
    expect((await put({ name: 'Renamed' })).status).toBe(200)
    expect((await put({ active: false, name: 'Again' })).status).toBe(200)
    expect(row()).toMatchObject({ active: false, name: 'Again' })
  })

  it('switching an event off is never judged', async () => {
    seed({ active: true })
    expect((await put({ active: false })).status).toBe(200)
    expect(row().active).toBe(false)
  })

  it('a host\'s draft switched Active is still not on sale, so it is not judged here (its Publish is)', async () => {
    seed({ status: 'draft', host_id: H1 })
    expect((await put({ active: true })).status).toBe(200)
    expect(row()).toMatchObject({ active: true, status: 'draft' })
  })
})
