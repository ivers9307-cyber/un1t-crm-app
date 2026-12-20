// EVENTSEQ.1 — the register route, for an entry that is not confirmed yet:
//   • a PAID entry starts no race_registered follow-up at registration (its
//     payment starts it, in markRacePaymentStatus); a free entry still does;
//   • an unpaid entry a rebook clears gives its promo use back AFTER its row is
//     deleted, from the row the delete returned (paid check first); a delete
//     that fails leaves the entry and its use untouched.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb, eqOf } from '@/lib/event-waitlist.test-helpers'

const W1 = 'f0000000-0000-4000-8000-0000000000f1'
let db
let race
let ownSolos = []
let teamReg = null
let payment = null
let deleteError = null
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  getClientIp: vi.fn(() => '1.2.3.4'),
  rateLimitResponse: vi.fn(),
}))
vi.mock('@/lib/race-payments', () => ({
  createRacePayment: vi.fn(async ({ pricing }) => ({ payment: { id: 'p1', status: pricing.total_cents === 0 ? 'completed' : 'pending' }, checkout: { free: pricing.total_cents === 0, token: 'tok', url: 'https://pay.test/x' } })),
  refreshRacePaymentFromProvider: vi.fn(async (_db, pay) => pay),
}))
vi.mock('@/lib/promo-codes', async (importOriginal) => ({
  ...(await importOriginal()),
  entryEverPaid: vi.fn(async () => ({ ok: true, paid: false })),
  releasePromoForDeletedEntry: vi.fn(async () => ({ ok: true, released: true })),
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
const { triggerSequencesForRaceRegistered } = await import('@/lib/sequences')
const { entryEverPaid, releasePromoForDeletedEntry } = await import('@/lib/promo-codes')
const { createRacePayment } = await import('@/lib/race-payments')

const NOW = '2026-10-24T12:00:00Z'
const RACE = { id: 'e1', location_id: 'L1', name: 'Hatch Relay', slug: 'hatch-nov07-0900', race_date: '2026-11-07', kind: 'race', capacity_mode: 'people',
  allowed_team_sizes: [1, 2, 4], find_team: { enabled: true }, entry_policy: null, registration_opens_at: null, registration_closes_at: null, active: true, status: 'published',
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 2000, members_only: false, payment_currency: 'EUR',
  create_in_glofox: false, host_id: null, waves: [{ id: W1, start_time: '09:00:00', capacity: 40, label: null }] }

const isHeadCount = (q) => q.table === 'race_registrations' && q.ops.some((o) => o[0] === 'select' && o[2]?.head)

function registerDb() {
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'teams') return q.action === 'insert' ? { data: { id: 't-new' }, error: null } : { data: { id: 't1', captain_contact_id: 'c1' }, error: null }
    if (q.table === 'race_payments') return { data: payment, error: null }
    if (q.table === 'race_registrations') {
      if (q.action === 'insert') return { data: { id: 'reg-new', registered_at: NOW, wave_id: W1, contact_id: 'c1' }, error: null }
      // A delete answers the row it removed (the route asks for id + promo_code_id).
      if (q.action === 'delete') return deleteError ? { data: null, error: deleteError } : { data: [{ id: eqOf(q, 'id'), promo_code_id: 'pc1' }], error: null }
      if (isHeadCount(q)) return { data: null, count: 0, error: null }
      if (q.action === 'select' && eqOf(q, 'looking_for_team') === true) return { data: ownSolos, error: null }
      if (q.action === 'select' && eqOf(q, 'team_id')) return { data: teamReg, error: null }
      if (q.action === 'select' && q.ops.some((o) => o[0] === 'in')) return { data: [], error: null }
      return { data: null, error: null }
    }
    return { data: null, error: null }
  })
}

const TEAM = { team_name: 'The Crushers', team_size: 2, wave_id: W1, captain_name: 'Ann Example', captain_email: 'ann@example.test', captain_phone: '0870000000', members: [{ name: 'Dan Example', email: null }] }
const SOLO = { find_team: true, wave_id: W1, captain_name: 'Sam Example', captain_email: 'sam@example.test', captain_phone: '0870000000' }
const post = (body) => POST(
  new Request('https://crm.test/api/public/events/hatch-nov07-0900/register', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'hatch-nov07-0900' }) },
)
const inserted = () => db.queries.filter((x) => x.table === 'race_registrations' && x.action === 'insert')

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  race = RACE
  ownSolos = []
  teamReg = null
  payment = null
  deleteError = null
  db = registerDb()
})

describe('register route: the race_registered follow-up waits for a confirmed entry', () => {
  it('a paid entry starts nothing at registration: it is still pending_payment', async () => {
    const res = await post(TEAM)
    expect(res.status).toBe(200)
    expect(inserted()[0].payload.status).toBe('pending_payment')
    expect(createRacePayment).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })

  it('a free entry is confirmed at once and starts it once, as before', async () => {
    race = { ...RACE, non_member_fee_cents: 0 }
    const res = await post(TEAM)
    expect(res.status).toBe(200)
    expect(inserted()[0].payload.status).toBe('confirmed')
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledTimes(1)
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledWith('reg-new')
  })

  it('a free entry whose payment row could not be written starts nothing (the entry is rolled back)', async () => {
    race = { ...RACE, non_member_fee_cents: 0 }
    createRacePayment.mockRejectedValueOnce(new Error('insert failed'))
    const res = await post(TEAM)
    expect(res.status).toBe(502)
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })
})

describe('register route: an unpaid entry cleared by a rebook gives its promo use back', () => {
  const OLD = { id: 'old', status: 'pending_payment', active_payment_id: 'p0', registered_at: '2026-10-20T11:00:00Z', promo_code_id: 'pc1' }
  const dels = () => db.queries.filter((x) => x.table === 'race_registrations' && x.action === 'delete')

  it("a captain's lapsed pending entry: paid check, then the delete, then the use of the row the delete returned", async () => {
    teamReg = OLD
    payment = { id: 'p0', status: 'pending' }
    const res = await post(TEAM)
    expect(res.status).toBe(200)
    expect(entryEverPaid.mock.calls.map((c) => c[1])).toEqual(['old'])
    expect(dels()).toHaveLength(1)
    expect(dels()[0].ops.find((o) => o[0] === 'select')[1]).toContain('promo_code_id')
    expect(releasePromoForDeletedEntry).toHaveBeenCalledTimes(1)
    const [, deleted, opts] = releasePromoForDeletedEntry.mock.calls[0]
    expect(deleted).toEqual({ id: 'old', promo_code_id: 'pc1' })
    expect(opts).toEqual({ statusBefore: 'pending_payment', paid: { ok: true, paid: false } })
    expect(entryEverPaid.mock.invocationCallOrder[0]).toBeLessThan(releasePromoForDeletedEntry.mock.invocationCallOrder[0])
  })

  it('a delete that fails leaves the entry and its use untouched', async () => {
    teamReg = OLD
    payment = { id: 'p0', status: 'pending' }
    deleteError = { message: 'boom' }
    expect((await post(TEAM)).status).toBe(500)
    expect(releasePromoForDeletedEntry).not.toHaveBeenCalled()
  })

  it('an entry whose checkout died (abandoned payment) is released the same way', async () => {
    teamReg = { ...OLD, registered_at: '2026-10-24T11:00:00Z' }
    payment = { id: 'p0', status: 'abandoned' }
    expect((await post(TEAM)).status).toBe(200)
    expect(releasePromoForDeletedEntry.mock.calls.map((c) => c[1].id)).toEqual(['old'])
  })

  it('a stale entry with no code is cleared with no paid check', async () => {
    teamReg = { ...OLD, promo_code_id: null }
    payment = { id: 'p0', status: 'pending' }
    expect((await post(TEAM)).status).toBe(200)
    expect(entryEverPaid).not.toHaveBeenCalled()
  })

  it('a live checkout is resumed: nothing is released, nothing deleted', async () => {
    teamReg = { ...OLD, registered_at: '2026-10-24T11:00:00Z' }
    payment = { id: 'p0', status: 'pending' }
    const json = await (await post(TEAM)).json()
    expect(json.data.payment).toMatchObject({ id: 'p0', resumed: true })
    expect(releasePromoForDeletedEntry).not.toHaveBeenCalled()
    expect(dels()).toHaveLength(0)
  })

  it("a solo's own stale pending entry is released from the row its delete returned", async () => {
    ownSolos = [{ id: 'solo-old', status: 'pending_payment', active_payment_id: 'p0', registered_at: '2026-10-20T11:00:00Z', promo_code_id: 'pc1', team_id: 't-old', team: { name: 'Sam Example (looking for a team)' } }]
    payment = { id: 'p0', status: 'pending' }
    const res = await post(SOLO)
    expect(res.status).toBe(200)
    expect(releasePromoForDeletedEntry.mock.calls.map((c) => c[1])).toEqual([{ id: 'solo-old', promo_code_id: 'pc1' }])
  })

  it("a solo's delete that fails gives nothing back", async () => {
    ownSolos = [{ id: 'solo-old', status: 'pending_payment', active_payment_id: 'p0', registered_at: '2026-10-20T11:00:00Z', promo_code_id: 'pc1', team_id: 't-old', team: { name: 'Sam Example (looking for a team)' } }]
    payment = { id: 'p0', status: 'pending' }
    deleteError = { message: 'boom' }
    expect((await post(SOLO)).status).toBe(500)
    expect(releasePromoForDeletedEntry).not.toHaveBeenCalled()
  })

  it('a release that throws never stops the rebook', async () => {
    releasePromoForDeletedEntry.mockRejectedValueOnce(new Error('boom'))
    teamReg = OLD
    payment = { id: 'p0', status: 'pending' }
    expect((await post(TEAM)).status).toBe(200)
  })
})
