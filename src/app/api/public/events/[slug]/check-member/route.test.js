// POST /api/public/events/[slug]/check-member answers one thing: whether the
// typed email gets the member price. It is open to anyone who knows an email,
// so it says nothing else about the person, and one visitor has one budget of
// lookups for an organisation's events, not one per event.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { POST } from './route.js'

const ORG = 'b0000000-0000-4000-8000-000000000001'
const OTHER_ORG = 'b0000000-0000-4000-8000-000000000002'
const LOC = 'a0000000-0000-4000-8000-000000000001'
const OTHER_LOC = 'a0000000-0000-4000-8000-000000000002'
const MEMBER = 'c0000000-0000-4000-8000-000000000001'

const race = (over) => ({ active: true, status: 'published', member_pricing_enabled: true, members_only: false, location_id: LOC, ...over })
const post = (slug, email, ip = '198.51.100.7') => POST(
  new Request(`http://localhost/api/public/events/${slug}/check-member`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ email }),
  }),
  { params: Promise.resolve({ slug }) },
)

beforeEach(() => {
  const buckets = new Map()
  db = createFakeDb({
    tables: {
      locations: [
        { id: LOC, organization_id: ORG, is_host_anchor: false },
        { id: OTHER_LOC, organization_id: OTHER_ORG, is_host_anchor: false },
      ],
      race_events: [
        race({ id: 'd0000000-0000-4000-8000-000000000001', slug: 'spring-race' }),
        race({ id: 'd0000000-0000-4000-8000-000000000002', slug: 'summer-race' }),
        race({ id: 'd0000000-0000-4000-8000-000000000003', slug: 'elsewhere-race', location_id: OTHER_LOC }),
        race({ id: 'd0000000-0000-4000-8000-000000000004', slug: 'open-race', member_pricing_enabled: false }),
        race({ id: 'd0000000-0000-4000-8000-000000000005', slug: 'members-race', members_only: true }),
      ],
      contacts: [{ id: MEMBER, email: 'm@example.test', first_name: 'Testfirst', name: 'Testfirst Person', pipeline_stage_slug: 'member', location_id: LOC }, {
        id: 'c0000000-0000-4000-8000-000000000002', email: 'pack@example.test', first_name: 'Pack', name: 'Pack Person', pipeline_stage_slug: 'pack_member',
        trial_credits_remaining: 7, last_attended_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), location_id: LOC,
      }],
      contact_events: [
        { id: 'f0000000-0000-4000-8000-000000000001', contact_id: MEMBER, event_type: 'race.finished', location_id: LOC },
        { id: 'f0000000-0000-4000-8000-000000000002', contact_id: MEMBER, event_type: 'race.finished', location_id: LOC },
      ],
      contact_studios: [],
    },
    rpc: {
      rate_limit_hit: ({ p_key, p_window_start }) => {
        const k = `${p_key}|${p_window_start}`
        buckets.set(k, (buckets.get(k) || 0) + 1)
        return buckets.get(k)
      },
    },
  })
})

describe('POST /api/public/events/[slug]/check-member: what it says about a person', () => {
  it('a member gets a yes for the member price and nothing else about them', async () => {
    const res = await post('spring-race', 'm@example.test')
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ success: true, data: { is_member: true, applicable: true } })
    expect(JSON.stringify(json)).not.toContain('Testfirst')
    // The race history is not read at all.
    expect(db.calls.some((c) => c.table === 'contact_events')).toBe(false)
  })

  it('an unknown email gets the same shape with a no', async () => {
    const json = await (await post('spring-race', 'nobody@example.test')).json()
    expect(json).toEqual({ success: true, data: { is_member: false, applicable: true } })
  })

  it('a training class-pack customer gets the member price, but not a members-only place', async () => {
    expect((await (await post('spring-race', 'pack@example.test')).json()).data.is_member).toBe(true)
    expect((await (await post('members-race', 'pack@example.test')).json()).data.is_member).toBe(false)
  })

  it('an event without member pricing does no lookup', async () => {
    const json = await (await post('open-race', 'm@example.test')).json()
    expect(json).toEqual({ success: true, data: { is_member: false, applicable: false } })
    expect(db.calls.some((c) => c.table === 'contacts')).toBe(false)
  })
})

describe('POST /api/public/events/[slug]/check-member: one budget per visitor and organisation', () => {
  it('a visitor who has used the budget on one event is refused on the organisation\'s other events', async () => {
    for (let i = 0; i < 60; i++) expect((await post('spring-race', `p${i}@example.test`)).status).toBe(200)
    expect((await post('spring-race', 'm@example.test')).status).toBe(429)
    expect((await post('summer-race', 'm@example.test')).status).toBe(429)
    expect((await post('open-race', 'm@example.test')).status).toBe(429)
  })

  it('another visitor, and another organisation\'s event, keep their own budget', async () => {
    for (let i = 0; i < 61; i++) await post('spring-race', `p${i}@example.test`)
    expect((await post('spring-race', 'm@example.test', '203.0.113.9')).status).toBe(200)
    expect((await post('elsewhere-race', 'm@example.test')).status).toBe(200)
  })

  it('an unknown event is a 404 from a budget of its own', async () => {
    expect((await post('no-such-race', 'm@example.test')).status).toBe(404)
    for (let i = 0; i < 60; i++) await post(`no-such-race-${i}`, 'm@example.test')
    expect((await post('no-such-race', 'm@example.test')).status).toBe(429)
    expect((await post('spring-race', 'm@example.test')).status).toBe(200)
  })
})
