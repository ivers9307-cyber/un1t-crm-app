// SLUGFREEZE.1 — once an event has been on sale its URL never changes by
// itself. The defect: taking an event off sale sets it back to 'draft', and
// the edit route re-derived a draft's slug from its venue, date and time, so
// the next edit of any of them gave the event a new URL and every shared link
// a 404. One in-memory database carries an event through the host's three
// routes (edit, publish, take off sale) and the public slug read.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const E2 = 'e0000000-0000-4000-8000-0000000000e2'
const W1 = 'f0000000-0000-4000-8000-0000000000f1'
const H1 = 'b0000000-0000-4000-8000-0000000000b1'
const ORG = 'c0000000-0000-4000-8000-0000000000c1'
const ANCHOR = 'a0000000-0000-4000-8000-0000000000a1'
const STUDIO = 'a0000000-0000-4000-8000-0000000000a2'
let session
let db

vi.mock('@/lib/host-auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn(() => db) }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/host-notifications', async (importOriginal) => ({
  ...(await importOriginal()),
  notifyAdminsEventPublished: vi.fn(async () => {}),
  notifyAdminsEventStudioChange: vi.fn(async () => {}),
}))
// The session writes are not what is under test: the judge and the sync agree.
vi.mock('@/lib/event-sessions', async (importOriginal) => ({
  ...(await importOriginal()),
  judgeSessions: vi.fn(async () => ({ ok: true })),
  syncEventSessions: vi.fn(async () => ({ ok: true, waves: [] })),
}))

const { PUT } = await import('./route.js')
const { POST: publish } = await import('./submit/route.js')
const { POST: unpublish } = await import('./unpublish/route.js')
const { loadSharedEvent } = await import('@/lib/event-share')

const props = (id) => ({ params: Promise.resolve({ id }) })
const post = (id) => new Request(`https://crm.test/api/host/events/${id}/x`, { method: 'POST' })
const BODY = {
  kind: 'workshop', name: 'Mobility', race_date: '2099-06-05', allowed_team_sizes: [1, 2],
  ticket_price_cents: 0, venue_name: 'Studio 1',
  sessions: [{ id: W1, start_time: '10:00', capacity: 20 }],
}
const edit = (body, id = E1) => PUT(new Request(`https://crm.test/api/host/events/${id}`, { method: 'PUT', body: JSON.stringify({ ...BODY, ...body }) }), props(id))
const row = (id = E1) => db.tables.race_events.find((r) => r.id === id)
const SLUG = 'studio-jun5-1000'

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: { id: H1, name: 'Run Club', organization_id: ORG, payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false } }
  db = createFakeDb({
    tables: {
      locations: [
        { id: ANCHOR, name: 'Run Club (host events)', organization_id: ORG, timezone: 'Europe/Dublin', is_host_anchor: true },
        { id: STUDIO, name: 'Studio 1', organization_id: ORG, timezone: 'Europe/Dublin', is_host_anchor: false },
      ],
      event_hosts: [{ id: H1, name: 'Run Club', email: 'host@example.test', organization_id: ORG, anchor_location_id: ANCHOR }],
      race_events: [
        // Made in the host portal: on the anchor, a draft, never published.
        { id: E1, host_id: H1, location_id: ANCHOR, status: 'draft', active: true, kind: 'workshop', name: 'Mobility', slug: SLUG, race_date: '2099-06-05', allowed_team_sizes: [1, 2], non_member_fee_cents: 0, venue_name: 'Studio 1', submitted_at: null, reviewed_at: null },
        // Made by staff for the same host: on a studio, born published, no stamp.
        { id: E2, host_id: H1, location_id: STUDIO, status: 'published', active: true, kind: 'workshop', name: 'Open day', slug: 'studio-jun6-0900', race_date: '2099-06-06', allowed_team_sizes: [1], non_member_fee_cents: 0, venue_name: 'Studio 1', submitted_at: null, reviewed_at: null },
      ],
      race_waves: [
        { id: W1, race_event_id: E1, start_time: '10:00:00', capacity: 20, display_order: 0 },
        { id: 'f0000000-0000-4000-8000-0000000000f2', race_event_id: E2, start_time: '09:00:00', capacity: 20, display_order: 0 },
      ],
      race_event_slug_aliases: [],
    },
  })
})

describe('an event that has never been published', () => {
  it('still follows its venue, date and time (no link is out yet)', async () => {
    expect((await edit({ race_date: '2099-06-12', sessions: [{ id: W1, start_time: '11:30', capacity: 20 }] })).status).toBe(200)
    expect(row().slug).toBe('studio-jun12-1130')
  })
})

describe('an event that has been published keeps its URL', () => {
  beforeEach(async () => {
    expect((await publish(post(E1), props(E1))).status).toBe(200)
    expect(row()).toMatchObject({ status: 'published', slug: SLUG })
  })

  it('through an edit of its name while on sale', async () => {
    expect((await edit({ name: 'Mobility for runners' })).status).toBe(200)
    expect(row()).toMatchObject({ name: 'Mobility for runners', slug: SLUG })
  })

  it('through an edit of its date, time and venue while on sale', async () => {
    await edit({ race_date: '2099-07-01', venue_name: 'The Hall', sessions: [{ id: W1, start_time: '18:00', capacity: 20 }] })
    expect(row()).toMatchObject({ race_date: '2099-07-01', venue_name: 'The Hall', slug: SLUG })
  })

  it('when it is taken off sale', async () => {
    expect((await unpublish(post(E1), props(E1))).status).toBe(200)
    expect(row()).toMatchObject({ status: 'draft', slug: SLUG })
  })

  it('through an edit made WHILE it is off sale (the defect: it is a draft again)', async () => {
    await unpublish(post(E1), props(E1))
    expect((await edit({ name: 'Renamed', race_date: '2099-07-01', venue_name: 'The Hall', sessions: [{ id: W1, start_time: '18:00', capacity: 20 }] })).status).toBe(200)
    expect(row()).toMatchObject({ status: 'draft', name: 'Renamed', race_date: '2099-07-01', slug: SLUG })
  })

  it('when it is published again after that', async () => {
    await unpublish(post(E1), props(E1))
    await edit({ race_date: '2099-07-01' })
    expect((await publish(post(E1), props(E1))).status).toBe(200)
    expect(row()).toMatchObject({ status: 'published', slug: SLUG })
  })

  it('and no alias is ever needed: nothing wrote one', async () => {
    await unpublish(post(E1), props(E1))
    await edit({ race_date: '2099-07-01' })
    await publish(post(E1), props(E1))
    expect(db.tables.race_event_slug_aliases).toEqual([])
  })
})

describe('an event staff made for the host (born published, no publish stamp)', () => {
  it('keeps its URL when the host takes it off sale and edits it', async () => {
    expect((await unpublish(post(E2), props(E2))).status).toBe(200)
    expect(row(E2)).toMatchObject({ status: 'draft', submitted_at: null })
    expect((await edit({ name: 'Open day', race_date: '2099-08-01', sessions: [{ start_time: '12:00', capacity: 20 }] }, E2)).status).toBe(200)
    expect(row(E2)).toMatchObject({ race_date: '2099-08-01', slug: 'studio-jun6-0900' })
  })
})

describe('what a visitor to the link finds (EVENTSHARE.1, unchanged)', () => {
  it('on sale: the event; off sale: the SAME address, hidden (a 404), never a moved one', async () => {
    await publish(post(E1), props(E1))
    expect((await loadSharedEvent(db, SLUG)).state).toBe('public')
    await unpublish(post(E1), props(E1))
    await edit({ race_date: '2099-07-01' })
    expect((await loadSharedEvent(db, SLUG)).state).toBe('hidden')
    await publish(post(E1), props(E1))
    expect(await loadSharedEvent(db, SLUG)).toMatchObject({ state: 'public', event: { id: E1, slug: SLUG } })
  })

  it('a slug retired by a deliberate rename still resolves to the event through its alias', async () => {
    await publish(post(E1), props(E1))
    db.tables.race_event_slug_aliases.push({ old_slug: 'mobility-4', race_event_id: E1 })
    expect(await loadSharedEvent(db, 'mobility-4')).toEqual({ state: 'alias', target: SLUG })
    expect((await loadSharedEvent(db, 'never-existed')).state).toBe('missing')
  })
})
