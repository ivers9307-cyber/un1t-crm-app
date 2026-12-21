// PUBLISHCHECK.1 — a host's edit that turns an event ON SALE from charging
// nothing into charging something asks the Stripe part of the publish checks
// first. An event left paid as it was is never judged.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const W1 = 'f0000000-0000-4000-8000-0000000000f1'
const H1 = 'b0000000-0000-4000-8000-0000000000b1'
const ORG = 'c0000000-0000-4000-8000-0000000000c1'
const ANCHOR = 'a0000000-0000-4000-8000-0000000000a1'
let session
let db

vi.mock('@/lib/host-auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn(() => db) }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/host-notifications', async (importOriginal) => ({ ...(await importOriginal()), notifyAdminsEventStudioChange: vi.fn(async () => {}) }))
vi.mock('@/lib/event-sessions', async (importOriginal) => ({
  ...(await importOriginal()),
  judgeSessions: vi.fn(async () => ({ ok: true })),
  syncEventSessions: vi.fn(async () => ({ ok: true, waves: [] })),
}))

const { PUT } = await import('./route.js')

const BODY = {
  kind: 'workshop', name: 'Mobility', race_date: '2099-06-05', allowed_team_sizes: [1, 2],
  ticket_price_cents: 0, venue_name: 'Studio 1',
  sessions: [{ id: W1, start_time: '10:00', capacity: 20 }],
}
const edit = (body) => PUT(new Request(`https://crm.test/api/host/events/${E1}`, { method: 'PUT', body: JSON.stringify({ ...BODY, ...body }) }), { params: Promise.resolve({ id: E1 }) })
const row = () => db.tables.race_events[0]
const wrote = () => db.calls.some((c) => c.op === 'update' || c.op === 'insert' || c.op === 'delete')
const NOT_READY = { id: H1, name: 'Run Club', organization_id: ORG, payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false }

function seed(event = {}) {
  db = createFakeDb({
    tables: {
      locations: [{ id: ANCHOR, name: 'Run Club (host events)', organization_id: ORG, timezone: 'Europe/Dublin', is_host_anchor: true }],
      race_events: [{
        id: E1, host_id: H1, location_id: ANCHOR, status: 'published', active: true, kind: 'workshop', name: 'Mobility', slug: 'studio-jun5-1000',
        race_date: '2099-06-05', allowed_team_sizes: [1, 2], non_member_fee_cents: 0, venue_name: 'Studio 1',
        submitted_at: '2026-11-01T10:00:00.000Z', reviewed_at: null, member_pricing_enabled: false, charity_enabled: false,
        ...event,
      }],
      race_waves: [{ id: W1, race_event_id: E1, start_time: '10:00:00', capacity: 20, display_order: 0 }],
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: NOT_READY }
  seed()
})

describe('PUT /api/host/events/[id]: pricing a free event that is on sale', () => {
  it('is refused while the host cannot take a card payment: 409, the reason, nothing written', async () => {
    const res = await edit({ ticket_price_cents: 2500, name: 'Renamed' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ success: false, code: 'publish_blocked' })
    expect(body.issues.map((i) => i.code)).toEqual(['stripe_not_connected'])
    expect(body.error).toBe(`This event cannot go on sale yet: ${body.issues[0].message}`)
    expect(wrote()).toBe(false)
    expect(row()).toMatchObject({ non_member_fee_cents: 0, name: 'Mobility' })
  })

  it('a priced tier on a free event is refused the same way', async () => {
    const res = await edit({ pricing_tiers: [{ id: 'a', name: 'Early bird', price_cents: 1500, capacity: 20 }] })
    expect(res.status).toBe(409)
    expect(wrote()).toBe(false)
  })

  it('goes through once the host can take charges', async () => {
    session = { host: { ...NOT_READY, stripe_connected_account_id: 'acct_test', charges_enabled: true } }
    expect((await edit({ ticket_price_cents: 2500 })).status).toBe(200)
    expect(row().non_member_fee_cents).toBe(2500)
  })
})

describe('PUT /api/host/events/[id]: what is NOT judged', () => {
  it('an event already paid and on sale stays editable, whatever the host\'s Stripe state', async () => {
    seed({ non_member_fee_cents: 2500 })
    const res = await edit({ ticket_price_cents: 3000, name: 'Renamed' })
    expect(res.status).toBe(200)
    expect(row()).toMatchObject({ non_member_fee_cents: 3000, name: 'Renamed' })
  })

  it('a free event that stays free', async () => {
    expect((await edit({ name: 'Renamed' })).status).toBe(200)
  })

  it('a draft, or an event staff switched off, given a price (its Publish is the judged moment)', async () => {
    seed({ status: 'draft' })
    expect((await edit({ ticket_price_cents: 2500 })).status).toBe(200)
    seed({ active: false })
    expect((await edit({ ticket_price_cents: 2500 })).status).toBe(200)
    expect(row().non_member_fee_cents).toBe(2500)
  })

  it('the GET hands the form none of the columns read for this check', async () => {
    const { GET } = await import('./route.js')
    const data = (await (await GET(new Request('https://crm.test'), { params: Promise.resolve({ id: E1 }) })).json()).data
    for (const k of ['active', 'member_pricing_enabled', 'member_fee_cents', 'charity_enabled', 'charity', 'submitted_at', 'reviewed_at', 'locations', 'location_id']) {
      expect(data, k).not.toHaveProperty(k)
    }
  })
})
