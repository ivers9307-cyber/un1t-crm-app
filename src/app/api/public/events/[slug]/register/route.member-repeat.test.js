// The public register route prices a member once: one member email repeated
// across a roster earns the member fee for one head, and does not carry other
// people through a members-only event.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

const W1 = 'f0000000-0000-4000-8000-0000000000f1'
let db
let race
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), getClientIp: vi.fn(() => '198.51.100.7'), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn(async () => null) }))
vi.mock('@/lib/race-payments', () => ({
  createRacePayment: vi.fn(async ({ pricing }) => ({ payment: { id: 'p1', status: 'pending', amount_cents: pricing.total_cents }, checkout: { free: pricing.total_cents === 0, token: 'tok', url: 'https://pay.test/x' } })),
  refreshRacePaymentFromProvider: vi.fn(),
}))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => 'c1') }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn() }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn() }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTags: vi.fn() }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.test' }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationOrgBrandName: vi.fn(async () => 'Test Gym') }))
vi.mock('@/lib/event-waitlist', () => ({
  claimWaitlistOnRegistration: vi.fn(async () => ({ claimed: false, reason: 'invalid_token' })),
  claimWaitlistByEmail: vi.fn(async () => ({ claimed: false, reason: 'not_on_list' })),
}))

const { createRacePayment } = await import('@/lib/race-payments')
const { POST } = await import('./route.js')

const RACE = {
  id: 'e1', location_id: 'L1', name: 'Team Race', slug: 'team-race', race_date: '2099-12-05', kind: 'race', capacity_mode: 'people',
  allowed_team_sizes: [3], find_team: null, registration_opens_at: null, registration_closes_at: null, active: true, status: 'published',
  member_pricing_enabled: true, member_fee_cents: 1000, non_member_fee_cents: 3000, members_only: false, payment_currency: 'EUR',
  create_in_glofox: false, host_id: null, entry_policy: null, pricing_tiers: [],
  waves: [{ id: W1, start_time: '10:00:00', capacity: null, label: null }],
}
// Members by email, as the contacts lookup of member-validation reads them.
const MEMBERS = { 'm@example.test': 'm1', 'n@example.test': 'm2', 'o@example.test': 'm3' }

function registerDb() {
  const inner = fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'contacts' && q.action === 'select') {
      const email = q.ops.find((o) => o[0] === 'ilike')?.[2]
      if (email === 'pack@example.test') {
        return { data: [{ id: 'p1', first_name: 'P', name: 'P', pipeline_stage_slug: 'pack_member', trial_credits_remaining: 7, last_attended_at: new Date(Date.now() - 2 * 86_400_000).toISOString() }], error: null }
      }
      return { data: MEMBERS[email] ? [{ id: MEMBERS[email], first_name: 'T', name: 'T', pipeline_stage_slug: 'member' }] : [], error: null }
    }
    if (q.table === 'teams') {
      if (q.action === 'insert') return { data: { id: 't-new' }, error: null }
      return { data: null, error: null }
    }
    if (q.table === 'race_registrations') {
      if (q.action === 'insert') return { data: { id: 'reg1', registered_at: '2026-11-15T12:00:00Z', wave_id: W1, contact_id: 'c1' }, error: null }
      if (q.ops.some((o) => o[0] === 'select' && o[2]?.head)) return { data: null, count: 0, error: null }
      return { data: [], error: null }
    }
    return { data: null, error: null }
  })
  // The member lookup filters with .ilike, which the shared fake does not record.
  return {
    queries: inner.queries,
    from(table) {
      const b = inner.from(table)
      const q = inner.queries.at(-1)
      b.ilike = (...a) => { q.ops.push(['ilike', ...a]); return b }
      return b
    },
  }
}
const body = (captain, second, third) => ({
  team_name: 'Team Test', team_size: 3, wave_id: W1, captain_name: 'Person One', captain_email: captain, captain_phone: '0850000000',
  members: [{ name: 'Person Two', email: second }, { name: 'Person Three', email: third }],
})
const post = (b) => POST(
  new Request('https://crm.test/api/public/events/team-race/register', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'team-race' }) },
)

beforeEach(() => {
  vi.clearAllMocks()
  race = RACE
  db = registerDb()
})

describe('register route: a member is priced once', () => {
  it('one member email on every head is charged one member fee and two non-member fees', async () => {
    const res = await post(body('m@example.test', 'm@example.test', 'M@Example.test'))
    expect(res.status).toBe(200)
    expect(createRacePayment.mock.calls[0][0].pricing).toMatchObject({ total_cents: 7000, member_count: 1, non_member_count: 2 })
    const rows = db.queries.filter((q) => q.table === 'team_members' && (q.action === 'insert' || q.action === 'upsert' || q.action === 'update')).flatMap((q) => [].concat(q.payload))
    if (rows.length) expect(rows.filter((r) => r.is_member === true)).toHaveLength(1)
  })

  it('three different members are each charged the member fee, as before', async () => {
    const res = await post(body('m@example.test', 'n@example.test', 'o@example.test'))
    expect(res.status).toBe(200)
    expect(createRacePayment.mock.calls[0][0].pricing).toMatchObject({ total_cents: 3000, member_count: 3, non_member_count: 0 })
  })

  it('PACKPRICE.1: a training class-pack customer is charged the member fee, and is refused on a members-only event', async () => {
    const roster = body('pack@example.test', 'n@example.test', 'o@example.test')
    expect((await post(roster)).status).toBe(200)
    expect(createRacePayment.mock.calls[0][0].pricing).toMatchObject({ total_cents: 3000, member_count: 3 })
    race = { ...RACE, members_only: true }
    expect((await post(roster)).status).toBe(403)
  })

  it('a members-only event refuses a roster that repeats one member\'s email', async () => {
    race = { ...RACE, members_only: true }
    const res = await post(body('m@example.test', 'm@example.test', 'm@example.test'))
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json).toMatchObject({ success: false, code: 'members_only_unverified' })
    expect(json.error).toContain('Person Two')
    expect(json.error).toContain('Person Three')
    expect(json.error).not.toContain('Person One')
    expect(createRacePayment).not.toHaveBeenCalled()
  })
})
