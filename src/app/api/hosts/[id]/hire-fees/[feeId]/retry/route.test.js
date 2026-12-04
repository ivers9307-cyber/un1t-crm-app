// HIREFEE.1 — POST /api/hosts/[id]/hire-fees/[feeId]/retry: staff "Retry
// now" on an OUTSTANDING fee. One attempt through the charge run's own
// claimFee + chargeOneFee(…, { manual: true }), on the row's frozen amount;
// every outcome comes back as a plain result the page can show, never a 500.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeBillingDb, feeOf, HOST, FEE, FEE2 } from '@/lib/host-billing.test-helpers'
import { staffUser, feeParams, OTHER_ORG } from '@/lib/host-hire-fee-staff.test-helpers'

let db
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({
  findFeePaymentIntents: vi.fn(),
  cancelPaymentIntent: vi.fn(),
  chargeSavedCard: vi.fn(),
}))
vi.mock('@/lib/host-hire-fee-notify', () => ({ notifyHireFeeCharged: vi.fn(async () => ({ sent: true })), notifyHireFeeOutstanding: vi.fn(async () => ({ sent: true })) }))

const { getCurrentUser } = await import('@/lib/auth')
const stripe = await import('@/lib/host-hire-stripe')
const { POST } = await import('./route.js')
const retry = (feeId = FEE, hostId = HOST) => POST(
  new Request(`http://localhost/api/hosts/${hostId}/hire-fees/${feeId}/retry`, { method: 'POST' }),
  feeParams(feeId, hostId),
)

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(staffUser('manager'))
  db = makeBillingDb()
  stripe.findFeePaymentIntents.mockResolvedValue([])
  stripe.cancelPaymentIntent.mockResolvedValue(true)
  stripe.chargeSavedCard.mockResolvedValue({ kind: 'succeeded', paymentIntentId: 'pi_ok' })
})

describe('POST /api/hosts/[id]/hire-fees/[feeId]/retry', () => {
  it('403 for staff; nothing at Stripe', async () => {
    getCurrentUser.mockResolvedValue(staffUser('staff'))
    expect((await retry()).status).toBe(403)
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
  })

  it("404 for another organisation's host, another host's fee, an unknown or a malformed fee id", async () => {
    getCurrentUser.mockResolvedValue(staffUser('owner', OTHER_ORG))
    expect((await retry()).status).toBe(404)
    getCurrentUser.mockResolvedValue(staffUser('owner'))
    for (const id of [FEE2, '00000000-0000-4000-8000-0000000000ff', 'not-a-uuid']) {
      expect((await retry(id)).status).toBe(404)
    }
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
    expect(feeOf(db, FEE2).status).toBe('outstanding')
  })

  it.each(['pending', 'charging', 'retry_scheduled', 'charged', 'waived', 'refunded', 'skipped'])('409 for a %s fee; no charge', async (status) => {
    feeOf(db).status = status
    const res = await retry()
    expect(res.status).toBe(409)
    expect((await res.json()).success).toBe(false)
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
    expect(feeOf(db).status).toBe(status)
  })

  it('charged: one attempt for the frozen amount, the row charged', async () => {
    feeOf(db).amount_cents = 12345
    const res = await retry()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { result: 'charged' } })
    expect(stripe.chargeSavedCard).toHaveBeenCalledTimes(1)
    expect(stripe.chargeSavedCard.mock.calls[0][0].fee).toMatchObject({ id: FEE, amount_cents: 12345 })
    expect(feeOf(db)).toMatchObject({ status: 'charged', stripe_payment_intent_id: 'pi_ok' })
  })

  it('declined: still outstanding, with the decline reason; never a new cycle of retries', async () => {
    stripe.chargeSavedCard.mockResolvedValue({ kind: 'declined', class: 'retry', code: 'card_declined', message: 'Your card was declined.', paymentIntentId: 'pi_no' })
    const res = await retry()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, data: { result: 'declined', decline_reason: 'Your card was declined.' } })
    expect(body.data.message).toMatch(/declined/i)
    expect(feeOf(db)).toMatchObject({ status: 'outstanding', next_attempt_at: null, attempts: 5 })
  })

  it('not_live: the event is not live, nothing charged, the row back to outstanding', async () => {
    db.tables.race_events[0].active = false
    const res = await retry()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.result).toBe('not_live')
    expect(body.data.message).toBe('The event is not live, so nothing was charged.')
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('no_card: the host has no usable card, nothing charged, the row back to outstanding', async () => {
    db.tables.event_hosts[0].hire_payment_method_id = null
    const res = await retry()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.result).toBe('no_card')
    expect(body.data.message).toBe('The host has no usable card on file.')
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('card_changed: the host replaced the card while the retry started, nothing charged, the row back to outstanding', async () => {
    let swapped = false
    db = makeBillingDb({
      errors: {
        host_hire_fees: {
          update: () => {
            if (!swapped) { swapped = true; db.tables.event_hosts[0].hire_payment_method_id = 'pm_replacement' }
            return null
          },
        },
      },
    })
    const before = { ...feeOf(db) }
    const res = await retry()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.result).toBe('card_changed')
    expect(body.data.message).toMatch(/card changed/i)
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
    expect(feeOf(db)).toMatchObject({ status: 'outstanding', attempts: before.attempts, next_attempt_at: before.next_attempt_at })
  })

  it('in_doubt: Stripe cannot be asked, so the answer says it will be checked automatically (not a 500)', async () => {
    stripe.findFeePaymentIntents.mockRejectedValue(Object.assign(new Error('down'), { type: 'StripeConnectionError' }))
    const res = await retry()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.result).toBe('in_doubt')
    expect(body.data.message).toBe('The charge could not be confirmed; it will be checked automatically.')
    expect(stripe.chargeSavedCard).not.toHaveBeenCalled()
  })

  it('in_doubt when the charge attempt itself throws', async () => {
    stripe.chargeSavedCard.mockRejectedValue(Object.assign(new Error('timeout'), { type: 'StripeAPIError' }))
    const res = await retry()
    expect(res.status).toBe(200)
    expect((await res.json()).data.result).toBe('in_doubt')
    expect(feeOf(db).status).toBe('charging')
  })
})
