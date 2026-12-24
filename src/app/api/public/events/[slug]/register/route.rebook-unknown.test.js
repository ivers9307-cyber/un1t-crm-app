// The rebook rule deletes an earlier entry only when it is KNOWN to be dead
// (src/lib/event-rebook.js). Two ways of not knowing, and neither deletes:
//   • the entry's payment row could not be READ → 503, try again;
//   • the provider could not be reached (the refresh throws, or answers
//     nothing) → the row is trusted as it reads: a pending one is resumed.
// The staff walk-up asks the same function (src/lib/walk-up-entry.test.js).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb, eqOf } from '@/lib/event-waitlist.test-helpers'

const W1 = 'f0000000-0000-4000-8000-0000000000f1'
let db
let race
let waveRegs = []
let ownSolos = []
let teamReg = null
let payment = null
let paymentError = null
let placedError = null
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  getClientIp: vi.fn(() => '1.2.3.4'),
  rateLimitResponse: vi.fn(),
}))
vi.mock('@/lib/race-payments', () => ({
  createRacePayment: vi.fn(async () => ({ payment: { id: 'p1', status: 'pending' }, checkout: { free: false, token: 'tok', url: 'https://pay.test/x' } })),
  refreshRacePaymentFromProvider: vi.fn(async (_db, pay) => pay),
}))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn() }))
vi.mock('@/lib/race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => 'c1') }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForRaceRegistered: vi.fn() }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn() }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTags: vi.fn() }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.test' }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/member-validation', async (importOriginal) => ({
  ...(await importOriginal()),
  validateTeamRoster: vi.fn(async ({ members }) => members.map((m) => ({ name: m.name, email: m.email, is_member: false, member_contact_id: null, status: 'not_found' }))),
}))
vi.mock('@/lib/location-branding', () => ({ getLocationOrgBrandName: vi.fn(async () => 'UN1T') }))
vi.mock('@/lib/event-waitlist', () => ({
  claimWaitlistOnRegistration: vi.fn(async () => ({ claimed: false, reason: 'invalid_token' })),
  claimWaitlistByEmail: vi.fn(async () => ({ claimed: false, reason: 'not_on_list' })),
}))

const { POST } = await import('./route.js')
const { refreshRacePaymentFromProvider } = await import('@/lib/race-payments')

const NOW = '2026-10-24T12:00:00Z'
const RACE = { id: 'e1', location_id: 'L1', name: 'Hatch Relay', slug: 'hatch-nov07-0900', race_date: '2026-11-07', kind: 'race', capacity_mode: 'people',
  allowed_team_sizes: [1, 2, 4], find_team: { enabled: true }, entry_policy: null, registration_opens_at: null, registration_closes_at: null, active: true, status: 'published',
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 2000, members_only: false, payment_currency: 'EUR',
  create_in_glofox: false, host_id: null, waves: [{ id: W1, start_time: '09:00:00', capacity: 4, label: null }] }

const isHeadCount = (q) => q.table === 'race_registrations' && q.ops.some((o) => o[0] === 'select' && o[2]?.head)

function registerDb() {
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'teams') return q.action === 'insert' ? { data: { id: 't-new' }, error: null } : { data: { id: 't1', captain_contact_id: 'c1' }, error: null }
    if (q.table === 'race_payments') return { data: paymentError ? null : payment, error: paymentError }
    if (q.table === 'race_registrations') {
      if (q.action === 'insert') return { data: { id: 'reg-new', registered_at: NOW, wave_id: W1, contact_id: 'c1' }, error: null }
      if (isHeadCount(q)) return { data: null, count: placedError ? null : 0, error: placedError }
      if (q.action === 'select' && eqOf(q, 'looking_for_team') === true) return { data: ownSolos, error: null }
      if (q.action === 'select' && eqOf(q, 'team_id')) return { data: teamReg, error: null }
      if (q.action === 'select' && q.ops.some((o) => o[0] === 'in')) return { data: waveRegs, error: null }
      return { data: null, error: null }
    }
    return { data: null, error: null }
  })
}

const TEAM = { team_name: 'The Crushers', team_size: 2, wave_id: W1, captain_name: 'Ann Example', captain_email: 'ann@example.test', captain_phone: '0870000000', members: [{ name: 'Dan Walsh', email: null }] }
const SOLO = { find_team: true, wave_id: W1, captain_name: 'Sarah Byrne', captain_email: 'sarah@example.test', captain_phone: '0870000000' }
const post = (body) => POST(
  new Request('https://crm.test/api/public/events/hatch-nov07-0900/register', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'hatch-nov07-0900' }) },
)
const q = (table, action) => db.queries.filter((x) => x.table === table && x.action === action)

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  race = RACE
  waveRegs = []
  ownSolos = []
  teamReg = null
  payment = null
  paymentError = null
  placedError = null
  refreshRacePaymentFromProvider.mockImplementation(async (_db, pay) => pay)
  db = registerDb()
})


const LIVE = { id: 'old', status: 'pending_payment', active_payment_id: 'p0', registered_at: '2026-10-24T11:00:00Z', promo_code_id: null }
const writes = () => db.queries.filter((x) => x.action !== 'select' && x.table !== 'rate_limit_buckets')

describe('register route: an existing entry whose payment cannot be read', () => {
  it("a team's re-book answers 503 and deletes nothing", async () => {
    teamReg = LIVE
    paymentError = { message: 'connection reset' }
    const res = await post(TEAM)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, error: 'Could not check the existing entry. Please try again.' })
    expect(q('race_registrations', 'delete')).toHaveLength(0)
    expect(q('race_registrations', 'insert')).toHaveLength(0)
    expect(refreshRacePaymentFromProvider).not.toHaveBeenCalled()
  })

  it("a solo's re-book answers 503 and deletes nothing", async () => {
    ownSolos = [{ ...LIVE, team_id: 't-solo', team: { name: 'Sarah Byrne (looking for a team)' } }]
    paymentError = { message: 'connection reset' }
    const res = await post(SOLO)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, error: 'Could not check your existing entry. Please try again.' })
    expect(q('race_registrations', 'delete')).toHaveLength(0)
    expect(q('race_registrations', 'insert')).toHaveLength(0)
    expect(q('teams', 'delete')).toHaveLength(0)
  })

  it('a payment row that is simply not there (no read error) is still a stale entry: cleared and booked afresh, as before', async () => {
    teamReg = LIVE
    payment = null
    const res = await post(TEAM)
    expect(res.status).toBe(200)
    expect(q('race_registrations', 'delete')).toHaveLength(1)
    expect(q('race_registrations', 'insert')).toHaveLength(1)
  })
})

describe('register route: a provider that cannot be reached', () => {
  for (const [how, impl] of [['throws', async () => { throw new Error('provider timeout') }], ['answers nothing', async () => null]]) {
    it(`the refresh ${how}: the pending entry is resumed, never deleted (team)`, async () => {
      teamReg = LIVE
      payment = { id: 'p0', status: 'pending', payment_provider: 'revolut', payment_provider_ref: 'ref-0' }
      refreshRacePaymentFromProvider.mockImplementation(impl)
      const res = await post(TEAM)
      expect(res.status).toBe(200)
      expect((await res.json()).data).toMatchObject({ registration_id: 'old', payment: { id: 'p0', resumed: true } })
      expect(refreshRacePaymentFromProvider).toHaveBeenCalledTimes(1)
      expect(writes().filter((x) => x.table === 'race_registrations')).toHaveLength(0)
    })

    it(`the refresh ${how}: the pending entry is resumed, never deleted (solo)`, async () => {
      ownSolos = [{ ...LIVE, team_id: 't-solo', team: { name: 'Sarah Byrne (looking for a team)' } }]
      payment = { id: 'p0', status: 'pending', payment_provider: 'revolut', payment_provider_ref: 'ref-0' }
      refreshRacePaymentFromProvider.mockImplementation(impl)
      const res = await post(SOLO)
      expect(res.status).toBe(200)
      expect((await res.json()).data).toMatchObject({ registration_id: 'old', payment: { id: 'p0', resumed: true } })
      expect(writes().filter((x) => x.table === 'race_registrations')).toHaveLength(0)
    })
  }
})

describe('register route: the placed-solos guard is the shared one', () => {
  it('an unreadable count still refuses with the route\'s own words, and deletes nothing', async () => {
    teamReg = LIVE
    payment = { id: 'p0', status: 'abandoned' }
    placedError = { message: 'boom' }
    const res = await post(TEAM)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Could not check the existing entry. Please try again.' })
    expect(q('race_registrations', 'delete')).toHaveLength(0)
  })
})
