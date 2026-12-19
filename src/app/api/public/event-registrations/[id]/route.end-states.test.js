// The confirmed page's end states: the read says when an unpaid entry has
// lapsed (the entry page's rule) and hands back the entry's open checkout id
// only while it can still be paid. No contact detail and no policy object
// ever leaves.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fakeDb, eqOf } from '@/lib/event-waitlist.test-helpers'

let db
let row
let payment
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), getClientIp: vi.fn(() => '1.2.3.4'), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://gym-a.example.test') }))

const { GET } = await import('./route.js')

const R1 = '80000000-0000-4000-8000-000000000001'
const P1 = '90000000-0000-4000-8000-000000000001'
const NOW = Date.parse('2026-11-15T12:00:00Z')
const HOUR = 3_600_000
const ROW = {
  id: R1, status: 'pending_payment', registered_at: new Date(NOW - HOUR).toISOString(), team_composition: 'all_non_members', active_payment_id: P1,
  race: { id: 'e1', name: 'Mobility', slug: 'mob', kind: 'workshop', race_date: '2026-12-18', location_id: 'L1', venue_name: null, venue_address: '1 Example St', duration_minutes: null,
    entry_policy: { unpaid_hold_hours: 24, lapsed_message: 'Your hold on {{event_name}} ended after {{hours}} hours.' },
    locations: { name: 'Gym A', address: '1 Example St', timezone: 'Europe/Dublin', is_host_anchor: false } },
  wave: { id: 'w1', start_time: '10:00:00', label: null },
  teams: { id: 't1', name: 'Pat', size: 1, team_members: [{ id: 'm1', name: 'Pat', role: 'captain', is_member: false }] },
}
const get = async () => (await GET(new Request(`https://gym-a.example.test/api/public/event-registrations/${R1}`), { params: Promise.resolve({ id: R1 }) })).json()
const paymentReads = () => db.queries.filter((q) => q.table === 'race_payments')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-secret'
  row = ROW
  payment = { data: { id: P1, status: 'pending', kind: 'entry' }, error: null }
  db = fakeDb((q) => {
    if (q.table === 'race_registrations') return { data: row, error: null }
    if (q.table === 'race_payments') return payment
    return { data: null, error: null }
  })
})
afterEach(() => { vi.useRealTimers() })

describe('GET /api/public/event-registrations/[id] — end states', () => {
  it('an unpaid entry inside its hold carries its open checkout id, and is not lapsed', async () => {
    const body = await get()
    expect(body.data).toEqual(expect.objectContaining({ status: 'pending_payment', lapsed: false, lapsed_message: null, payment_id: P1 }))
    expect(eqOf(paymentReads()[0], 'id')).toBe(P1)
  })

  it.each(['failed', 'abandoned', 'completed', 'refunded'])('a %s active payment is not offered as a pay link', async (status) => {
    payment = { data: { id: P1, status, kind: 'entry' }, error: null }
    expect((await get()).data.payment_id).toBeNull()
  })

  it('a price-difference payment is never offered from this page', async () => {
    payment = { data: { id: P1, status: 'pending', kind: 'move_gap' }, error: null }
    expect((await get()).data.payment_id).toBeNull()
  })

  it('an unreadable or missing payment answers no pay link, and the read still succeeds', async () => {
    payment = { data: null, error: { message: 'boom' } }
    const failed = await get()
    expect(failed.success).toBe(true)
    expect(failed.data.payment_id).toBeNull()
    payment = { data: null, error: null }
    expect((await get()).data.payment_id).toBeNull()
  })

  it('an unpaid entry past the hold is lapsed, with the operator\'s sentence, and no pay link (it is never resumed)', async () => {
    row = { ...ROW, registered_at: new Date(NOW - 25 * HOUR).toISOString() }
    const body = await get()
    expect(body.data).toEqual(expect.objectContaining({ lapsed: true, lapsed_message: 'Your hold on Mobility ended after 24 hours.', payment_id: null }))
    expect(paymentReads()).toHaveLength(0)
  })

  it.each(['confirmed', 'cancelled', 'placed'])('a %s entry is neither lapsed nor payable, and no payment is read', async (status) => {
    row = { ...ROW, status, registered_at: new Date(NOW - 500 * HOUR).toISOString() }
    const body = await get()
    expect(body.data).toEqual(expect.objectContaining({ status, lapsed: false, lapsed_message: null, payment_id: null }))
    expect(paymentReads()).toHaveLength(0)
  })

  it('an entry with no active payment has no pay link', async () => {
    row = { ...ROW, active_payment_id: null }
    expect((await get()).data.payment_id).toBeNull()
    expect(paymentReads()).toHaveLength(0)
  })

  it('the policy object and the payment row never leave', async () => {
    const text = JSON.stringify(await get())
    expect(text).not.toMatch(/entry_policy|unpaid_hold_hours|active_payment_id|checkout_token/)
  })
})
