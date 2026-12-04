// HIREFEE.1 — POST /api/hosts/[id]/hire-fees/[feeId]/waive: staff waive a
// fee that is not being charged and not paid, with a reason. Stripe is asked
// first: a payment that succeeded means the fee is paid (never waived), one
// processing refuses, and every open payment is cancelled before the
// status-guarded write.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeBillingDb, feeOf, jsonPost, HOST, FEE, FEE2 } from '@/lib/host-billing.test-helpers'
import { staffUser, feeParams, OTHER_ORG, STAFF_USER_ID } from '@/lib/host-hire-fee-staff.test-helpers'

let db
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({
  findFeePaymentIntents: vi.fn(),
  cancelPaymentIntent: vi.fn(),
  chargeSavedCard: vi.fn(),
}))
vi.mock('@/lib/host-hire-fee-notify', () => ({ notifyHireFeeCharged: vi.fn(async () => ({ sent: true })), notifyHireFeeOutstanding: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const stripe = await import('@/lib/host-hire-stripe')
const { POST } = await import('./route.js')
const waive = (body = { reason: 'Agreed with the host' }, feeId = FEE, hostId = HOST) =>
  POST(jsonPost(`/api/hosts/${hostId}/hire-fees/${feeId}/waive`, body), feeParams(feeId, hostId))

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(staffUser('manager'))
  db = makeBillingDb()
  stripe.findFeePaymentIntents.mockResolvedValue([])
  stripe.cancelPaymentIntent.mockResolvedValue(true)
})

describe('POST /api/hosts/[id]/hire-fees/[feeId]/waive', () => {
  it('403 for staff', async () => {
    getCurrentUser.mockResolvedValue(staffUser('staff'))
    expect((await waive()).status).toBe(403)
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('400 without a reason; nothing written', async () => {
    for (const body of [{}, { reason: '   ' }]) {
      expect((await waive(body)).status).toBe(400)
    }
    expect(feeOf(db).status).toBe('outstanding')
  })

  it("404 for another organisation's host, another host's fee, an unknown or a malformed fee id", async () => {
    getCurrentUser.mockResolvedValue(staffUser('owner', OTHER_ORG))
    expect((await waive()).status).toBe(404)
    getCurrentUser.mockResolvedValue(staffUser('owner'))
    for (const id of [FEE2, '00000000-0000-4000-8000-0000000000ff', 'not-a-uuid']) {
      expect((await waive(undefined, id)).status).toBe(404)
    }
    expect(feeOf(db, FEE2).status).toBe('outstanding')
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
  })

  it.each(['pending', 'retry_scheduled', 'outstanding'])('waives a %s fee, recording who, when and why', async (status) => {
    feeOf(db).status = status
    const res = await waive({ reason: '  Agreed with the host  ' })
    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
    expect(feeOf(db)).toMatchObject({ status: 'waived', waived_by: STAFF_USER_ID, waive_reason: 'Agreed with the host', next_attempt_at: null })
    expect(Date.parse(feeOf(db).waived_at)).toBeGreaterThan(0)
    expect(stripe.findFeePaymentIntents).toHaveBeenCalledWith('cus_1', FEE)
  })

  it.each(['charging', 'charged', 'waived', 'refunded', 'skipped'])('409 for a %s fee; Stripe not asked, nothing written', async (status) => {
    feeOf(db).status = status
    expect((await waive()).status).toBe(409)
    expect(feeOf(db).status).toBe(status)
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
  })

  it('a succeeded payment at Stripe: never waived; an outstanding fee is settled as paid, 409 already_paid', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paid', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    const res = await waive()
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ success: false, code: 'already_paid' })
    expect(feeOf(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid', stripe_payment_intent_id: 'pi_paid' })
    expect(feeOf(db).waived_at ?? null).toBeNull()
  })

  it('a succeeded payment on a pending fee: 409 already_paid, the row left for the charge run', async () => {
    feeOf(db).status = 'pending'
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paid', status: 'succeeded', amount: 15000, metadata: {} }])
    const res = await waive()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('already_paid')
    expect(feeOf(db).status).toBe('pending')
  })

  it('409 while a payment is processing; nothing cancelled or written', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_proc', status: 'processing', amount: 15000, metadata: {} }])
    expect((await waive()).status).toBe(409)
    expect(stripe.cancelPaymentIntent).not.toHaveBeenCalled()
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('cancels every open payment for the fee before waiving', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([
      { id: 'pi_a', status: 'requires_payment_method', amount: 15000, metadata: {} },
      { id: 'pi_b', status: 'requires_confirmation', amount: 15000, metadata: {} },
      { id: 'pi_c', status: 'requires_action', amount: 15000, metadata: {} },
      { id: 'pi_x', status: 'canceled', amount: 15000, metadata: {} },
    ])
    expect((await waive()).status).toBe(200)
    expect(stripe.cancelPaymentIntent.mock.calls.map((c) => c[0])).toEqual(['pi_a', 'pi_b', 'pi_c'])
    expect(feeOf(db).status).toBe('waived')
  })

  it('a cancel that fails: 409 and nothing waived', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_a', status: 'requires_action', amount: 15000, metadata: {} }])
    stripe.cancelPaymentIntent.mockResolvedValue(false)
    expect((await waive()).status).toBe(409)
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('a host with no Stripe customer: Stripe is not asked, the fee is waived', async () => {
    db.tables.event_hosts[0].stripe_customer_id = null
    expect((await waive()).status).toBe(200)
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
    expect(feeOf(db).status).toBe('waived')
  })

  it('409 when the row changed after it was read (zero rows written)', async () => {
    stripe.findFeePaymentIntents.mockImplementation(async () => {
      feeOf(db).status = 'charging' // the charge run claimed it meanwhile
      return []
    })
    expect((await waive()).status).toBe(409)
    expect(feeOf(db).status).toBe('charging')
  })

  it('409 when a Pay now recorded a new payment after the Stripe list (the intent id changed)', async () => {
    stripe.findFeePaymentIntents.mockImplementation(async () => {
      feeOf(db).stripe_payment_intent_id = 'pi_pay_now' // the host's Pay now, between list and write
      return []
    })
    const res = await waive()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/try again/i)
    expect(feeOf(db)).toMatchObject({ status: 'outstanding', stripe_payment_intent_id: 'pi_pay_now' })
  })

  it('409 when a Pay now recorded the first payment on a fee that had none', async () => {
    feeOf(db).stripe_payment_intent_id = null
    stripe.findFeePaymentIntents.mockImplementation(async () => {
      feeOf(db).stripe_payment_intent_id = 'pi_pay_now'
      return []
    })
    expect((await waive()).status).toBe(409)
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('waives a fee with no payment recorded when nothing changed', async () => {
    feeOf(db).stripe_payment_intent_id = null
    expect((await waive()).status).toBe(200)
    expect(feeOf(db).status).toBe('waived')
  })
})
