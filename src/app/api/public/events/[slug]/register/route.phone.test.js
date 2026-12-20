// EVENTFORM.1 — the register route requires a phone only when the event does
// (race_events.phone_required, mig 920). An entry with no phone is made with a
// null phone everywhere one is stored; a phone that is given is validated and
// passed on exactly as before.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

const W1 = 'f0000000-0000-4000-8000-0000000000f1'
let db
let race
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), getClientIp: vi.fn(() => '1.2.3.4'), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/race-payments', () => ({
  createRacePayment: vi.fn(async ({ pricing }) => ({ payment: { id: 'p1', status: 'pending', amount_cents: pricing.total_cents }, checkout: { free: false, token: 'tok', url: 'https://pay.test/x' } })),
  refreshRacePaymentFromProvider: vi.fn(),
}))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => 'c1') }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn() }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn() }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTags: vi.fn() }))
vi.mock('@/lib/contact-ip-log', () => ({ recordContactIp: vi.fn(), requestAddress: () => ({}) }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.test' }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({ getLocationOrgBrandName: vi.fn(async () => 'Example Studios') }))
vi.mock('@/lib/event-waitlist', () => ({
  claimWaitlistOnRegistration: vi.fn(async () => ({ claimed: false, reason: 'invalid_token' })),
  claimWaitlistByEmail: vi.fn(async () => ({ claimed: false, reason: 'not_on_list' })),
}))

const { createRacePayment } = await import('@/lib/race-payments')
const { findOrCreateRaceContact } = await import('@/lib/race-contact-linking')
const { POST } = await import('./route.js')

const RACE = {
  id: 'e1', location_id: 'L1', name: 'Mobility', slug: 'mob', race_date: '2099-12-05', kind: 'workshop', capacity_mode: 'people',
  allowed_team_sizes: [1, 2], find_team: null, registration_opens_at: null, registration_closes_at: null, active: true, status: 'published',
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 3500, members_only: false, payment_currency: 'EUR',
  create_in_glofox: false, host_id: null, entry_policy: null, pricing_tiers: null,
  waves: [{ id: W1, start_time: '10:00:00', capacity: null, label: null }],
}

function registerDb() {
  let n = 0
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'teams') {
      if (q.action === 'insert') return { data: { id: `t-${++n}` }, error: null }
      return { data: null, error: null }
    }
    if (q.table === 'race_registrations') {
      if (q.action === 'insert') return { data: { id: `reg-${++n}`, registered_at: '2026-11-15T12:00:00Z', wave_id: W1, contact_id: 'c1' }, error: null }
      if (q.ops.some((o) => o[0] === 'select' && o[2]?.head)) return { data: null, count: 0, error: null }
      return { data: [], error: null }
    }
    return { data: null, error: null }
  })
}
const body = (extra = {}) => ({ team_name: 'Team A', team_size: 1, wave_id: W1, captain_name: 'Runner One', captain_email: 'runner1@example.test', members: [], ...extra })
const post = (b) => POST(
  new Request('https://crm.test/api/public/events/mob/register', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'mob' }) },
)
const writes = () => db.queries.filter((q) => q.action !== 'select')

beforeEach(() => {
  vi.clearAllMocks()
  race = { ...RACE }
  db = registerDb()
})

describe('register: the event reads the phone setting by name', () => {
  it('selects phone_required with the event', async () => {
    race.phone_required = false
    await post(body())
    const read = db.queries.find((q) => q.table === 'race_events')
    expect(read.ops.find((o) => o[0] === 'select')[1]).toMatch(/\bphone_required\b/)
  })
})

describe('register: an event that requires a phone', () => {
  for (const [label, setting] of [['phone_required true', { phone_required: true }], ['a row read without the column', {}]]) {
    it(`${label}: no phone is refused before anything is written`, async () => {
      Object.assign(race, setting)
      for (const extra of [{}, { captain_phone: '' }, { captain_phone: '   ' }, { captain_phone: null }]) {
        db = registerDb()
        const res = await post(body(extra))
        expect(res.status).toBe(400)
        const json = await res.json()
        expect(json).toMatchObject({ success: false, code: 'invalid_phone', error: 'Phone number is required' })
        expect(json.issues).toEqual([{ path: 'captain_phone', message: 'Phone number is required' }])
        expect(writes()).toEqual([])
        expect(findOrCreateRaceContact).not.toHaveBeenCalled()
      }
    })
  }

  it('a phone that is given goes to the contact and the payment, trimmed, as before', async () => {
    race.phone_required = true
    const res = await post(body({ captain_phone: ' 087 000 0000 ' }))
    expect(res.status).toBe(200)
    expect(findOrCreateRaceContact.mock.calls[0][0]).toMatchObject({ email: 'runner1@example.test', phone: '087 000 0000' })
    expect(createRacePayment.mock.calls[0][0].captain).toEqual({ name: 'Runner One', email: 'runner1@example.test', phone: '087 000 0000' })
  })
})

describe('register: an event where the phone is optional', () => {
  beforeEach(() => { race.phone_required = false })

  it('books with no phone: the contact and the payment carry null', async () => {
    for (const extra of [{}, { captain_phone: '' }, { captain_phone: null }]) {
      vi.clearAllMocks()
      db = registerDb()
      const res = await post(body(extra))
      expect(res.status).toBe(200)
      expect((await res.json()).success).toBe(true)
      expect(findOrCreateRaceContact.mock.calls[0][0]).toMatchObject({ email: 'runner1@example.test', phone: null })
      expect(createRacePayment.mock.calls[0][0].captain.phone).toBeNull()
      expect(db.queries.filter((q) => q.table === 'race_registrations' && q.action === 'insert')).toHaveLength(1)
    }
  })

  it('a phone that is given is still validated', async () => {
    const res = await post(body({ captain_phone: '12345' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'invalid_phone', error: 'Enter a valid phone number' })
    expect(writes()).toEqual([])
  })

  it('a phone that is given is kept', async () => {
    const res = await post(body({ captain_phone: '0870000000' }))
    expect(res.status).toBe(200)
    expect(findOrCreateRaceContact.mock.calls[0][0].phone).toBe('0870000000')
    expect(createRacePayment.mock.calls[0][0].captain.phone).toBe('0870000000')
  })

  it('a lead-gen form with no phone makes its contact with a null phone', async () => {
    Object.assign(race, { kind: 'lead_gen', waves: [] })
    const res = await post({ captain_name: 'Lead One', captain_email: 'lead1@example.test' })
    expect(res.status).toBe(200)
    expect(findOrCreateRaceContact.mock.calls[0][0]).toMatchObject({ email: 'lead1@example.test', phone: null })
  })
})
