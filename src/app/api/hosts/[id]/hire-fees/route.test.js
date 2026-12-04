// HIREFEE.1 — GET /api/hosts/[id]/hire-fees: a host's venue hire fees for
// staff. Manager+, the host read in the caller's organisation (another
// organisation's host is 404), named columns only: no Stripe customer or
// card id, and a next-retry time only on a retry_scheduled row.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeBillingDb, feeRow, HOST, HOST2, FEE, FEE_OLD, FEE2, EV_OLD, eventRow } from '@/lib/host-billing.test-helpers'
import { staffUser, hostParams, OTHER_ORG } from '@/lib/host-hire-fee-staff.test-helpers'

let db
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))

const { getCurrentUser } = await import('@/lib/auth')
const { resetLocationZoneCache } = await import('@/lib/location-time')
const { GET } = await import('./route.js')
const list = (hostId = HOST) => GET(new Request(`http://localhost/api/hosts/${hostId}/hire-fees`), hostParams(hostId))

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(staffUser('manager'))
  db = makeBillingDb({
    events: [eventRow(), eventRow({ id: EV_OLD, name: 'Autumn Open', race_date: '2026-11-28' })],
    fees: [
      feeRow(),
      feeRow({ id: FEE_OLD, race_event_id: EV_OLD, status: 'retry_scheduled', attempts: 1, charge_due_at: '2026-11-26T09:00:00.000Z', next_attempt_at: '2026-11-26T10:00:00.000Z' }),
      feeRow({ id: FEE2, host_id: HOST2 }),
    ],
  })
})

describe('GET /api/hosts/[id]/hire-fees', () => {
  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await list()).status).toBe(401)
  })

  it.each(['staff', 'head_coach'])('403 for %s', async (role) => {
    getCurrentUser.mockResolvedValue(staffUser(role))
    expect((await list()).status).toBe(403)
  })

  it("404 for another organisation's host", async () => {
    getCurrentUser.mockResolvedValue(staffUser('owner', OTHER_ORG))
    const res = await list()
    expect(res.status).toBe(404)
    expect((await res.json()).success).toBe(false)
  })

  it("lists only this host's fees, newest first, with no Stripe ids beyond the payment's", async () => {
    const res = await list()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.fees.map((f) => f.id)).toEqual([FEE, FEE_OLD])
    const [first, second] = body.data.fees
    expect(first).toMatchObject({
      id: FEE, event_name: 'Winter Throwdown', race_date: '2026-12-12', amount_cents: 15000, currency: 'EUR',
      status: 'outstanding', state_label: 'Could not be taken', failure_message: 'declined', refunded_amount_cents: 0,
      next_retry_at: null, can_waive: true, can_retry: true, refundable_cents: 0,
    })
    expect(second).toMatchObject({ status: 'retry_scheduled', next_retry_at: '2026-11-26T10:00:00.000Z' })
    const text = JSON.stringify(body)
    expect(text).not.toContain('cus_')
    expect(text).not.toContain('pm_')
    expect(text).not.toContain('payment_method_id')
  })

  it('a charged fee offers a refund of what is left, and neither waive nor retry', async () => {
    Object.assign(db.tables.host_hire_fees[0], { status: 'charged', stripe_payment_intent_id: 'pi_paid', refunded_amount_cents: 5000 })
    const body = await (await list()).json()
    expect(body.data.fees[0]).toMatchObject({ can_waive: false, can_retry: false, refundable_cents: 10000 })
    expect(body.data.fees[1]).toMatchObject({ can_waive: true, can_retry: false, refundable_cents: 0 })
    // The payment intent id stays on the server (refundable_cents reads the raw row).
    expect('stripe_payment_intent_id' in body.data.fees[0]).toBe(false)
    expect(JSON.stringify(body)).not.toContain('pi_')
  })

  it('shows staff the refund reason of a refunded or part-refunded fee', async () => {
    Object.assign(db.tables.host_hire_fees[0], { status: 'charged', stripe_payment_intent_id: 'pi_paid', refunded_amount_cents: 5000, refund_reason: 'Event moved' })
    const body = await (await list()).json()
    expect(body.data.fees[0]).toMatchObject({ refunded_amount_cents: 5000, refund_reason: 'Event moved' })
    expect(body.data.fees[1].refund_reason).toBeNull()
  })

  it("a charging row's lease is never shown as a retry time", async () => {
    db.tables.host_hire_fees[0].status = 'charging'
    db.tables.host_hire_fees[0].next_attempt_at = '2026-12-10T09:00:00.000Z'
    const body = await (await list()).json()
    expect(body.data.fees[0]).toMatchObject({ status: 'charging', next_retry_at: null })
  })

  // HIREFEE.2 — staff see times in the venue studio's clock: each fee carries
  // its studio's zone, or null when it has no studio (the screen then keeps
  // the browser's clock).
  it("carries the venue studio's zone on each fee, and null for a fee with no studio", async () => {
    resetLocationZoneCache()
    db.tables.locations[0].timezone = 'Asia/Tokyo'
    db.tables.host_hire_fees[1].venue_location_id = null
    const body = await (await list()).json()
    expect(body.data.fees[0].zone).toBe('Asia/Tokyo')
    expect(body.data.fees[1].zone).toBeNull()
    resetLocationZoneCache()
  })
})
