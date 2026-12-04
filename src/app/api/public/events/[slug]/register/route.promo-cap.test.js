// EVENTS-PROMO.1 — a capped code's limit holds when registrations arrive at
// once: the use is claimed by one conditional update BEFORE the entry is
// written, a registration that loses the claim is refused, and a claimed use is
// given back when the entry is not kept.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

const W1 = 'f0000000-0000-4000-8000-0000000000f1'
let db
let promo
let registrationInsertError = null
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), getClientIp: vi.fn(() => '1.2.3.4'), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/race-payments', () => ({
  createRacePayment: vi.fn(async ({ pricing }) => ({ payment: { id: 'p1', status: pricing.total_cents === 0 ? 'completed' : 'pending', amount_cents: pricing.total_cents }, checkout: { free: pricing.total_cents === 0, token: 'tok', url: 'https://pay.test/x' } })),
  refreshRacePaymentFromProvider: vi.fn(),
}))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => 'c1') }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn() }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn() }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTags: vi.fn() }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.test' }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationOrgBrandName: vi.fn(async () => 'UN1T') }))
vi.mock('@/lib/event-waitlist', () => ({
  claimWaitlistOnRegistration: vi.fn(async () => ({ claimed: false, reason: 'invalid_token' })),
  claimWaitlistByEmail: vi.fn(async () => ({ claimed: false, reason: 'not_on_list' })),
}))

const { createRacePayment } = await import('@/lib/race-payments')
const { POST } = await import('./route.js')

const RACE = {
  id: 'e1', location_id: 'L1', name: 'Mobility', slug: 'mob', race_date: '2099-12-05', kind: 'workshop', capacity_mode: 'people',
  allowed_team_sizes: [1, 2, 3, 4], find_team: null, registration_opens_at: null, registration_closes_at: null, active: true, status: 'published',
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 3500, members_only: false, payment_currency: 'EUR',
  create_in_glofox: false, host_id: null, entry_policy: null, pricing_tiers: null,
  waves: [{ id: W1, start_time: '10:00:00', capacity: null, label: null }],
}

// The promo_codes row is live state: a read answers a copy of it, and an update
// lands only when every .eq() on it still matches, as it would in Postgres.
function registerDb() {
  let n = 0
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: RACE, error: null }
    if (q.table === 'promo_codes') {
      if (q.action === 'select') return { data: { ...promo }, error: null }
      if (q.action === 'update') {
        const eqs = q.ops.filter((o) => o[0] === 'eq')
        if (!eqs.every(([, col, v]) => promo[col] === v)) return { data: [], error: null }
        Object.assign(promo, q.payload)
        return { data: [{ id: promo.id }], error: null }
      }
    }
    if (q.table === 'teams') {
      if (q.action === 'insert') return { data: { id: `t-${++n}` }, error: null }
      return { data: null, error: null }
    }
    if (q.table === 'race_payments') return { data: null, error: null }
    if (q.table === 'race_registrations') {
      if (q.action === 'insert') return registrationInsertError ? { data: null, error: registrationInsertError } : { data: { id: `reg-${++n}`, registered_at: '2026-11-15T12:00:00Z', wave_id: W1, contact_id: 'c1' }, error: null }
      if (q.ops.some((o) => o[0] === 'select' && o[2]?.head)) return { data: null, count: 0, error: null }
      return { data: [], error: null }
    }
    return { data: null, error: null }
  })
}
const body = (i) => ({ team_name: `Team ${i}`, team_size: 1, wave_id: W1, captain_name: `Runner ${i}`, captain_email: `runner${i}@example.test`, captain_phone: '0870000000', members: [], promo_code: 'free' })
const post = (b) => POST(
  new Request('https://crm.test/api/public/events/mob/register', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'mob' }) },
)
const promoEntries = () => db.queries.filter((q) => q.table === 'race_registrations' && q.action === 'insert' && q.payload.promo_code_id === 'pc1')

beforeEach(() => {
  vi.clearAllMocks()
  registrationInsertError = null
  promo = { id: 'pc1', event_id: null, discount_type: 'percent', discount_value: 100, max_redemptions: 1, redeemed_count: 0, member_only: false, expires_at: null, active: true }
  db = registerDb()
})

describe('register route: a promo code limit under concurrent registrations', () => {
  it('five registrations at once on a code with one use: one free entry, four refusals, the count ends at the cap', async () => {
    const responses = await Promise.all([1, 2, 3, 4, 5].map((i) => post(body(i))))
    const statuses = responses.map((r) => r.status).sort()
    expect(statuses).toEqual([200, 400, 400, 400, 400])
    const refused = await Promise.all(responses.filter((r) => r.status === 400).map((r) => r.json()))
    expect(refused.every((j) => j.code === 'invalid_promo_code' && j.error === 'That code has reached its limit.')).toBe(true)
    expect(promoEntries()).toHaveLength(1)
    expect(promoEntries()[0].payload).toMatchObject({ status: 'confirmed', promo_discount_cents: 3500 })
    expect(promo.redeemed_count).toBe(1)
  })

  it('one registration still gets its discount and is counted once', async () => {
    promo.max_redemptions = 10
    const res = await post(body(1))
    expect(res.status).toBe(200)
    expect(promoEntries()).toHaveLength(1)
    expect(promo.redeemed_count).toBe(1)
  })

  it('an entry that could not be saved gives its use back', async () => {
    registrationInsertError = { code: 'XX000', message: 'insert failed' }
    const res = await post(body(1))
    expect(res.status).toBe(500)
    expect(promo.redeemed_count).toBe(0)
  })

  it('a payment that could not be started removes the entry and gives the use back', async () => {
    createRacePayment.mockRejectedValueOnce(new Error('provider down'))
    const res = await post(body(1))
    expect(res.status).toBe(502)
    expect(promo.redeemed_count).toBe(0)
  })
})
