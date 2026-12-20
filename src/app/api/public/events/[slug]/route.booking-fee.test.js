// EVENTFEE.1 — the public event payload carries the per-ticket booking fee a
// hosted event's checkout adds (`booking_fee_cents_per_ticket`), worked out by
// the charge's own function, so the page and the payment step cannot disagree.
// Only the number leaves: never the host's provider or its fee setting.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'
import { computeApplicationFeeCents } from '@/lib/event-hosts'

vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), getClientIp: vi.fn(() => '1.2.3.4'), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getOrgBrandName: vi.fn().mockResolvedValue('Example Studios') }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://studio.example.test') }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
let db
let selected
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))

const { GET } = await import('./route.js')

const race = (over = {}) => ({
  id: 'ev1', name: 'Run club social', slug: 'run', description: null, race_date: '2026-12-28', kind: 'workshop', capacity_mode: 'people',
  registration_opens_at: null, registration_closes_at: null, allowed_team_sizes: [1, 2], location_id: 'LOC1',
  venue_name: 'The Hall', venue_address: null, member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 1800,
  members_only: false, payment_currency: 'EUR', hero_image_url: null, accent_hex: null, active: true, status: 'published',
  charity_enabled: false, charity: null, find_team: null, pricing_tiers: null,
  waves: [{ id: 'w1', start_time: '10:00:00', capacity: null, label: null, display_order: 0 }],
  locations: { id: 'LOC1', name: 'Example Studio', address: '1 Road', timezone: 'Europe/Dublin', is_host_anchor: false, organization_id: 'org-1' },
  host: null,
  ...over,
})
function makeDb(row) {
  return fakeDb((q) => {
    if (q.table === 'race_events') {
      selected = q.ops.find((o) => o[0] === 'select')?.[1] || ''
      return { data: row, error: null }
    }
    return { data: [], error: null, count: 0 }
  })
}
const get = async () => (await (await GET(new Request('http://x/api/public/events/run'), { params: Promise.resolve({ slug: 'run' }) })).json()).data

const stripeHost = { name: 'Example Run Club', payment_provider: 'stripe_connect', platform_fee_cents: 200 }

beforeEach(() => { vi.clearAllMocks(); selected = '' })

describe('GET /api/public/events/[slug] — booking fee', () => {
  it('a Stripe-Connect host: the per-ticket fee, as the charge computes it', async () => {
    db = makeDb(race({ host: stripeHost }))
    const data = await get()
    expect(data.booking_fee_cents_per_ticket).toBe(200)
    expect(data.booking_fee_cents_per_ticket).toBe(computeApplicationFeeCents(stripeHost, 1))
  })
  it("the studio's own event has none", async () => {
    db = makeDb(race())
    expect((await get()).booking_fee_cents_per_ticket).toBeNull()
  })
  it('a host on the Revolut rail has none, whatever its fee setting', async () => {
    db = makeDb(race({ host: { name: 'Example Run Club', payment_provider: 'revolut', platform_fee_cents: 200 } }))
    expect((await get()).booking_fee_cents_per_ticket).toBeNull()
  })
  it('a Stripe-Connect host with no fee set has none', async () => {
    db = makeDb(race({ host: { ...stripeHost, platform_fee_cents: 0 } }))
    expect((await get()).booking_fee_cents_per_ticket).toBeNull()
  })
  it('only the number leaves: no provider, no fee setting, no host row', async () => {
    db = makeDb(race({ host: stripeHost }))
    const data = await get()
    expect(data).not.toHaveProperty('host')
    expect(data.host_name).toBe('Example Run Club')
    expect(JSON.stringify(data)).not.toMatch(/payment_provider|platform_fee_cents|stripe/)
  })
  it('reads only the two host columns the fee needs', async () => {
    db = makeDb(race({ host: stripeHost }))
    await get()
    expect(selected.replace(/\s+/g, ' ')).toContain('host:event_hosts!host_id ( name, payment_provider, platform_fee_cents )')
  })
})
